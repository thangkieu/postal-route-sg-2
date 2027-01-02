import type { TravelModeKey } from '../types';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface DirectGeocodeResult {
  query: string;
  postalCode: string;
  found: boolean;
  lat?: number;
  lng?: number;
  formattedAddress?: string;
  source?: 'nominatim';
  error?: string;
}

export interface PostalBlockInfo {
  blockNumber?: string;
  street?: string;
  buildingName?: string;
}

export interface DirectRouteResult {
  available: boolean;
  source?: 'osrm_trip' | 'osrm_route';
  reason?: string;
  orderIndices?: number[];
  distanceMeters?: number;
  durationMillis?: number;
  pathCoords?: [number, number][];
  snappedPoints?: [number, number][];
  legs?: Array<{ distanceMeters: number; durationMillis: number }>;
}

export interface DirectShelteredSegment {
  id: number;
  kind: 'covered' | 'corridor';
  name?: string;
  coords: [number, number][];
}

export interface DirectShelteredResult {
  tooWide?: boolean;
  segments: DirectShelteredSegment[];
  count: number;
  error?: string;
}

export interface DirectTransitItem {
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

export interface DirectTransitResult {
  stations: DirectTransitItem[];
  busStops: DirectTransitItem[];
  radiusMeters: number;
  ltaEnabled: boolean;
  error?: string;
}

const POSTAL_REGEX = /^\d{6}$/;

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const geocodeCache = new Map<string, DirectGeocodeResult>();
const shelteredCache = new Map<
  string,
  { expiresAt: number; segments: DirectShelteredSegment[] }
>();
const transitCache = new Map<
  string,
  { expiresAt: number; stations: DirectTransitItem[]; busStops: DirectTransitItem[] }
>();

const BLOCK_CACHE_KEY = 'postalroute_sg_block_cache_v1';
const CLEAN_BLOCK_NUM_REGEX = /^\d{1,4}[A-Za-z]?$/;
let blockMemoryCache: Record<string, PostalBlockInfo> | null = null;

function ensureBlockCache(): Record<string, PostalBlockInfo> {
  if (blockMemoryCache) return blockMemoryCache;
  try {
    const raw = localStorage.getItem(BLOCK_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, PostalBlockInfo>) : {};
    blockMemoryCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    blockMemoryCache = {};
  }
  return blockMemoryCache;
}

function saveBlockCache(cache: Record<string, PostalBlockInfo>): void {
  try {
    const keys = Object.keys(cache);
    if (keys.length > 600) {
      const trimmed: Record<string, PostalBlockInfo> = {};
      for (const k of keys.slice(keys.length - 500)) {
        trimmed[k] = cache[k];
      }
      blockMemoryCache = trimmed;
      localStorage.setItem(BLOCK_CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(BLOCK_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota issues
  }
}

export function getCachedPostalBlockDetails(): Record<string, PostalBlockInfo> {
  return { ...ensureBlockCache() };
}

function formatBlockAddress(postalCode: string, info: PostalBlockInfo): string | null {
  const parts: string[] = [];
  if (info.buildingName && (!info.blockNumber || !info.buildingName.includes(info.blockNumber))) {
    if (info.blockNumber) {
      parts.push(info.street ? `${info.blockNumber} ${info.street}` : info.blockNumber);
      parts.push(info.buildingName);
    } else {
      parts.push(info.buildingName);
      if (info.street) parts.push(info.street);
    }
  } else if (info.blockNumber && info.street) {
    parts.push(`${info.blockNumber} ${info.street}`);
  } else if (info.street) {
    parts.push(info.street);
  } else if (info.blockNumber) {
    parts.push(`Blk ${info.blockNumber}`);
  }
  if (parts.length === 0) return null;
  return `${parts.join(', ')}, Singapore ${postalCode}`;
}

/**
 * Resolves a single coordinate's building/block number and street name via Nominatim reverse geocoding.
 * Works reliably across both *.run.app and custom domains with CORS access-control-allow-origin: *.
 */
async function reverseLookupBlockInfo(
  lat: number,
  lng: number
): Promise<PostalBlockInfo | null> {
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(
        lat.toFixed(7)
      )}&lon=${encodeURIComponent(lng.toFixed(7))}&zoom=18&addressdetails=1&format=json`,
      { headers: { Accept: 'application/json' } }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      display_name?: string;
      name?: string;
      address?: {
        house_number?: string;
        road?: string;
        building?: string;
        amenity?: string;
        tourism?: string;
      };
    };
    const addr = data.address;
    if (!addr) return null;
    const rawHouse = addr.house_number?.trim();
    const blockNumber =
      rawHouse && CLEAN_BLOCK_NUM_REGEX.test(rawHouse)
        ? rawHouse.toUpperCase()
        : undefined;
    const street = addr.road?.trim() || undefined;
    const buildingName =
      addr.building?.trim() ||
      addr.tourism?.trim() ||
      data.name?.trim() ||
      undefined;
    if (!blockNumber && !street && !buildingName) return null;
    return { blockNumber, street, buildingName };
  } catch {
    return null;
  }
}

export interface PostalLookupTarget {
  postalCode: string;
  lat: number;
  lng: number;
}

/**
 * Fetches block/building numbers and street names for Singapore 6-digit postal codes
 * using Nominatim reverse geocoding, cached permanently in localStorage.
 * Calls onProgress as each stop resolves so pin badges appear right away.
 */
export async function fetchPostalBlockDetailsDirect(
  targets: PostalLookupTarget[],
  onProgress?: (partial: Record<string, PostalBlockInfo>) => void,
  isCancelled?: () => boolean
): Promise<Record<string, PostalBlockInfo>> {
  const cache = ensureBlockCache();
  const out: Record<string, PostalBlockInfo> = {};
  const missing: PostalLookupTarget[] = [];
  const seen = new Set<string>();

  for (const t of targets) {
    const code = t.postalCode.trim();
    if (!POSTAL_REGEX.test(code) || seen.has(code)) continue;
    seen.add(code);
    if (cache[code]) {
      out[code] = cache[code];
    } else if (Number.isFinite(t.lat) && Number.isFinite(t.lng)) {
      missing.push({ postalCode: code, lat: t.lat, lng: t.lng });
    }
  }

  for (let i = 0; i < missing.length; i++) {
    if (isCancelled?.()) break;
    const item = missing[i];
    const info = await reverseLookupBlockInfo(item.lat, item.lng);
    if (isCancelled?.()) break;
    if (info) {
      cache[item.postalCode] = info;
      out[item.postalCode] = info;
      saveBlockCache(cache);
      onProgress?.({ [item.postalCode]: info });
    }
    if (i < missing.length - 1) {
      await sleep(280);
    }
  }

  return out;
}

function isWithinSingapore(lat: number, lng: number): boolean {
  return lat >= 1.13 && lat <= 1.49 && lng >= 103.58 && lng <= 104.12;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

const SG_ABBREV_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\bSt\b\.?/gi, 'Street'],
  [/\bAve\b\.?/gi, 'Avenue'],
  [/\bRd\b\.?/gi, 'Road'],
  [/\bDr\b\.?/gi, 'Drive'],
  [/\bCres\b\.?/gi, 'Crescent'],
  [/\bCl\b\.?/gi, 'Close'],
  [/\bCt\b\.?/gi, 'Court'],
  [/\bLor\b\.?/gi, 'Lorong'],
  [/\bJln\b\.?/gi, 'Jalan'],
  [/\bBt\b\.?/gi, 'Bukit'],
  [/\bTg\b\.?/gi, 'Tanjong'],
  [/\bKg\b\.?/gi, 'Kampong'],
  [/\bCtrl\b\.?/gi, 'Central'],
  [/\bBlvd\b\.?/gi, 'Boulevard'],
  [/\bPkwy\b\.?/gi, 'Parkway'],
  [/\bPk\b\.?/gi, 'Park'],
  [/\bPl\b\.?/gi, 'Place'],
  [/\bSq\b\.?/gi, 'Square'],
  [/\bTer\b\.?/gi, 'Terrace'],
  [/\bLk\b\.?/gi, 'Link'],
  [/\bLn\b\.?/gi, 'Lane'],
  [/\bHwy\b\.?/gi, 'Highway'],
  [/\bExpy\b\.?/gi, 'Expressway'],
  [/\bInd\b\.?/gi, 'Industrial'],
  [/\bGdns?\b\.?/gi, 'Gardens'],
  [/\bEst\b\.?/gi, 'Estate'],
  [/\bUpp\b\.?/gi, 'Upper'],
  [/\bNth\b\.?/gi, 'North'],
  [/\bSth\b\.?/gi, 'South'],
  [/\bHts\b\.?/gi, 'Heights'],
];

function expandSingaporeAbbreviations(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SG_ABBREV_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

function buildSingaporeAddressVariants(input: string): {
  postalCodes: string[];
  textVariants: string[];
} {
  const trimmed = input.trim();
  const postalCodes: string[] = [];
  const postalMatches = trimmed.match(/\b\d{6}\b/g);
  if (postalMatches) {
    for (const code of postalMatches) {
      if (!postalCodes.includes(code)) postalCodes.push(code);
    }
  }

  const withoutUnit = trimmed
    .replace(/#\s*\d{1,3}\s*-\s*\d{1,5}[A-Za-z]?/g, ' ')
    .replace(/\b(?:unit|level|lvl)\s*[A-Za-z0-9-]+/gi, ' ')
    .replace(/\bS\s*\(?\d{6}\)?/gi, ' ')
    .replace(/,?\s*singapore\b.*$/gi, ' ')
    .replace(/[.,]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const withoutBlk = withoutUnit
    .replace(/^(?:blk|block|bldg|building)\s*\.?\s*/i, '')
    .trim();

  const expandedFull = expandSingaporeAbbreviations(withoutUnit);
  const expandedNoBlk = expandSingaporeAbbreviations(withoutBlk);

  const candidates = [
    expandedNoBlk,
    withoutBlk,
    expandedFull,
    withoutUnit,
    trimmed,
  ];

  const textVariants: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const clean = c.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      textVariants.push(clean);
    }
  }

  return { postalCodes, textVariants };
}

async function geocodeOneWithNominatim(input: string): Promise<DirectGeocodeResult> {
  const isExactPostal = POSTAL_REGEX.test(input);
  const { postalCodes, textVariants } = buildSingaporeAddressVariants(input);

  const queryUrls: string[] = [];

  if (isExactPostal) {
    queryUrls.push(
      `postalcode=${encodeURIComponent(input)}&countrycodes=sg&format=json&addressdetails=1&limit=1`,
      `q=${encodeURIComponent(`Singapore ${input}`)}&countrycodes=sg&format=json&addressdetails=1&limit=1`
    );
  } else {
    for (const v of textVariants) {
      queryUrls.push(
        `q=${encodeURIComponent(v)}&countrycodes=sg&format=json&addressdetails=1&limit=1`
      );
    }
    for (const code of postalCodes) {
      queryUrls.push(
        `postalcode=${encodeURIComponent(code)}&countrycodes=sg&format=json&addressdetails=1&limit=1`
      );
    }
  }

  for (let i = 0; i < queryUrls.length; i++) {
    const qs = queryUrls[i];
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) continue;
      const list = (await resp.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: { postcode?: string; house_number?: string };
      }>;
      const best = list?.[0];
      if (best?.lat && best?.lon) {
        const lat = Number(best.lat);
        const lng = Number(best.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng) && isWithinSingapore(lat, lng)) {
          const extractedPostal =
            best.address?.postcode && POSTAL_REGEX.test(best.address.postcode)
              ? best.address.postcode
              : postalCodes[0] || '';
          const houseNum = best.address?.house_number?.trim();
          const rawDisplay = (best.display_name ?? input).trim();
          const formattedAddress =
            houseNum &&
            !new RegExp(`(^|\\b)${houseNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\b|,)`).test(
              rawDisplay
            )
              ? `${houseNum}, ${rawDisplay}`
              : rawDisplay;
          return {
            query: input,
            postalCode: extractedPostal,
            found: true,
            lat,
            lng,
            formattedAddress,
            source: 'nominatim',
          };
        }
      }
      if (i < queryUrls.length - 1) {
        await sleep(120);
      }
    } catch {
      // Try next fallback variant
    }
  }

  return {
    query: input,
    postalCode: isExactPostal ? input : '',
    found: false,
    error: isExactPostal
      ? 'Postal code not found in Singapore'
      : 'Address not found in Singapore',
  };
}

export async function geocodeDirect(queries: string[]): Promise<DirectGeocodeResult[]> {
  const uniqueInputs: string[] = [];
  const seen = new Set<string>();
  for (const item of queries.slice(0, 100)) {
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 160) continue;
    const norm = trimmed.toLowerCase();
    if (!seen.has(norm)) {
      seen.add(norm);
      uniqueInputs.push(trimmed);
    }
  }

  const results: DirectGeocodeResult[] = [];
  for (let i = 0; i < uniqueInputs.length; i++) {
    const input = uniqueInputs[i];
    const cacheKey = input.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.found) {
      results.push(cached);
      continue;
    }

    const resolved = await geocodeOneWithNominatim(input);
    if (resolved.found) {
      geocodeCache.set(cacheKey, resolved);
    }
    results.push(resolved);

    if (i < uniqueInputs.length - 1) {
      await sleep(220);
    }
  }

  // Enrich 6-digit Singapore postal codes that still lack a block/street address
  const targetsToEnrich: PostalLookupTarget[] = [];
  for (const r of results) {
    if (
      r.found &&
      POSTAL_REGEX.test(r.postalCode) &&
      typeof r.lat === 'number' &&
      typeof r.lng === 'number'
    ) {
      targetsToEnrich.push({ postalCode: r.postalCode, lat: r.lat, lng: r.lng });
    }
  }

  if (targetsToEnrich.length > 0) {
    const detailsMap = await fetchPostalBlockDetailsDirect(targetsToEnrich);
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (!r.found || !POSTAL_REGEX.test(r.postalCode)) continue;
      const info = detailsMap[r.postalCode];
      if (!info) continue;
      const enrichedAddr = formatBlockAddress(r.postalCode, info);
      if (enrichedAddr) {
        results[i] = { ...r, formattedAddress: enrichedAddr };
        geocodeCache.set(r.query.toLowerCase(), results[i]);
      }
    }
  }

  return results;
}

function getOsrmEndpoints(mode: TravelModeKey): Array<{ baseUrl: string; profile: string }> {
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

export async function optimizeRouteDirect(params: {
  points: LatLng[];
  travelMode: TravelModeKey;
  tripType: 'round_trip' | 'free_end' | 'fixed_end';
  optimize: boolean;
}): Promise<DirectRouteResult> {
  const { points, travelMode, tripType, optimize } = params;
  if (points.length < 2 || points.length > 100) {
    return { available: false, reason: 'invalid_points' };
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
        const resp = await fetch(url);
        if (!resp.ok) continue;

        const data = (await resp.json()) as {
          code?: string;
          waypoints?: Array<{
            waypoint_index?: number;
            trips_index?: number;
            location?: [number, number];
          }>;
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
        // Only accept single-trip solutions so waypoint_index maps cleanly to ordered stops
        if ((data.trips?.length ?? 0) > 1) {
          continue;
        }

        const orderIndices = Array<number>(points.length).fill(-1);
        const snappedPoints: [number, number][] = points.map((p) => [p.lat, p.lng]);
        data.waypoints.forEach((wp, origIdx) => {
          const pos = typeof wp.waypoint_index === 'number' ? wp.waypoint_index : origIdx;
          if (pos >= 0 && pos < points.length) {
            orderIndices[pos] = origIdx;
            if (
              Array.isArray(wp.location) &&
              wp.location.length === 2 &&
              Number.isFinite(wp.location[0]) &&
              Number.isFinite(wp.location[1])
            ) {
              snappedPoints[pos] = [wp.location[1], wp.location[0]];
            }
          }
        });
        const hasValidOrder =
          orderIndices.every((idx) => idx >= 0) &&
          new Set(orderIndices).size === points.length;
        if (!hasValidOrder) {
          continue;
        }

        const pathCoords: [number, number][] = (trip.geometry?.coordinates ?? []).map(
          ([lng, lat]) => [lat, lng]
        );

        return {
          available: true,
          source: 'osrm_trip',
          orderIndices,
          distanceMeters: Math.round(trip.distance ?? 0),
          durationMillis: Math.round((trip.duration ?? 0) * 1000),
          pathCoords,
          snappedPoints,
          legs: (trip.legs ?? []).map((leg) => ({
            distanceMeters: Math.round(leg.distance ?? 0),
            durationMillis: Math.round((leg.duration ?? 0) * 1000),
          })),
        };
      } catch {
        // Try next endpoint
      }
    }
  }

  const routePoints =
    tripType === 'round_trip' && points.length >= 2 ? [...points, points[0]] : points;
  const coordsStr = toOsrmCoordString(routePoints);

  for (const ep of endpoints) {
    try {
      const url = `${ep.baseUrl}/route/v1/${ep.profile}/${coordsStr}?geometries=geojson&overview=full`;
      const resp = await fetch(url);
      if (!resp.ok) continue;

      const data = (await resp.json()) as {
        code?: string;
        waypoints?: Array<{ location?: [number, number] }>;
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
      const snappedPoints: [number, number][] = points.map((p, i) => {
        const loc = data.waypoints?.[i]?.location;
        if (
          Array.isArray(loc) &&
          loc.length === 2 &&
          Number.isFinite(loc[0]) &&
          Number.isFinite(loc[1])
        ) {
          return [loc[1], loc[0]];
        }
        return [p.lat, p.lng];
      });

      return {
        available: true,
        source: 'osrm_route',
        orderIndices: points.map((_, i) => i),
        distanceMeters: Math.round(route.distance ?? 0),
        durationMillis: Math.round((route.duration ?? 0) * 1000),
        pathCoords,
        snappedPoints,
        legs: (route.legs ?? []).map((leg) => ({
          distanceMeters: Math.round(leg.distance ?? 0),
          durationMillis: Math.round((leg.duration ?? 0) * 1000),
        })),
      };
    } catch {
      // Try next endpoint
    }
  }

  return { available: false, reason: 'osrm_unavailable' };
}

export async function fetchShelteredWalkwaysDirect(bounds: {
  south: number;
  west: number;
  north: number;
  east: number;
}): Promise<DirectShelteredResult> {
  const s = Math.max(1.13, bounds.south);
  const w = Math.max(103.58, bounds.west);
  const n = Math.min(1.49, bounds.north);
  const e = Math.min(104.12, bounds.east);

  if (n <= s || e <= w) {
    return { segments: [], count: 0 };
  }

  if (n - s > 0.065 || e - w > 0.085) {
    return { tooWide: true, segments: [], count: 0 };
  }

  const round = (v: number) => Math.round(v * 200) / 200;
  const rs = Math.max(1.13, Math.floor(s * 200) / 200);
  const rw = Math.max(103.58, Math.floor(w * 200) / 200);
  const rn = Math.min(1.49, Math.ceil(n * 200) / 200);
  const re = Math.min(104.12, Math.ceil(e * 200) / 200);
  const cacheKey = `${round(rs)},${round(rw)},${round(rn)},${round(re)}`;

  const cached = shelteredCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return { segments: cached.segments, count: cached.segments.length };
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

  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const body = new URLSearchParams({ data: query }).toString();
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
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

      const segments: DirectShelteredSegment[] = [];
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

      if (shelteredCache.size > 80) {
        const oldestKey = shelteredCache.keys().next().value;
        if (oldestKey) shelteredCache.delete(oldestKey);
      }
      shelteredCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        segments,
      });

      return { segments, count: segments.length };
    } catch {
      // Try next mirror
    }
  }

  return {
    segments: [],
    count: 0,
    error: 'Sheltered walkways unavailable right now.',
  };
}

export async function fetchNearbyTransitDirect(params: {
  points: Array<{ lat: number; lng: number; postalCode?: string }>;
  radiusMeters: number;
}): Promise<DirectTransitResult> {
  const radius = Math.max(
    150,
    Math.min(1500, Number.isFinite(params.radiusMeters) ? Math.round(params.radiusMeters) : 500)
  );
  const stops = params.points
    .slice(0, 100)
    .filter(
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng)
    )
    .map((p) => ({
      lat: p.lat,
      lng: p.lng,
      postalCode: p.postalCode || '',
    }));

  if (stops.length === 0) {
    return { stations: [], busStops: [], radiusMeters: radius, ltaEnabled: false };
  }

  const centers: LatLng[] = [];
  const centerSeen = new Set<string>();
  for (const s of stops) {
    const k = `${s.lat.toFixed(3)},${s.lng.toFixed(3)}`;
    if (!centerSeen.has(k) && centers.length < 15) {
      centerSeen.add(k);
      centers.push({ lat: s.lat, lng: s.lng });
    }
  }

  const cacheKey = `osm|${radius}|${centers
    .map((c) => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`)
    .sort()
    .join(';')}`;

  const cached = transitCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return {
      stations: cached.stations,
      busStops: cached.busStops,
      radiusMeters: radius,
      ltaEnabled: false,
    };
  }

  const clauses: string[] = [];
  for (const c of centers) {
    const clat = c.lat.toFixed(5);
    const clng = c.lng.toFixed(5);
    clauses.push(`nwr["railway"="station"](around:${radius},${clat},${clng});`);
    clauses.push(`node["highway"="bus_stop"](around:${radius},${clat},${clng});`);
  }
  const query = `[out:json][timeout:15];(${clauses.join('')});out center tags;`;

  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const body = new URLSearchParams({ data: query }).toString();
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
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

      const stationByKey = new Map<string, DirectTransitItem>();
      const busByKey = new Map<string, DirectTransitItem>();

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
          const item: DirectTransitItem = {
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
            busByKey.set(dedupeKey, {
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
            });
          }
        }
      }

      const stations = Array.from(stationByKey.values()).sort(
        (a, b) => a.nearestDistanceMeters - b.nearestDistanceMeters
      );
      const busStops = Array.from(busByKey.values()).sort(
        (a, b) => a.nearestDistanceMeters - b.nearestDistanceMeters
      );

      if (transitCache.size > 60) {
        const oldest = transitCache.keys().next().value;
        if (oldest) transitCache.delete(oldest);
      }
      transitCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        stations,
        busStops,
      });

      return { stations, busStops, radiusMeters: radius, ltaEnabled: false };
    } catch {
      // Try next mirror
    }
  }

  return {
    stations: [],
    busStops: [],
    radiusMeters: radius,
    ltaEnabled: false,
    error: 'Nearby transit unavailable.',
  };
}
