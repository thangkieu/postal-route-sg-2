import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const POSTAL_REGEX = /^\d{6}$/;
const USER_AGENT = 'PostalRouteSG/1.0 (Singapore Postal Route Planner)';

type TravelMode = 'DRIVE' | 'TWO_WHEELER' | 'WALK' | 'BICYCLE';
const VALID_TRAVEL_MODES = new Set<TravelMode>([
  'DRIVE',
  'TWO_WHEELER',
  'WALK',
  'BICYCLE',
]);

interface LatLng {
  lat: number;
  lng: number;
}

interface GeocodeResult {
  postalCode: string;
  found: boolean;
  lat?: number;
  lng?: number;
  formattedAddress?: string;
  source?: 'onemap' | 'nominatim';
  error?: string;
}

function isValidLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== 'object') return false;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function isWithinSingapore(lat: number, lng: number): boolean {
  return lat >= 1.13 && lat <= 1.49 && lng >= 103.58 && lng <= 104.12;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// In-memory geocode cache so repeated lookups are instantaneous
const geocodeCache = new Map<string, GeocodeResult>();

// Optional OneMap Singapore auth token cache
let cachedOneMapToken: { token: string; expiresAt: number } | null = null;

async function getOneMapToken(): Promise<string | null> {
  const staticToken = process.env.ONEMAP_ACCESS_TOKEN?.trim();
  if (staticToken) return staticToken;

  const email = process.env.ONEMAP_EMAIL?.trim();
  const password = process.env.ONEMAP_PASSWORD?.trim();
  if (!email || !password) return null;

  if (cachedOneMapToken && Date.now() < cachedOneMapToken.expiresAt) {
    return cachedOneMapToken.token;
  }

  try {
    const resp = await fetch('https://www.onemap.gov.sg/api/auth/post/getToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      access_token?: string;
      expiry_timestamp?: string | number;
    };
    if (!data.access_token) return null;
    const expiryMs = data.expiry_timestamp
      ? Number(data.expiry_timestamp) * 1000 - 5 * 60 * 1000
      : Date.now() + 24 * 60 * 60 * 1000;
    cachedOneMapToken = { token: data.access_token, expiresAt: expiryMs };
    return data.access_token;
  } catch {
    return null;
  }
}

async function geocodeWithOneMap(
  code: string,
  token: string
): Promise<GeocodeResult | null> {
  try {
    const params = new URLSearchParams({
      searchVal: code,
      returnGeom: 'Y',
      getAddrDetails: 'Y',
      pageNum: '1',
    });
    const resp = await fetch(
      `https://www.onemap.gov.sg/api/common/elastic/search?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      found?: number;
      results?: Array<{
        ADDRESS?: string;
        BUILDING?: string;
        LATITUDE?: string;
        LONGITUDE?: string;
        POSTAL?: string;
      }>;
    };
    const match =
      data.results?.find((r) => r.POSTAL === code) ?? data.results?.[0];
    if (!match?.LATITUDE || !match?.LONGITUDE) return null;
    const lat = Number(match.LATITUDE);
    const lng = Number(match.LONGITUDE);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isWithinSingapore(lat, lng)) {
      return null;
    }
    return {
      postalCode: code,
      found: true,
      lat,
      lng,
      formattedAddress:
        match.ADDRESS && match.ADDRESS !== 'NIL'
          ? match.ADDRESS
          : match.BUILDING && match.BUILDING !== 'NIL'
            ? `${match.BUILDING}, Singapore ${code}`
            : `Singapore ${code}`,
      source: 'onemap',
    };
  } catch {
    return null;
  }
}

async function geocodeWithNominatim(code: string): Promise<GeocodeResult> {
  const queries = [
    `postalcode=${encodeURIComponent(code)}&countrycodes=sg&format=json&addressdetails=1&limit=1`,
    `q=${encodeURIComponent(`Singapore ${code}`)}&countrycodes=sg&format=json&addressdetails=1&limit=1`,
  ];

  for (const qs of queries) {
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
      });
      if (!resp.ok) continue;
      const list = (await resp.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const best = list?.[0];
      if (!best?.lat || !best?.lon) continue;
      const lat = Number(best.lat);
      const lng = Number(best.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng) && isWithinSingapore(lat, lng)) {
        return {
          postalCode: code,
          found: true,
          lat,
          lng,
          formattedAddress: best.display_name ?? `Singapore ${code}`,
          source: 'nominatim',
        };
      }
    } catch {
      // Try next fallback query
    }
  }

  return {
    postalCode: code,
    found: false,
    error: 'Postal code not found in Singapore',
  };
}

function getOsrmEndpoints(mode: TravelMode): Array<{ baseUrl: string; profile: string }> {
  if (mode === 'WALK') {
    return [
      { baseUrl: 'https://routing.openstreetmap.de/routed-foot', profile: 'foot' },
      { baseUrl: 'https://router.project-osrm.org', profile: 'driving' },
    ];
  }
  if (mode === 'BICYCLE') {
    return [
      { baseUrl: 'https://routing.openstreetmap.de/routed-bike', profile: 'cycling' },
      { baseUrl: 'https://router.project-osrm.org', profile: 'driving' },
    ];
  }
  return [
    { baseUrl: 'https://router.project-osrm.org', profile: 'driving' },
    { baseUrl: 'https://routing.openstreetmap.de/routed-car', profile: 'driving' },
  ];
}

function toOsrmCoordString(points: LatLng[]): string {
  return points.map((p) => `${p.lng},${p.lat}`).join(';');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/geocode', async (req: Request, res: Response) => {
    const rawCodes = req.body?.postalCodes;
    if (!Array.isArray(rawCodes) || rawCodes.length === 0 || rawCodes.length > 25) {
      res.status(400).json({ error: 'Provide between 1 and 25 postal codes.' });
      return;
    }

    const uniqueCodes: string[] = [];
    const seen = new Set<string>();
    for (const item of rawCodes) {
      if (typeof item !== 'string' || !POSTAL_REGEX.test(item.trim())) {
        res.status(400).json({ error: `Invalid Singapore postal code: ${String(item)}` });
        return;
      }
      const code = item.trim();
      if (!seen.has(code)) {
        seen.add(code);
        uniqueCodes.push(code);
      }
    }

    const oneMapToken = await getOneMapToken();
    const results: GeocodeResult[] = [];

    for (let i = 0; i < uniqueCodes.length; i++) {
      const code = uniqueCodes[i];
      const cached = geocodeCache.get(code);
      if (cached && cached.found) {
        results.push(cached);
        continue;
      }

      let resolved: GeocodeResult | null = null;
      if (oneMapToken) {
        resolved = await geocodeWithOneMap(code, oneMapToken);
      }
      if (!resolved) {
        resolved = await geocodeWithNominatim(code);
        // Gentle pacing when making multiple live Nominatim requests
        if (i < uniqueCodes.length - 1) {
          await sleep(180);
        }
      }

      if (resolved.found) {
        geocodeCache.set(code, resolved);
      }
      results.push(resolved);
    }

    res.status(200).json({
      results,
      geocoder: oneMapToken ? 'onemap' : 'nominatim',
    });
  });

  app.post('/api/route-matrix', async (req: Request, res: Response) => {
    const points = req.body?.points;
    const travelMode = req.body?.travelMode as TravelMode;

    if (!Array.isArray(points) || points.length < 2 || points.length > 25) {
      res.status(400).json({ error: 'Provide between 2 and 25 points.' });
      return;
    }
    if (!points.every(isValidLatLng)) {
      res.status(400).json({ error: 'Invalid coordinate supplied.' });
      return;
    }
    if (!VALID_TRAVEL_MODES.has(travelMode)) {
      res.status(400).json({ error: 'Unsupported travel mode.' });
      return;
    }

    const coordsStr = toOsrmCoordString(points);
    const endpoints = getOsrmEndpoints(travelMode);

    for (const ep of endpoints) {
      try {
        const url = `${ep.baseUrl}/table/v1/${ep.profile}/${coordsStr}?annotations=distance,duration`;
        const resp = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT },
        });
        if (!resp.ok) continue;

        const payload = (await resp.json()) as {
          code?: string;
          distances?: (number | null)[][];
          durations?: (number | null)[][];
        };

        if (
          payload.code !== 'Ok' ||
          !Array.isArray(payload.distances) ||
          !Array.isArray(payload.durations)
        ) {
          continue;
        }

        const distances = payload.distances.map((row, r) =>
          row.map((val, c) => (r === c ? 0 : typeof val === 'number' ? Math.round(val) : null))
        );
        const durations = payload.durations.map((row, r) =>
          row.map((val, c) =>
            r === c ? 0 : typeof val === 'number' ? Math.round(val * 1000) : null
          )
        );

        res.status(200).json({
          available: true,
          source: 'osrm',
          distances,
          durations,
        });
        return;
      } catch {
        // Try next endpoint
      }
    }

    res.status(200).json({ available: false, reason: 'osrm_unavailable' });
  });

  app.post('/api/optimize-route', async (req: Request, res: Response) => {
    const points = req.body?.points;
    const travelMode = req.body?.travelMode as TravelMode;
    const tripType = req.body?.tripType as 'round_trip' | 'free_end' | 'fixed_end';
    const optimize = Boolean(req.body?.optimize);

    if (!Array.isArray(points) || points.length < 2 || points.length > 25) {
      res.status(400).json({ error: 'Provide between 2 and 25 points.' });
      return;
    }
    if (!points.every(isValidLatLng)) {
      res.status(400).json({ error: 'Invalid coordinate supplied.' });
      return;
    }
    if (!VALID_TRAVEL_MODES.has(travelMode)) {
      res.status(400).json({ error: 'Unsupported travel mode.' });
      return;
    }

    const endpoints = getOsrmEndpoints(travelMode);
    const useTripApi =
      optimize &&
      points.length >= 3 &&
      (tripType === 'round_trip' || tripType === 'free_end');

    if (useTripApi) {
      const coordsStr = toOsrmCoordString(points);
      const roundtripParam = tripType === 'round_trip' ? 'true' : 'false';
      for (const ep of endpoints) {
        try {
          const url = `${ep.baseUrl}/trip/v1/${ep.profile}/${coordsStr}?source=first&roundtrip=${roundtripParam}&geometries=geojson&overview=full`;
          const resp = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
          });
          if (!resp.ok) continue;

          const data = (await resp.json()) as {
            code?: string;
            waypoints?: Array<{ waypoint_index?: number }>;
            trips?: Array<{
              distance?: number;
              duration?: number;
              geometry?: { coordinates?: [number, number][] };
              legs?: Array<{ distance?: number; duration?: number }>;
            }>;
          };

          const trip = data.trips?.[0];
          if (data.code !== 'Ok' || !trip || !Array.isArray(data.waypoints)) {
            continue;
          }

          // waypoints[origIndex].waypoint_index is the position in the optimized trip
          const orderIndices = Array<number>(points.length).fill(0);
          data.waypoints.forEach((wp, origIdx) => {
            const pos = typeof wp.waypoint_index === 'number' ? wp.waypoint_index : origIdx;
            if (pos >= 0 && pos < points.length) {
              orderIndices[pos] = origIdx;
            }
          });

          // Convert GeoJSON [lng, lat] to Leaflet [lat, lng]
          const pathCoords: [number, number][] = (trip.geometry?.coordinates ?? []).map(
            ([lng, lat]) => [lat, lng]
          );

          res.status(200).json({
            available: true,
            source: 'osrm_trip',
            orderIndices,
            distanceMeters: Math.round(trip.distance ?? 0),
            durationMillis: Math.round((trip.duration ?? 0) * 1000),
            pathCoords,
            legs: (trip.legs ?? []).map((leg) => ({
              distanceMeters: Math.round(leg.distance ?? 0),
              durationMillis: Math.round((leg.duration ?? 0) * 1000),
            })),
          });
          return;
        } catch {
          // Try next endpoint
        }
      }
    }

    // Standard ordered route query (used for fixed_end, 2 stops, or fallback)
    const routePoints =
      tripType === 'round_trip' && points.length >= 2 ? [...points, points[0]] : points;
    const coordsStr = toOsrmCoordString(routePoints);

    for (const ep of endpoints) {
      try {
        const url = `${ep.baseUrl}/route/v1/${ep.profile}/${coordsStr}?geometries=geojson&overview=full`;
        const resp = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT },
        });
        if (!resp.ok) continue;

        const data = (await resp.json()) as {
          code?: string;
          routes?: Array<{
            distance?: number;
            duration?: number;
            geometry?: { coordinates?: [number, number][] };
            legs?: Array<{ distance?: number; duration?: number }>;
          }>;
        };

        const route = data.routes?.[0];
        if (data.code !== 'Ok' || !route) continue;

        const pathCoords: [number, number][] = (route.geometry?.coordinates ?? []).map(
          ([lng, lat]) => [lat, lng]
        );

        res.status(200).json({
          available: true,
          source: 'osrm_route',
          orderIndices: points.map((_, i) => i),
          distanceMeters: Math.round(route.distance ?? 0),
          durationMillis: Math.round((route.duration ?? 0) * 1000),
          pathCoords,
          legs: (route.legs ?? []).map((leg) => ({
            distanceMeters: Math.round(leg.distance ?? 0),
            durationMillis: Math.round((leg.duration ?? 0) * 1000),
          })),
        });
        return;
      } catch {
        // Try next endpoint
      }
    }

    res.status(200).json({ available: false, reason: 'osrm_unavailable' });
  });

  // In-memory cache for Overpass sheltered walkway queries (10 min TTL)
  interface ShelteredSegment {
    id: number;
    kind: 'covered' | 'corridor';
    name?: string;
    coords: [number, number][];
  }
  const shelteredCache = new Map<
    string,
    { expiresAt: number; segments: ShelteredSegment[] }
  >();

  app.post('/api/sheltered-walkways', async (req: Request, res: Response) => {
    const { south, west, north, east } = req.body ?? {};
    if (
      typeof south !== 'number' ||
      typeof west !== 'number' ||
      typeof north !== 'number' ||
      typeof east !== 'number' ||
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      north <= south ||
      east <= west
    ) {
      res.status(400).json({ error: 'Invalid bounding box.' });
      return;
    }

    // Clamp to Singapore bounds
    const s = Math.max(1.13, south);
    const w = Math.max(103.58, west);
    const n = Math.min(1.49, north);
    const e = Math.min(104.12, east);

    if (n <= s || e <= w) {
      res.status(200).json({ segments: [], count: 0 });
      return;
    }

    // Require zoomed-in viewport to keep Overpass responses fast and light
    if (n - s > 0.065 || e - w > 0.085) {
      res.status(200).json({
        tooWide: true,
        segments: [],
        count: 0,
      });
      return;
    }

    const round = (v: number) => Math.round(v * 200) / 200; // ~550m grid
    const rs = Math.max(1.13, Math.floor(s * 200) / 200);
    const rw = Math.max(103.58, Math.floor(w * 200) / 200);
    const rn = Math.min(1.49, Math.ceil(n * 200) / 200);
    const re = Math.min(104.12, Math.ceil(e * 200) / 200);
    const cacheKey = `${round(rs)},${round(rw)},${round(rn)},${round(re)}`;

    const cached = shelteredCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.status(200).json({
        segments: cached.segments,
        count: cached.segments.length,
        cached: true,
      });
      return;
    }

    const bbox = `${rs.toFixed(4)},${rw.toFixed(4)},${rn.toFixed(4)},${re.toFixed(4)}`;
    const query = [
      '[out:json][timeout:12];(',
      `way["highway"~"footway|pedestrian|path|steps|corridor|cycleway"]["covered"~"yes|arcade|roof"](${bbox});`,
      `way["highway"="corridor"](${bbox});`,
      `way["highway"~"footway|pedestrian|path|steps"]["tunnel"="building_passage"](${bbox});`,
      `way["highway"~"footway|pedestrian|path"]["shelter"="yes"](${bbox});`,
      ');out tags geom;',
    ].join('');

    const mirrors = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];

    for (const endpoint of mirrors) {
      try {
        const body = new URLSearchParams({ data: query }).toString();
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
          },
          body,
        });

        if (!resp.ok) continue;

        const payload = (await resp.json()) as {
          elements?: Array<{
            type?: string;
            id?: number;
            tags?: Record<string, string>;
            geometry?: Array<{ lat?: number; lon?: number }>;
          }>;
        };

        const segments: ShelteredSegment[] = [];
        for (const el of payload.elements ?? []) {
          if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) {
            continue;
          }
          const coords: [number, number][] = [];
          for (const pt of el.geometry) {
            if (typeof pt.lat === 'number' && typeof pt.lon === 'number') {
              coords.push([pt.lat, pt.lon]);
            }
          }
          if (coords.length < 2) continue;

          const tags = el.tags ?? {};
          const isCorridor =
            tags.highway === 'corridor' || tags.tunnel === 'building_passage';

          segments.push({
            id: typeof el.id === 'number' ? el.id : segments.length,
            kind: isCorridor ? 'corridor' : 'covered',
            name: tags.name || tags['addr:street'] || undefined,
            coords,
          });
        }

        // Bound cache size softly
        if (shelteredCache.size > 80) {
          const oldestKey = shelteredCache.keys().next().value;
          if (oldestKey) shelteredCache.delete(oldestKey);
        }
        shelteredCache.set(cacheKey, {
          expiresAt: Date.now() + 10 * 60 * 1000,
          segments,
        });

        res.status(200).json({
          segments,
          count: segments.length,
        });
        return;
      } catch {
        // Try next mirror
      }
    }

    res.status(502).json({
      error: 'Sheltered walkway data is temporarily unavailable. Please try again.',
      segments: [],
      count: 0,
    });
  });

  // In-memory cache for nearby MRT/LRT and bus stops (10 min TTL)
  interface ServerTransitItem {
    id: string;
    kind: 'mrt' | 'lrt' | 'bus';
    name: string;
    lat: number;
    lng: number;
    ref?: string;
    colours?: string[];
    road?: string;
    services?: string[];
    sheltered?: boolean;
    wheelchair?: boolean;
    nearestStopCode: string;
    nearestDistanceMeters: number;
  }
  const transitCache = new Map<
    string,
    { expiresAt: number; stations: ServerTransitItem[]; busStops: ServerTransitItem[] }
  >();

  function distMeters(a: LatLng, b: LatLng): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const s1 = Math.sin(dLat / 2);
    const s2 = Math.sin(dLng / 2);
    return Math.round(
      2 * R * Math.asin(Math.min(1, Math.sqrt(s1 * s1 + Math.cos(lat1) * Math.cos(lat2) * s2 * s2)))
    );
  }

  interface LtaBusStopRaw {
    BusStopCode?: string;
    RoadName?: string;
    Description?: string;
    Latitude?: number;
    Longitude?: number;
  }
  interface LtaBusStopRecord {
    code: string;
    name: string;
    road: string;
    lat: number;
    lng: number;
  }

  let ltaBusStopsCache: { expiresAt: number; stops: LtaBusStopRecord[] } | null = null;
  const busArrivalCache = new Map<
    string,
    { expiresAt: number; payload: unknown }
  >();

  function getLtaAccountKey(): string | null {
    const key = process.env.LTA_ACCOUNT_KEY?.trim();
    return key && key.length > 0 ? key : null;
  }

  async function fetchLtaBusStops(accountKey: string): Promise<LtaBusStopRecord[] | null> {
    if (ltaBusStopsCache && Date.now() < ltaBusStopsCache.expiresAt) {
      return ltaBusStopsCache.stops;
    }

    const collected: LtaBusStopRecord[] = [];
    const pageSize = 500;
    const maxPages = 16;

    try {
      for (let page = 0; page < maxPages; page++) {
        const skip = page * pageSize;
        const resp = await fetch(
          `https://datamall2.mytransport.sg/ltaodataservice/BusStops?$skip=${skip}`,
          {
            headers: {
              AccountKey: accountKey,
              accept: 'application/json',
              'User-Agent': USER_AGENT,
            },
          }
        );
        if (!resp.ok) {
          if (page === 0) return null;
          break;
        }
        const data = (await resp.json()) as { value?: LtaBusStopRaw[] };
        const batch = Array.isArray(data.value) ? data.value : [];
        if (batch.length === 0) break;

        for (const item of batch) {
          const code = item.BusStopCode?.trim();
          const lat = item.Latitude;
          const lng = item.Longitude;
          if (
            !code ||
            typeof lat !== 'number' ||
            typeof lng !== 'number' ||
            !isWithinSingapore(lat, lng)
          ) {
            continue;
          }
          collected.push({
            code,
            name: item.Description?.trim() || `Bus Stop ${code}`,
            road: item.RoadName?.trim() || '',
            lat,
            lng,
          });
        }

        if (batch.length < pageSize) break;
      }

      if (collected.length === 0) return null;
      ltaBusStopsCache = {
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        stops: collected,
      };
      return collected;
    } catch {
      return null;
    }
  }

  function formatEtaMinutes(estimatedArrival: string | undefined): number | null {
    if (!estimatedArrival) return null;
    const ts = Date.parse(estimatedArrival);
    if (!Number.isFinite(ts)) return null;
    const diffMin = Math.floor((ts - Date.now()) / 60000);
    return diffMin <= 0 ? 0 : diffMin;
  }

  app.get('/api/bus-arrival', async (req: Request, res: Response) => {
    const code = String(req.query.code ?? '').trim();
    if (!/^\d{5}$/.test(code)) {
      res.status(400).json({ error: 'Provide a valid 5-digit LTA bus stop code.' });
      return;
    }

    const accountKey = getLtaAccountKey();
    if (!accountKey) {
      res.status(200).json({ available: false, reason: 'no_key' });
      return;
    }

    const cached = busArrivalCache.get(code);
    if (cached && Date.now() < cached.expiresAt) {
      res.status(200).json(cached.payload);
      return;
    }

    interface LtaNextBus {
      EstimatedArrival?: string;
      Load?: string;
      Feature?: string;
      Type?: string;
    }
    interface LtaServiceRaw {
      ServiceNo?: string;
      Operator?: string;
      NextBus?: LtaNextBus;
      NextBus2?: LtaNextBus;
      NextBus3?: LtaNextBus;
    }

    const urls = [
      `https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival?BusStopCode=${code}`,
      `https://datamall2.mytransport.sg/ltaodataservice/BusArrivalv2?BusStopCode=${code}`,
    ];

    for (const url of urls) {
      try {
        const resp = await fetch(url, {
          headers: {
            AccountKey: accountKey,
            accept: 'application/json',
            'User-Agent': USER_AGENT,
          },
        });
        if (resp.status === 404) continue;
        if (!resp.ok) {
          res.status(200).json({ available: false, reason: 'lta_error' });
          return;
        }
        const data = (await resp.json()) as { Services?: LtaServiceRaw[] };
        const services = (data.Services ?? [])
          .filter((svc) => Boolean(svc.ServiceNo))
          .map((svc) => {
            const slots = [svc.NextBus, svc.NextBus2, svc.NextBus3]
              .filter((nb): nb is LtaNextBus => Boolean(nb && nb.EstimatedArrival))
              .map((nb) => ({
                etaMinutes: formatEtaMinutes(nb.EstimatedArrival),
                load: nb.Load || '',
                wheelchair: nb.Feature === 'WAB',
                type: nb.Type || '',
              }))
              .filter((s) => s.etaMinutes !== null);
            return {
              serviceNo: String(svc.ServiceNo),
              operator: svc.Operator || '',
              arrivals: slots,
            };
          })
          .sort((a, b) =>
            a.serviceNo.localeCompare(b.serviceNo, undefined, { numeric: true })
          );

        const payload = {
          available: true,
          code,
          services,
          updatedAt: Date.now(),
        };

        if (busArrivalCache.size > 120) {
          const oldest = busArrivalCache.keys().next().value;
          if (oldest) busArrivalCache.delete(oldest);
        }
        busArrivalCache.set(code, {
          expiresAt: Date.now() + 15 * 1000,
          payload,
        });

        res.status(200).json(payload);
        return;
      } catch {
        // Try fallback version
      }
    }

    res.status(200).json({ available: false, reason: 'lta_unavailable' });
  });

  app.post('/api/nearby-transit', async (req: Request, res: Response) => {
    const rawPoints = req.body?.points;
    const rawRadius = Number(req.body?.radiusMeters ?? 500);
    const radius = Math.max(150, Math.min(1500, Number.isFinite(rawRadius) ? Math.round(rawRadius) : 500));

    if (!Array.isArray(rawPoints) || rawPoints.length === 0 || rawPoints.length > 25) {
      res.status(400).json({ error: 'Provide between 1 and 25 stops.' });
      return;
    }

    interface InputStop extends LatLng {
      postalCode: string;
    }
    const stops: InputStop[] = [];
    for (const p of rawPoints) {
      if (!isValidLatLng(p)) continue;
      const maybeCode = (p as LatLng & { postalCode?: unknown }).postalCode;
      const code = typeof maybeCode === 'string' ? maybeCode : '';
      stops.push({ lat: p.lat, lng: p.lng, postalCode: code });
    }
    if (stops.length === 0) {
      res.status(400).json({ error: 'No valid coordinates supplied.' });
      return;
    }

    const ltaKey = getLtaAccountKey();
    const ltaStopsPromise = ltaKey ? fetchLtaBusStops(ltaKey) : Promise.resolve(null);

    // Deduplicate query centers roughly to 150m grid & cap at 15 centers
    const centers: LatLng[] = [];
    const centerSeen = new Set<string>();
    for (const s of stops) {
      const k = `${s.lat.toFixed(3)},${s.lng.toFixed(3)}`;
      if (!centerSeen.has(k) && centers.length < 15) {
        centerSeen.add(k);
        centers.push({ lat: s.lat, lng: s.lng });
      }
    }

    const cacheKey = `${ltaKey ? 'lta' : 'osm'}|${radius}|${centers
      .map((c) => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`)
      .sort()
      .join(';')}`;

    const cached = transitCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.status(200).json({
        stations: cached.stations,
        busStops: cached.busStops,
        radiusMeters: radius,
        ltaEnabled: Boolean(ltaKey),
        cached: true,
      });
      return;
    }

    const clauses: string[] = [];
    for (const c of centers) {
      const clat = c.lat.toFixed(5);
      const clng = c.lng.toFixed(5);
      clauses.push(`nwr["railway"="station"](around:${radius},${clat},${clng});`);
      clauses.push(`node["highway"="bus_stop"](around:${radius},${clat},${clng});`);
    }
    const query = `[out:json][timeout:15];(${clauses.join('')});out center tags;`;

    const mirrors = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];

    let stations: ServerTransitItem[] = [];
    const osmBusByCode = new Map<string, ServerTransitItem>();
    const osmBusAll: ServerTransitItem[] = [];
    let overpassSucceeded = false;

    for (const endpoint of mirrors) {
      try {
        const body = new URLSearchParams({ data: query }).toString();
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
          },
          body,
        });
        if (!resp.ok) continue;

        const payload = (await resp.json()) as {
          elements?: Array<{
            type?: string;
            id?: number;
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string>;
          }>;
        };

        const stationByKey = new Map<string, ServerTransitItem>();
        const busByKey = new Map<string, ServerTransitItem>();

        for (const el of payload.elements ?? []) {
          const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
          const lng = typeof el.lon === 'number' ? el.lon : el.center?.lon;
          if (typeof lat !== 'number' || typeof lng !== 'number') continue;
          if (!isWithinSingapore(lat, lng)) continue;

          const tags = el.tags ?? {};
          const pt = { lat, lng };

          let nearestStopCode = stops[0].postalCode;
          let nearestDist = Infinity;
          for (const s of stops) {
            const d = distMeters(pt, s);
            if (d < nearestDist) {
              nearestDist = d;
              nearestStopCode = s.postalCode;
            }
          }

          if (tags.railway === 'station') {
            const name = tags['name:en'] || tags.name || 'MRT Station';
            const net = (tags['network:short'] || tags.network || '').toLowerCase();
            const isLrt =
              tags.station === 'light_rail' ||
              tags.light_rail === 'yes' ||
              net.includes('lrt') ||
              name.toLowerCase().includes('lrt');
            const ref = tags.ref ? tags.ref.replace(/\s+/g, '') : undefined;
            const colours = tags['ref:colour']
              ? tags['ref:colour']
                  .split(';')
                  .map((c) => c.trim())
                  .filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c))
              : undefined;

            const dedupeKey = (ref || name).toLowerCase();
            const existing = stationByKey.get(dedupeKey);
            const item: ServerTransitItem = {
              id: `${el.type}-${el.id}`,
              kind: isLrt ? 'lrt' : 'mrt',
              name,
              lat,
              lng,
              ref,
              colours,
              wheelchair: tags.wheelchair === 'yes',
              nearestStopCode,
              nearestDistanceMeters: nearestDist,
            };

            // Prefer entries with station code ref & line colour
            if (
              !existing ||
              ((!existing.ref && item.ref) || (!existing.colours && item.colours))
            ) {
              stationByKey.set(dedupeKey, item);
            }
          } else if (tags.highway === 'bus_stop') {
            const ref = tags.ref?.trim() || undefined;
            const name = tags.name || tags.description || (ref ? `Bus Stop ${ref}` : 'Bus Stop');
            const services = tags.route_ref
              ? tags.route_ref
                  .split(/[;,]/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              : undefined;
            const dedupeKey = ref || `${lat.toFixed(4)},${lng.toFixed(4)}`;
            if (!busByKey.has(dedupeKey)) {
              const busItem: ServerTransitItem = {
                id: `${el.type}-${el.id}`,
                kind: 'bus',
                name,
                lat,
                lng,
                ref,
                road: tags.location || tags['addr:street'] || undefined,
                services,
                sheltered: tags.shelter === 'yes' || tags.covered === 'yes',
                wheelchair: tags.wheelchair === 'yes',
                nearestStopCode,
                nearestDistanceMeters: nearestDist,
              };
              busByKey.set(dedupeKey, busItem);
              if (ref) osmBusByCode.set(ref, busItem);
            }
          }
        }

        stations = Array.from(stationByKey.values()).sort(
          (a, b) => a.nearestDistanceMeters - b.nearestDistanceMeters
        );
        osmBusAll.push(...Array.from(busByKey.values()));
        overpassSucceeded = true;
        break;
      } catch {
        // Try next mirror
      }
    }

    const ltaAllStops = await ltaStopsPromise;
    let busStops: ServerTransitItem[] = [];
    let busSource: 'lta' | 'osm' = 'osm';

    if (ltaAllStops && ltaAllStops.length > 0) {
      busSource = 'lta';
      for (const ls of ltaAllStops) {
        let nearestStopCode = stops[0].postalCode;
        let nearestDist = Infinity;
        for (const s of stops) {
          const d = distMeters(ls, s);
          if (d < nearestDist) {
            nearestDist = d;
            nearestStopCode = s.postalCode;
          }
        }
        if (nearestDist <= radius) {
          const osmMatch = osmBusByCode.get(ls.code);
          busStops.push({
            id: `lta-${ls.code}`,
            kind: 'bus',
            name: ls.name,
            lat: ls.lat,
            lng: ls.lng,
            ref: ls.code,
            road: ls.road || osmMatch?.road,
            services: osmMatch?.services,
            sheltered: osmMatch?.sheltered,
            wheelchair: osmMatch?.wheelchair,
            nearestStopCode,
            nearestDistanceMeters: nearestDist,
          });
        }
      }
      busStops.sort((a, b) => a.nearestDistanceMeters - b.nearestDistanceMeters);
    } else {
      busStops = osmBusAll.sort((a, b) => a.nearestDistanceMeters - b.nearestDistanceMeters);
    }

    if (!overpassSucceeded && busSource !== 'lta') {
      res.status(502).json({
        error: 'Nearby transit data is temporarily unavailable. Please try again.',
        stations: [],
        busStops: [],
        ltaEnabled: Boolean(ltaKey),
      });
      return;
    }

    if (transitCache.size > 60) {
      const oldest = transitCache.keys().next().value;
      if (oldest) transitCache.delete(oldest);
    }
    transitCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      stations,
      busStops,
    });

    res.status(200).json({
      stations,
      busStops,
      radiusMeters: radius,
      ltaEnabled: Boolean(ltaAllStops && ltaAllStops.length > 0),
      busSource,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
