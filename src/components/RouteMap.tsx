import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, Loader2, Maximize2, X } from 'lucide-react';
import {
  DistanceMatrixData,
  MAP_STYLE_OPTIONS,
  MapStyleKey,
  OptimizedRouteData,
  PostalStop,
  RouteLegSummary,
  TransitItem,
} from '../types';
import {
  findNearestNeighborForStop,
  formatDistanceKm,
  formatDuration,
} from '../lib/geo';

const SINGAPORE_CENTER: [number, number] = [1.3521, 103.8198];
const SINGAPORE_BOUNDS: [[number, number], [number, number]] = [
  [1.14, 103.58],
  [1.49, 104.12],
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TRANSIT_RADIUS_OPTIONS = [300, 500, 800, 1200] as const;

function formatRadiusLabel(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(meters % 1000 === 0 ? 0 : 1)}km` : `${meters}m`;
}

function getContrastTextColor(hex: string): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#0f172a' : '#ffffff';
}

interface ShelteredSegment {
  id: number;
  kind: 'covered' | 'corridor';
  name?: string;
  coords: [number, number][];
}

interface RouteMapProps {
  stops: PostalStop[];
  orderedStopIds: string[];
  route: OptimizedRouteData | null;
  matrix: DistanceMatrixData | null;
  selectedStopId: string | null;
  hoveredStopId: string | null;
  inspectedPair: { fromId: string; toId: string } | null;
  onSelectStop: (id: string | null) => void;
  onHoverStop: (id: string | null) => void;
  onSetStartStop: (id: string) => void;
}

export function RouteMap({
  stops,
  orderedStopIds,
  route,
  matrix,
  selectedStopId,
  hoveredStopId,
  inspectedPair,
  onSelectStop,
  onHoverStop,
  onSetStartStop,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const pairLayerRef = useRef<L.Polyline | null>(null);
  const shelteredLayerRef = useRef<L.LayerGroup | null>(null);
  const shelteredReqIdRef = useRef(0);
  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const transitReqIdRef = useRef(0);
  const markersRef = useRef<Record<string, L.Marker>>({});
  const lastFittedKeyRef = useRef<string>('');
  const stopsRef = useRef<PostalStop[]>(stops);

  const [mapStyle, setMapStyle] = useState<MapStyleKey>('onemap_default');
  const [showSheltered, setShowSheltered] = useState(false);
  const [shelteredLoading, setShelteredLoading] = useState(false);
  const [shelteredCount, setShelteredCount] = useState<number>(0);
  const [shelteredNeedsZoom, setShelteredNeedsZoom] = useState(false);
  const [shelteredError, setShelteredError] = useState<string | null>(null);

  const [showTransit, setShowTransit] = useState(false);
  const [transitRadius, setTransitRadius] = useState<number>(500);
  const [showMrt, setShowMrt] = useState(true);
  const [showBus, setShowBus] = useState(true);
  const [transitLoading, setTransitLoading] = useState(false);
  const [transitError, setTransitError] = useState<string | null>(null);
  const [transitStations, setTransitStations] = useState<TransitItem[]>([]);
  const [transitBusStops, setTransitBusStops] = useState<TransitItem[]>([]);
  const [ltaEnabled, setLtaEnabled] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layersOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayersOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [layersOpen]);

  const onSelectStopRef = useRef(onSelectStop);
  const onHoverStopRef = useRef(onHoverStop);
  const onSetStartStopRef = useRef(onSetStartStop);
  useEffect(() => {
    onSelectStopRef.current = onSelectStop;
    onHoverStopRef.current = onHoverStop;
    onSetStartStopRef.current = onSetStartStop;
    stopsRef.current = stops;
  });

  const stopsById = useMemo(() => {
    const dict: Record<string, PostalStop> = {};
    for (const s of stops) dict[s.id] = s;
    return dict;
  }, [stops]);

  const effectiveOrder = useMemo(() => {
    if (orderedStopIds.length > 0) {
      return orderedStopIds.filter((id) => Boolean(stopsById[id]));
    }
    return stops.map((s) => s.id);
  }, [orderedStopIds, stops, stopsById]);

  const incomingLegByStopId = useMemo(() => {
    const dict: Record<string, RouteLegSummary> = {};
    if (route) {
      for (let i = 0; i < route.legs.length; i++) {
        const leg = route.legs[i];
        if (route.returnsToStart && i === route.legs.length - 1) continue;
        dict[leg.toId] = leg;
      }
    }
    return dict;
  }, [route]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: SINGAPORE_CENTER,
      zoom: 12,
      minZoom: 11,
      maxZoom: 19,
      maxBounds: SINGAPORE_BOUNDS,
      maxBoundsViscosity: 0.7,
      zoomControl: true,
    });

    map.on('click', () => {
      onSelectStopRef.current(null);
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      routeLayerRef.current = null;
      pairLayerRef.current = null;
      shelteredLayerRef.current = null;
      transitLayerRef.current = null;
      markersRef.current = {};
    };
  }, []);

  // Sheltered walkway fetcher for current viewport
  const loadShelteredForViewport = useCallback(async (styleKey: MapStyleKey) => {
    const map = mapRef.current;
    if (!map) return;

    const zoom = map.getZoom();
    if (zoom < 14) {
      if (shelteredLayerRef.current) {
        shelteredLayerRef.current.clearLayers();
      }
      setShelteredCount(0);
      setShelteredNeedsZoom(true);
      setShelteredError(null);
      setShelteredLoading(false);
      return;
    }

    const bounds = map.getBounds();
    const reqId = ++shelteredReqIdRef.current;
    setShelteredNeedsZoom(false);
    setShelteredError(null);
    setShelteredLoading(true);

    try {
      const resp = await fetch('/api/sheltered-walkways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          south: bounds.getSouth(),
          west: bounds.getWest(),
          north: bounds.getNorth(),
          east: bounds.getEast(),
        }),
      });

      if (reqId !== shelteredReqIdRef.current) return;

      if (!resp.ok) {
        setShelteredError('Sheltered walkway data unavailable right now.');
        return;
      }

      const data = (await resp.json()) as {
        tooWide?: boolean;
        segments?: ShelteredSegment[];
      };

      if (reqId !== shelteredReqIdRef.current) return;

      if (data.tooWide) {
        shelteredLayerRef.current?.clearLayers();
        setShelteredCount(0);
        setShelteredNeedsZoom(true);
        return;
      }

      const segments = data.segments ?? [];
      if (!shelteredLayerRef.current) {
        shelteredLayerRef.current = L.layerGroup().addTo(map);
      } else {
        shelteredLayerRef.current.clearLayers();
      }

      const isNight = styleKey === 'onemap_night';
      for (const seg of segments) {
        const isCorridor = seg.kind === 'corridor';
        const polyline = L.polyline(seg.coords, {
          color: isCorridor
            ? isNight
              ? '#818cf8'
              : '#4f46e5'
            : isNight
              ? '#fbbf24'
              : '#d97706',
          weight: isCorridor ? 3 : 3.5,
          opacity: 0.85,
          dashArray: isCorridor ? '4 4' : undefined,
          lineCap: 'round',
          lineJoin: 'round',
        });

        const label = isCorridor ? 'Indoor Corridor / Passage' : 'Covered Walkway';
        const nameLine = seg.name
          ? `<div style="font-size:12px;color:#0f172a;margin-top:2px;">${escapeHtml(seg.name)}</div>`
          : '';
        polyline.bindPopup(
          `<div style="min-width:170px;">` +
            `<div style="font-size:11px;font-weight:600;color:${
              isCorridor ? '#4f46e5' : '#b45309'
            };">${label}</div>` +
            nameLine +
            `<div style="font-size:10px;color:#64748b;margin-top:4px;">Data © OpenStreetMap contributors</div>` +
            `</div>`
        );

        polyline.addTo(shelteredLayerRef.current);
      }

      setShelteredCount(segments.length);
    } catch {
      if (reqId !== shelteredReqIdRef.current) return;
      setShelteredError('Failed to load sheltered walkways.');
    } finally {
      if (reqId === shelteredReqIdRef.current) {
        setShelteredLoading(false);
      }
    }
  }, []);

  // Manage sheltered walkways layer lifecycle and debounced moveend listener
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!showSheltered) {
      shelteredReqIdRef.current += 1;
      if (shelteredLayerRef.current) {
        shelteredLayerRef.current.clearLayers();
        map.removeLayer(shelteredLayerRef.current);
        shelteredLayerRef.current = null;
      }
      setShelteredLoading(false);
      setShelteredCount(0);
      setShelteredNeedsZoom(false);
      setShelteredError(null);
      return;
    }

    if (!shelteredLayerRef.current) {
      shelteredLayerRef.current = L.layerGroup().addTo(map);
    }

    void loadShelteredForViewport(mapStyle);

    let timer: number | null = null;
    const handleMoveEnd = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void loadShelteredForViewport(mapStyle);
      }, 450);
    };

    map.on('moveend', handleMoveEnd);
    return () => {
      map.off('moveend', handleMoveEnd);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [showSheltered, mapStyle, loadShelteredForViewport]);

  const handleZoomInForSheltered = () => {
    const map = mapRef.current;
    if (!map) return;
    if (selectedStopId && stopsById[selectedStopId]) {
      const s = stopsById[selectedStopId];
      map.setView([s.lat, s.lng], 15, { animate: true });
      return;
    }
    if (stops.length > 0) {
      map.setView([stops[0].lat, stops[0].lng], 15, { animate: true });
      return;
    }
    map.setZoom(Math.max(15, map.getZoom() + 2), { animate: true });
  };

  // Primitive key representing plotted stop coordinates for transit fetches
  const stopsKey = stops
    .map((s) => `${s.postalCode}:${s.lat.toFixed(4)},${s.lng.toFixed(4)}`)
    .join('|');

  // Fetch nearby MRT/LRT stations and bus stops around plotted postal codes
  useEffect(() => {
    if (!showTransit || !stopsKey) {
      transitReqIdRef.current += 1;
      setTransitLoading(false);
      setTransitError(null);
      setTransitStations([]);
      setTransitBusStops([]);
      return;
    }

    const reqId = ++transitReqIdRef.current;
    setTransitLoading(true);
    setTransitError(null);

    const points = stopsRef.current.map((s) => ({
      lat: s.lat,
      lng: s.lng,
      postalCode: s.postalCode,
    }));

    void (async () => {
      try {
        const resp = await fetch('/api/nearby-transit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ points, radiusMeters: transitRadius }),
        });

        if (reqId !== transitReqIdRef.current) return;

        if (!resp.ok) {
          setTransitError('Nearby transit data unavailable right now.');
          setTransitStations([]);
          setTransitBusStops([]);
          return;
        }

        const data = (await resp.json()) as {
          stations?: TransitItem[];
          busStops?: TransitItem[];
          ltaEnabled?: boolean;
        };

        if (reqId !== transitReqIdRef.current) return;

        setTransitStations(data.stations ?? []);
        setTransitBusStops(data.busStops ?? []);
        setLtaEnabled(Boolean(data.ltaEnabled));
      } catch {
        if (reqId !== transitReqIdRef.current) return;
        setTransitError('Failed to load nearby transit.');
        setTransitStations([]);
        setTransitBusStops([]);
      } finally {
        if (reqId === transitReqIdRef.current) {
          setTransitLoading(false);
        }
      }
    })();
  }, [showTransit, stopsKey, transitRadius]);

  // Render MRT/LRT and bus stop markers underneath delivery stop pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!showTransit) {
      if (transitLayerRef.current) {
        transitLayerRef.current.clearLayers();
        map.removeLayer(transitLayerRef.current);
        transitLayerRef.current = null;
      }
      return;
    }

    if (!transitLayerRef.current) {
      transitLayerRef.current = L.layerGroup().addTo(map);
    } else {
      transitLayerRef.current.clearLayers();
    }

    const layer = transitLayerRef.current;
    const isNight = mapStyle === 'onemap_night';

    if (showBus) {
      for (const bus of transitBusStops) {
        const bg = isNight ? '#38bdf8' : '#0284c7';
        const fg = isNight ? '#0c4a6e' : '#ffffff';
        const icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div style="width:19px;height:19px;border-radius:5px;background:${bg};color:${fg};border:1.5px solid #ffffff;display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;box-shadow:0 1px 4px rgba(15,23,42,0.28);">B</div>`,
          iconSize: [19, 19],
          iconAnchor: [9.5, 9.5],
          popupAnchor: [0, -10],
        });

        const servicesList = bus.services ?? [];
        const servicesHtml =
          servicesList.length > 0
            ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:3px;">${servicesList
                .slice(0, 16)
                .map(
                  (svc) =>
                    `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;padding:1px 4px;border-radius:3px;background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;">${escapeHtml(svc)}</span>`
                )
                .join('')}${
                servicesList.length > 16
                  ? `<span style="font-size:10px;color:#64748b;padding:1px 2px;">+${servicesList.length - 16} more</span>`
                  : ''
              }</div>`
            : '';

        const roadLine = bus.road
          ? `<div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(bus.road)}</div>`
          : '';

        const shelterLine = bus.sheltered
          ? `<div style="font-size:10px;font-weight:500;color:#b45309;margin-top:4px;">Sheltered stop</div>`
          : '';

        const codeBadge = bus.ref
          ? `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#0369a1;background:#e0f2fe;padding:1px 5px;border-radius:3px;flex-shrink:0;">${escapeHtml(bus.ref)}</span>`
          : '';

        const marker = L.marker([bus.lat, bus.lng], {
          icon,
          zIndexOffset: 50,
          title: bus.ref ? `Bus Stop ${bus.ref}: ${bus.name}` : bus.name,
        }).addTo(layer);

        const arrivalsSlotHtml =
          ltaEnabled && bus.ref && /^\d{5}$/.test(bus.ref)
            ? `<div data-lta-arrivals="${escapeHtml(bus.ref)}" style="margin-top:6px;padding-top:5px;border-top:1px solid #f1f5f9;font-size:10px;color:#64748b;">Loading live arrivals...</div>`
            : '';

        marker.bindPopup(
          `<div style="min-width:190px;max-width:260px;">` +
            `<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">` +
            `<div style="font-size:12px;font-weight:600;color:#0f172a;line-height:1.3;">${escapeHtml(bus.name)}</div>` +
            codeBadge +
            `</div>` +
            roadLine +
            servicesHtml +
            shelterLine +
            arrivalsSlotHtml +
            `<div style="border-top:1px solid #f1f5f9;margin-top:6px;padding-top:5px;display:flex;justify-content:space-between;gap:10px;font-size:11px;">` +
            `<span style="color:#64748b;">Nearest postal</span>` +
            `<span style="font-family:'JetBrains Mono',monospace;color:#0f172a;">${escapeHtml(bus.nearestStopCode)} · ${escapeHtml(formatDistanceKm(bus.nearestDistanceMeters))}</span>` +
            `</div>` +
            `<div style="font-size:10px;color:#94a3b8;margin-top:4px;">${
              ltaEnabled ? 'Bus stops © LTA DataMall · ' : 'Data © OpenStreetMap contributors'
            }${ltaEnabled ? 'MRT © OpenStreetMap' : ''}</div>` +
            `</div>`
        );

        if (ltaEnabled && bus.ref && /^\d{5}$/.test(bus.ref)) {
          const stopCode = bus.ref;
          marker.on('popupopen', (e) => {
            const container = e.popup.getElement()?.querySelector(`[data-lta-arrivals="${stopCode}"]`) as HTMLElement | null;
            if (!container) return;
            void (async () => {
              try {
                const resp = await fetch(`/api/bus-arrival?code=${encodeURIComponent(stopCode)}`);
                if (!resp.ok) {
                  container.textContent = 'Live arrivals unavailable.';
                  return;
                }
                const data = (await resp.json()) as {
                  available?: boolean;
                  services?: Array<{
                    serviceNo: string;
                    arrivals: Array<{ etaMinutes: number | null; load: string }>;
                  }>;
                };
                if (!data.available || !data.services || data.services.length === 0) {
                  container.textContent = 'No upcoming buses right now.';
                  return;
                }
                const loadColor = (load: string) =>
                  load === 'LSD' ? '#dc2626' : load === 'SDA' ? '#d97706' : '#059669';
                const rows = data.services.slice(0, 8).map((svc) => {
                  const times = svc.arrivals
                    .map((a) => {
                      const label = a.etaMinutes === 0 ? 'Arr' : `${a.etaMinutes}m`;
                      return `<span style="color:${loadColor(a.load)};font-weight:600;">${escapeHtml(label)}</span>`;
                    })
                    .join('<span style="color:#cbd5e1;"> · </span>');
                  return `<div style="display:flex;justify-content:space-between;gap:8px;font-size:10px;line-height:1.5;"><span style="font-family:'JetBrains Mono',monospace;font-weight:600;color:#0f172a;">${escapeHtml(svc.serviceNo)}</span><span style="font-family:'JetBrains Mono',monospace;">${times}</span></div>`;
                });
                container.innerHTML =
                  `<div style="font-size:10px;font-weight:600;color:#0369a1;margin-bottom:3px;">Live Arrivals (LTA)</div>` +
                  rows.join('');
              } catch {
                container.textContent = 'Live arrivals unavailable.';
              }
            })();
          });
        }
      }
    }

    if (showMrt) {
      for (const station of transitStations) {
        const refs = station.ref
          ? station.ref
              .split(';')
              .map((r) => r.trim())
              .filter(Boolean)
          : [];
        const colours = station.colours ?? [];
        const primaryCode = refs[0] || (station.kind === 'lrt' ? 'LRT' : 'MRT');
        const primaryColour =
          colours[0] || (station.kind === 'lrt' ? '#64748b' : '#dc2626');
        const primaryFg = getContrastTextColor(primaryColour);

        const icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:9999px;background:${primaryColour};color:${primaryFg};border:2px solid #ffffff;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 5px rgba(15,23,42,0.32);transform:translate(-50%,-50%);">${escapeHtml(primaryCode)}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          popupAnchor: [0, -14],
        });

        const lineChips =
          refs.length > 0
            ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px;">${refs
                .map((code, i) => {
                  const bg = colours[i] || primaryColour;
                  const fg = getContrastTextColor(bg);
                  return `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;padding:1px 6px;border-radius:9999px;background:${bg};color:${fg};">${escapeHtml(code)}</span>`;
                })
                .join('')}</div>`
            : '';

        const kindLabel = station.kind === 'lrt' ? 'LRT Station' : 'MRT Station';
        const wheelchairLine = station.wheelchair
          ? `<div style="font-size:10px;color:#0f766e;font-weight:500;margin-top:4px;">Wheelchair accessible</div>`
          : '';

        const marker = L.marker([station.lat, station.lng], {
          icon,
          zIndexOffset: 120,
          title: `${station.name} (${kindLabel})`,
        }).addTo(layer);

        marker.bindPopup(
          `<div style="min-width:190px;max-width:250px;">` +
            `<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:#64748b;">${kindLabel}</div>` +
            `<div style="font-size:13px;font-weight:600;color:#0f172a;margin-top:1px;line-height:1.3;">${escapeHtml(station.name)}</div>` +
            lineChips +
            wheelchairLine +
            `<div style="border-top:1px solid #f1f5f9;margin-top:6px;padding-top:5px;display:flex;justify-content:space-between;gap:10px;font-size:11px;">` +
            `<span style="color:#64748b;">Nearest postal</span>` +
            `<span style="font-family:'JetBrains Mono',monospace;color:#0f172a;">${escapeHtml(station.nearestStopCode)} · ${escapeHtml(formatDistanceKm(station.nearestDistanceMeters))}</span>` +
            `</div>` +
            `<div style="font-size:10px;color:#94a3b8;margin-top:4px;">Data © OpenStreetMap contributors</div>` +
            `</div>`
        );
      }
    }
  }, [showTransit, transitStations, transitBusStops, showMrt, showBus, mapStyle, ltaEnabled]);

  // Update tile layer when user switches OneMap / Grey / Night / OSM
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const styleSpec =
      MAP_STYLE_OPTIONS.find((s) => s.key === mapStyle) ?? MAP_STYLE_OPTIONS[0];

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const layer = L.tileLayer(styleSpec.url, {
      attribution: styleSpec.attribution,
      maxZoom: styleSpec.maxZoom,
      detectRetina: true,
    }).addTo(map);

    tileLayerRef.current = layer;
  }, [mapStyle]);

  // Render route polyline
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routeLayerRef.current) {
      map.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }

    if (effectiveOrder.length < 2) return;

    let latlngs: [number, number][] = [];
    let isDashed = false;

    if (route && route.pathCoords.length >= 2) {
      latlngs = route.pathCoords;
      isDashed = route.source === 'straight_fallback';
    } else {
      latlngs = effectiveOrder
        .map((id) => stopsById[id])
        .filter((s): s is PostalStop => Boolean(s))
        .map((s) => [s.lat, s.lng] as [number, number]);
      if (route?.returnsToStart && latlngs.length >= 2) {
        latlngs.push(latlngs[0]);
      }
      isDashed = true;
    }

    if (latlngs.length < 2) return;

    const line = L.polyline(latlngs, {
      color: mapStyle === 'onemap_night' ? '#2dd4bf' : '#0f766e',
      weight: isDashed ? 3 : 4.5,
      opacity: isDashed ? 0.75 : 0.9,
      dashArray: isDashed ? '8 8' : undefined,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(map);

    routeLayerRef.current = line;
  }, [effectiveOrder, route, stopsById, mapStyle]);

  // Render numbered stop markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Remove stale markers
    Object.values(markersRef.current).forEach((m) => map.removeLayer(m));
    markersRef.current = {};

    effectiveOrder.forEach((stopId, idx) => {
      const stop = stopsById[stopId];
      if (!stop) return;

      const isStart = idx === 0;
      const isEnd =
        effectiveOrder.length > 1 &&
        idx === effectiveOrder.length - 1 &&
        !(route?.returnsToStart);
      const isSelected = selectedStopId === stopId;
      const isHighlighted =
        hoveredStopId === stopId ||
        inspectedPair?.fromId === stopId ||
        inspectedPair?.toId === stopId;

      const bg = isStart
        ? '#0f766e'
        : isEnd
          ? '#0f172a'
          : isSelected || isHighlighted
            ? '#f0fdfa'
            : '#ffffff';
      const fg = isStart || isEnd ? '#ffffff' : isSelected || isHighlighted ? '#134e4a' : '#0f172a';
      const border = isStart || isEnd ? '#ffffff' : isSelected || isHighlighted ? '#0f766e' : '#334155';
      const scale = isSelected ? 1.25 : isHighlighted ? 1.15 : 1;

      const icon = L.divIcon({
        className: 'pr-div-icon',
        html: `<div style="width:30px;height:30px;border-radius:9999px;background:${bg};color:${fg};border:2px solid ${border};display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:600;box-shadow:0 2px 6px rgba(15,23,42,0.28);transform:scale(${scale});transition:transform 150ms ease;">${idx + 1}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -16],
      });

      const incoming = incomingLegByStopId[stop.id];
      const nearest = findNearestNeighborForStop(stop.id, stops, matrix);

      const popupLines: string[] = [
        `<div style="min-width:210px;max-width:260px;">`,
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;">`,
        `<span style="font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(stop.postalCode)}</span>`,
        `<span style="font-size:11px;color:#64748b;">Stop ${idx + 1}${isStart ? ' · Start' : isEnd ? ' · Final' : ''}</span>`,
        `</div>`,
        `<p style="font-size:12px;line-height:1.4;color:#475569;margin:0 0 8px 0;">${escapeHtml(stop.formattedAddress)}</p>`,
        `<div style="border-top:1px solid #f1f5f9;padding-top:6px;font-size:11px;display:flex;flex-direction:column;gap:3px;">`,
      ];

      if (incoming) {
        popupLines.push(
          `<div style="display:flex;justify-content:space-between;gap:12px;"><span style="color:#64748b;">From previous</span><span style="font-family:'JetBrains Mono',monospace;color:#0f172a;">${escapeHtml(formatDistanceKm(incoming.distanceMeters))} · ${escapeHtml(formatDuration(incoming.durationMillis))}</span></div>`
        );
      }
      if (nearest) {
        popupLines.push(
          `<div style="display:flex;justify-content:space-between;gap:12px;"><span style="color:#64748b;">Nearest stop</span><span style="font-family:'JetBrains Mono',monospace;color:#0f172a;">${escapeHtml(nearest.stop.postalCode)} (${escapeHtml(formatDistanceKm(nearest.distanceMeters))})</span></div>`
        );
      }
      popupLines.push(`</div>`);

      if (!isStart) {
        popupLines.push(
          `<div style="border-top:1px solid #f1f5f9;margin-top:8px;padding-top:6px;"><button type="button" data-set-start="${escapeHtml(stop.id)}" style="background:none;border:none;padding:0;color:#0f766e;font-size:12px;font-weight:500;cursor:pointer;">Set as starting depot</button></div>`
        );
      }
      popupLines.push(`</div>`);

      const marker = L.marker([stop.lat, stop.lng], {
        icon,
        zIndexOffset: isSelected ? 1000 : isHighlighted ? 800 : isStart ? 600 : 200,
        title: `Stop ${idx + 1}: ${stop.postalCode}`,
      }).addTo(map);

      marker.bindPopup(popupLines.join(''));

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectStopRef.current(stop.id);
      });
      marker.on('mouseover', () => onHoverStopRef.current(stop.id));
      marker.on('mouseout', () => onHoverStopRef.current(null));
      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const btn = el?.querySelector('[data-set-start]') as HTMLButtonElement | null;
        if (btn) {
          btn.onclick = () => {
            onSetStartStopRef.current(stop.id);
            marker.closePopup();
          };
        }
      });

      markersRef.current[stop.id] = marker;
    });
  }, [
    effectiveOrder,
    stopsById,
    route,
    matrix,
    stops,
    selectedStopId,
    hoveredStopId,
    inspectedPair,
    incomingLegByStopId,
  ]);

  // Open popup & gently pan when selectedStopId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedStopId) return;
    const marker = markersRef.current[selectedStopId];
    const stop = stopsById[selectedStopId];
    if (!marker || !stop) return;
    map.panTo([stop.lat, stop.lng], { animate: true });
    marker.openPopup();
  }, [selectedStopId, stopsById]);

  // Highlight matrix pair line
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pairLayerRef.current) {
      map.removeLayer(pairLayerRef.current);
      pairLayerRef.current = null;
    }

    if (!inspectedPair) return;
    const from = stopsById[inspectedPair.fromId];
    const to = stopsById[inspectedPair.toId];
    if (!from || !to || from.id === to.id) return;

    const line = L.polyline(
      [
        [from.lat, from.lng],
        [to.lat, to.lng],
      ],
      {
        color: mapStyle === 'onemap_night' ? '#f8fafc' : '#0f172a',
        weight: 3.5,
        opacity: 0.9,
        dashArray: '6 8',
      }
    ).addTo(map);

    pairLayerRef.current = line;

    map.fitBounds(
      L.latLngBounds([
        [from.lat, from.lng],
        [to.lat, to.lng],
      ]),
      { padding: [64, 64] }
    );
  }, [inspectedPair, stopsById, mapStyle]);

  // Auto-fit bounds whenever plotted stops set changes
  const stopsBoundsKey = stops.map((s) => s.id).sort().join(',');
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (stops.length === 0) {
      lastFittedKeyRef.current = '';
      return;
    }
    if (lastFittedKeyRef.current === stopsBoundsKey) return;
    lastFittedKeyRef.current = stopsBoundsKey;

    if (stops.length === 1) {
      map.setView([stops[0].lat, stops[0].lng], 15, { animate: true });
      return;
    }

    const bounds = L.latLngBounds(stops.map((s) => [s.lat, s.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [52, 52] });
  }, [stops, stopsBoundsKey]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || stops.length === 0) return;
    if (stops.length === 1) {
      map.setView([stops[0].lat, stops[0].lng], 15, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(stops.map((s) => [s.lat, s.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [52, 52] });
  };

  return (
    <div className="relative w-full h-full min-h-[340px] bg-slate-100">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Clean Top-Right Map Controls: Layers Popover + Fit */}
      <div
        ref={layersMenuRef}
        className="absolute top-3 right-3 z-[400] flex flex-col items-end gap-2"
      >
        <div className="flex items-center gap-1.5">
          {stops.length > 0 && (
            <button
              type="button"
              onClick={handleFitAll}
              className="inline-flex items-center justify-center w-8 h-8 text-slate-700 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-md shadow-sm hover:bg-white hover:text-slate-900 transition-colors cursor-pointer"
              title="Fit all pins in view"
              aria-label="Fit all pins in view"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setLayersOpen((prev) => !prev)}
            aria-expanded={layersOpen}
            className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border rounded-md shadow-sm transition-colors cursor-pointer whitespace-nowrap ${
              layersOpen || showTransit || showSheltered
                ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                : 'bg-white/95 backdrop-blur-sm text-slate-800 border-slate-200 hover:bg-white'
            }`}
          >
            {transitLoading || shelteredLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Layers className="w-3.5 h-3.5" />
            )}
            Layers
            {(showTransit || showSheltered) && (
              <span className="font-mono text-[10px] opacity-80 tabular-nums">
                {(showTransit ? 1 : 0) + (showSheltered ? 1 : 0)}
              </span>
            )}
          </button>
        </div>

        {layersOpen && (
          <div className="w-[264px] bg-white border border-slate-200 rounded-lg shadow-lg p-3.5 text-xs text-slate-700">
            <div className="flex items-center justify-between mb-3">
              <span className="font-semibold text-slate-900">Map Layers</span>
              <button
                type="button"
                onClick={() => setLayersOpen(false)}
                className="p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                aria-label="Close layers menu"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Basemap Style */}
            <div>
              <p className="text-[11px] font-medium text-slate-500 mb-1.5">Style</p>
              <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-100 rounded-md">
                {MAP_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setMapStyle(opt.key)}
                    className={`py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      mapStyle === opt.key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Overlays */}
            <div className="mt-3.5 pt-3 border-t border-slate-100 space-y-2.5">
              <p className="text-[11px] font-medium text-slate-500">Overlays</p>

              {/* Transit Toggle */}
              <div>
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="text-slate-800">MRT & Bus Stops</span>
                  <input
                    type="checkbox"
                    checked={showTransit}
                    onChange={(e) => setShowTransit(e.target.checked)}
                    className="w-3.5 h-3.5 accent-teal-700 rounded cursor-pointer"
                  />
                </label>

                {showTransit && (
                  <div className="mt-2 pl-2 border-l border-slate-200 space-y-2">
                    <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-100 rounded">
                      {TRANSIT_RADIUS_OPTIONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setTransitRadius(r)}
                          className={`py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer tabular-nums ${
                            transitRadius === r
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {formatRadiusLabel(r)}
                        </button>
                      ))}
                    </div>

                    {stops.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        Plot postal codes to see nearby transit.
                      </p>
                    ) : transitError ? (
                      <p className="text-[11px] text-red-600">{transitError}</p>
                    ) : (
                      <div className="flex items-center gap-3 text-[11px]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={showMrt}
                            onChange={(e) => setShowMrt(e.target.checked)}
                            className="w-3 h-3 accent-red-600 rounded cursor-pointer"
                          />
                          <span>MRT ({transitLoading ? '…' : transitStations.length})</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={showBus}
                            onChange={(e) => setShowBus(e.target.checked)}
                            className="w-3 h-3 accent-sky-600 rounded cursor-pointer"
                          />
                          <span>Bus ({transitLoading ? '…' : transitBusStops.length})</span>
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sheltered Walkways Toggle */}
              <div>
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="text-slate-800">Sheltered Walkways</span>
                  <input
                    type="checkbox"
                    checked={showSheltered}
                    onChange={(e) => setShowSheltered(e.target.checked)}
                    className="w-3.5 h-3.5 accent-amber-600 rounded cursor-pointer"
                  />
                </label>

                {showSheltered && (
                  <div className="mt-2 pl-2 border-l border-slate-200 text-[11px] text-slate-500">
                    {shelteredNeedsZoom ? (
                      <div className="flex items-center justify-between gap-2">
                        <span>Zoom in closer to view.</span>
                        <button
                          type="button"
                          onClick={() => {
                            handleZoomInForSheltered();
                            setLayersOpen(false);
                          }}
                          className="font-medium text-amber-700 hover:text-amber-900 underline cursor-pointer whitespace-nowrap"
                        >
                          Zoom in
                        </button>
                      </div>
                    ) : shelteredError ? (
                      <span className="text-red-600">{shelteredError}</span>
                    ) : (
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-3 h-0.5 bg-amber-600 inline-block" />
                          Covered
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-3 h-0 border-t-2 border-dashed border-indigo-600 inline-block" />
                          Corridor
                        </span>
                        <span className="text-slate-400 ml-auto tabular-nums">
                          {shelteredLoading ? '…' : shelteredCount}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Minimal zoom prompt ONLY when sheltered walkways need zooming */}
      {showSheltered && shelteredNeedsZoom && !layersOpen && (
        <div className="absolute bottom-6 left-3 z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-md shadow-sm px-3 py-1.5 text-xs text-slate-700 flex items-center gap-2">
          <span>Zoom in to show sheltered walkways.</span>
          <button
            type="button"
            onClick={handleZoomInForSheltered}
            className="font-medium text-amber-700 hover:text-amber-900 underline cursor-pointer whitespace-nowrap"
          >
            Zoom in
          </button>
        </div>
      )}

      {stops.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-[400] flex justify-center px-4">
          <div className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-md px-3.5 py-2 text-xs text-slate-600 shadow-sm">
            Enter postal codes on the left to plot pins.
          </div>
        </div>
      )}
    </div>
  );
}
