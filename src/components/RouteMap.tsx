import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, Loader2, Maximize2, X } from 'lucide-react';
import {
  ClusterItem,
  MAP_STYLE_OPTIONS,
  MapStyleKey,
  OptimizedRouteData,
  PostalStop,
  RouteLegSummary,
  TransitItem,
} from '../types';
import { formatDistanceKm, formatDuration } from '../lib/geo';

const SINGAPORE_CENTER: [number, number] = [1.3521, 103.8198];
const SINGAPORE_BOUNDS: [[number, number], [number, number]] = [
  [1.14, 103.58],
  [1.49, 104.12],
];

const TRANSIT_RADIUS_OPTIONS = [300, 500, 800, 1200] as const;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRadiusLabel(meters: number): string {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(meters % 1000 === 0 ? 0 : 1)}km`
    : `${meters}m`;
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
  clusterItems: ClusterItem[];
  orderedClusterIds: string[];
  route: OptimizedRouteData | null;
  focusRequest: { lat: number; lng: number; seq: number } | null;
  fitRequestSeq: number;
  onToggleClusterItem: (item: ClusterItem) => void;
  onSetClusterStart: (id: string) => void;
}

export function RouteMap({
  stops,
  clusterItems,
  orderedClusterIds,
  route,
  focusRequest,
  fitRequestSeq,
  onToggleClusterItem,
  onSetClusterStart,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeHaloLayerRef = useRef<L.Polyline | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const shelteredLayerRef = useRef<L.LayerGroup | null>(null);
  const shelteredReqIdRef = useRef(0);
  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const transitReqIdRef = useRef(0);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const lastFittedKeyRef = useRef<string>('');
  const queryPointsRef = useRef<Array<{ lat: number; lng: number; postalCode: string }>>([]);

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

  const onToggleClusterRef = useRef(onToggleClusterItem);
  const onSetClusterStartRef = useRef(onSetClusterStart);
  useEffect(() => {
    onToggleClusterRef.current = onToggleClusterItem;
    onSetClusterStartRef.current = onSetClusterStart;
  });

  // Track cluster order & lookup maps
  const clusterOrderIndexById = useMemo(() => {
    const order =
      orderedClusterIds.length > 0
        ? orderedClusterIds
        : clusterItems.map((i) => i.id);
    const map: Record<string, number> = {};
    order.forEach((id, idx) => {
      map[id] = idx;
    });
    return map;
  }, [orderedClusterIds, clusterItems]);

  const clusterById = useMemo(() => {
    const dict: Record<string, ClusterItem> = {};
    for (const item of clusterItems) dict[item.id] = item;
    return dict;
  }, [clusterItems]);

  const incomingLegById = useMemo(() => {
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

  // Combined reference points for nearby transit lookups
  const combinedQueryPoints = useMemo(() => {
    const out: Array<{ lat: number; lng: number; postalCode: string }> = [];
    const seen = new Set<string>();
    for (const s of stops) {
      const k = `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({
          lat: s.lat,
          lng: s.lng,
          postalCode: s.postalCode || s.query || s.formattedAddress,
        });
      }
    }
    for (const c of clusterItems) {
      if (c.kind !== 'postal') continue;
      const k = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ lat: c.lat, lng: c.lng, postalCode: c.label });
      }
    }
    return out.slice(0, 100);
  }, [stops, clusterItems]);

  useEffect(() => {
    queryPointsRef.current = combinedQueryPoints;
  }, [combinedQueryPoints]);

  const queryPointsKey = combinedQueryPoints
    .map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
    .join('|');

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

  // Initialize Leaflet map once (zoom controls in bottomright to keep top-left clean)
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
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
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
      routeHaloLayerRef.current = null;
      routeLayerRef.current = null;
      shelteredLayerRef.current = null;
      transitLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Switch basemap tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const styleSpec =
      MAP_STYLE_OPTIONS.find((s) => s.key === mapStyle) ?? MAP_STYLE_OPTIONS[0];

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    tileLayerRef.current = L.tileLayer(styleSpec.url, {
      attribution: styleSpec.attribution,
      maxZoom: styleSpec.maxZoom,
      detectRetina: true,
    }).addTo(map);
  }, [mapStyle]);

  // Sheltered walkway loader
  const loadShelteredForViewport = useCallback(async (styleKey: MapStyleKey) => {
    const map = mapRef.current;
    if (!map) return;

    const zoom = map.getZoom();
    if (zoom < 14) {
      shelteredLayerRef.current?.clearLayers();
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
        setShelteredError('Sheltered walkways unavailable right now.');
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
          `<div style="min-width:160px;">` +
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
    if (stops.length > 0) {
      map.setView([stops[0].lat, stops[0].lng], 15, { animate: true });
      return;
    }
    if (clusterItems.length > 0) {
      map.setView([clusterItems[0].lat, clusterItems[0].lng], 15, { animate: true });
      return;
    }
    map.setZoom(Math.max(15, map.getZoom() + 2), { animate: true });
  };

  // Fetch nearby MRT/LRT & bus stops when transit overlay is active
  useEffect(() => {
    if (!showTransit || !queryPointsKey) {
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

    void (async () => {
      try {
        const resp = await fetch('/api/nearby-transit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            points: queryPointsRef.current,
            radiusMeters: transitRadius,
          }),
        });
        if (reqId !== transitReqIdRef.current) return;
        if (!resp.ok) {
          setTransitError('Nearby transit unavailable.');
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
        setTransitError('Failed to load transit.');
        setTransitStations([]);
        setTransitBusStops([]);
      } finally {
        if (reqId === transitReqIdRef.current) {
          setTransitLoading(false);
        }
      }
    })();
  }, [showTransit, queryPointsKey, transitRadius]);

  // Draw dual-layer navigation route polyline (soft casing + crisp core)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routeHaloLayerRef.current) {
      map.removeLayer(routeHaloLayerRef.current);
      routeHaloLayerRef.current = null;
    }
    if (routeLayerRef.current) {
      map.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }

    if (!route || route.pathCoords.length < 2) return;

    const isDashed = route.source === 'straight_fallback';
    const isNight = mapStyle === 'onemap_night';

    if (!isDashed) {
      routeHaloLayerRef.current = L.polyline(route.pathCoords, {
        color: isNight ? '#0f172a' : '#ffffff',
        weight: 9,
        opacity: 0.78,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(map);
    }

    routeLayerRef.current = L.polyline(route.pathCoords, {
      color: isNight ? '#f4977f' : '#e76f51',
      weight: isDashed ? 3 : 4.5,
      opacity: isDashed ? 0.8 : 0.96,
      dashArray: isDashed ? '8 8' : undefined,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(map);
  }, [route, mapStyle]);

  // Render postal/address pins + any selected cluster items that aren't in plotted stops/overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!markersLayerRef.current) {
      markersLayerRef.current = L.layerGroup().addTo(map);
    } else {
      markersLayerRef.current.clearLayers();
    }
    const layer = markersLayerRef.current;

    const renderedIds = new Set<string>();
    const totalClusterCount = Object.keys(clusterOrderIndexById).length;

    const attachClusterPopupHandlers = (
      marker: L.Marker,
      clusterItem: ClusterItem,
      isSelected: boolean,
      isStart: boolean
    ) => {
      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const toggleBtn = el?.querySelector(
          '[data-toggle-cluster]'
        ) as HTMLButtonElement | null;
        if (toggleBtn) {
          toggleBtn.onclick = () => {
            onToggleClusterRef.current(clusterItem);
            marker.closePopup();
          };
        }
        const startBtn = el?.querySelector(
          '[data-set-start]'
        ) as HTMLButtonElement | null;
        if (startBtn && isSelected && !isStart) {
          startBtn.onclick = () => {
            onSetClusterStartRef.current(clusterItem.id);
            marker.closePopup();
          };
        }
      });
    };

    const renderPostalMarker = (
      clusterItem: ClusterItem,
      formattedAddress: string,
      isPostalSix: boolean
    ) => {
      renderedIds.add(clusterItem.id);
      const orderIdx = clusterOrderIndexById[clusterItem.id];
      const isSelected = orderIdx !== undefined;
      const isStart = isSelected && orderIdx === 0;
      const isEnd =
        isSelected &&
        totalClusterCount > 1 &&
        orderIdx === totalClusterCount - 1 &&
        !route?.returnsToStart;

      let icon: L.DivIcon;
      if (isSelected) {
        const fill = isEnd ? '#264653' : '#e76f51';
        const gloss = isEnd ? '#3a6575' : '#f1947b';
        const halo = isEnd ? 'rgba(38,70,83,0.28)' : 'rgba(231,111,81,0.36)';
        const fontSize = orderIdx + 1 >= 100 ? '10' : orderIdx + 1 >= 10 ? '11.5' : '13';
        icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div class="pr-pin-wrap pr-pin-selected" style="width:36px;height:46px;">
            <svg width="36" height="46" viewBox="0 0 36 46" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <ellipse cx="18" cy="43" rx="9" ry="3" fill="${halo}"/>
              <ellipse cx="18" cy="43" rx="4.5" ry="1.6" fill="rgba(15,23,42,0.36)"/>
              <path d="M18 2C9.716 2 3 8.716 3 17C3 27.6 15.1 39.2 17.15 41.05C17.63 41.48 18.37 41.48 18.85 41.05C20.9 39.2 33 27.6 33 17C33 8.716 26.284 2 18 2Z" fill="${fill}" stroke="#ffffff" stroke-width="2.5"/>
              <path d="M18 5.2C11.483 5.2 6.2 10.483 6.2 17C6.2 19.6 7.05 22.35 8.5 25C8.5 14 14 8.5 24.5 9.2C22.6 6.75 20.45 5.2 18 5.2Z" fill="${gloss}" fill-opacity="0.55"/>
              <text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="'JetBrains Mono', monospace" font-size="${fontSize}" font-weight="700">${orderIdx + 1}</text>
            </svg>
          </div>`,
          iconSize: [36, 46],
          iconAnchor: [18, 43],
          popupAnchor: [0, -40],
        });
      } else {
        icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div class="pr-pin-wrap" style="width:30px;height:40px;">
            <svg width="30" height="40" viewBox="0 0 30 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <ellipse cx="15" cy="37.2" rx="5" ry="1.8" fill="rgba(15,23,42,0.34)"/>
              <path d="M15 2C8.096 2 2.5 7.596 2.5 14.5C2.5 23.3 12.6 33.4 14.2 34.95C14.65 35.38 15.35 35.38 15.8 34.95C17.4 33.4 27.5 23.3 27.5 14.5C27.5 7.596 21.904 2 15 2Z" fill="#264653" stroke="#ffffff" stroke-width="2.5"/>
              <path d="M15 4.8C9.643 4.8 5.3 9.143 5.3 14.5C5.3 16.5 5.95 18.6 7.05 20.6C7.15 11.7 11.75 7.4 20.2 7.8C18.75 5.95 16.95 4.8 15 4.8Z" fill="#3a6575" fill-opacity="0.5"/>
              <circle cx="15" cy="14.2" r="5" fill="#ffffff"/>
            </svg>
          </div>`,
          iconSize: [30, 40],
          iconAnchor: [15, 37],
          popupAnchor: [0, -34],
        });
      }

      const incoming = incomingLegById[clusterItem.id];
      const legHtml = incoming
        ? `<div style="margin-top:5px;font-family:'JetBrains Mono',monospace;font-size:11px;color:#c24c30;">${escapeHtml(formatDistanceKm(incoming.distanceMeters))} · ${escapeHtml(formatDuration(incoming.durationMillis))} from previous</div>`
        : '';

      const actionBtn = isSelected
        ? `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;font-size:11px;font-weight:600;cursor:pointer;">Remove from cluster</button>`
        : `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:none;background:#e76f51;color:#ffffff;font-size:11px;font-weight:600;cursor:pointer;">Add to cluster</button>`;

      const startBtn =
        isSelected && !isStart
          ? `<button type="button" data-set-start="1" style="background:none;border:none;padding:0;color:#c24c30;font-size:11px;font-weight:500;cursor:pointer;">Set as start</button>`
          : '';

      const marker = L.marker([clusterItem.lat, clusterItem.lng], {
        icon,
        zIndexOffset: isSelected ? 900 : 400,
        title: clusterItem.label,
      }).addTo(layer);

      marker.bindPopup(
        `<div style="min-width:195px;max-width:255px;">` +
          `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:3px;">` +
          `<span style="font-family:${isPostalSix ? "'JetBrains Mono',monospace" : 'inherit'};font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(clusterItem.label)}</span>` +
          `${isSelected ? `<span style="font-size:10px;color:#c24c30;font-weight:600;">#${orderIdx + 1}${isStart ? ' · Start' : ''}</span>` : ''}` +
          `</div>` +
          `<p style="font-size:11px;line-height:1.4;color:#475569;margin:0;">${escapeHtml(formattedAddress)}</p>` +
          legHtml +
          `<div style="margin-top:8px;padding-top:7px;border-top:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;gap:8px;">` +
          actionBtn +
          startBtn +
          `</div>` +
          `</div>`
      );

      attachClusterPopupHandlers(marker, clusterItem, isSelected, isStart);
    };

    for (const stop of stops) {
      const id = `postal:${stop.id}`;
      const isPostalSix = /^\d{6}$/.test(stop.postalCode);
      const item: ClusterItem = {
        id,
        kind: 'postal',
        label: isPostalSix ? stop.postalCode : stop.query || stop.formattedAddress,
        subtitle: stop.formattedAddress,
        lat: stop.lat,
        lng: stop.lng,
      };
      renderPostalMarker(item, stop.formattedAddress, isPostalSix);
    }

    // Ensure saved cluster postal items that aren't currently in `stops` still show
    for (const c of clusterItems) {
      if (c.kind === 'postal' && !renderedIds.has(c.id)) {
        renderPostalMarker(c, c.subtitle || c.label, /^\d{6}$/.test(c.label));
      }
    }
  }, [stops, clusterItems, clusterOrderIndexById, incomingLegById, route]);

  // Render MRT/LRT and Bus stop markers (overlay OR pinned because they are in cluster)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!transitLayerRef.current) {
      transitLayerRef.current = L.layerGroup().addTo(map);
    } else {
      transitLayerRef.current.clearLayers();
    }
    const layer = transitLayerRef.current;
    const isNight = mapStyle === 'onemap_night';

    const renderedBusIds = new Set<string>();
    const renderedStationIds = new Set<string>();

    const renderBusMarker = (bus: {
      clusterId: string;
      name: string;
      lat: number;
      lng: number;
      ref?: string;
      road?: string;
      services?: string[];
      sheltered?: boolean;
      nearestStopCode?: string;
      nearestDistanceMeters?: number;
    }) => {
      renderedBusIds.add(bus.clusterId);
      const orderIdx = clusterOrderIndexById[bus.clusterId];
      const isSelected = orderIdx !== undefined;
      const isStart = isSelected && orderIdx === 0;

      const bg = isSelected ? '#e76f51' : isNight ? '#38bdf8' : '#0284c7';
      const fg = isSelected ? '#ffffff' : isNight ? '#0c4a6e' : '#ffffff';
      const ring = isSelected ? 'box-shadow:0 0 0 2px #e76f51, 0 2px 6px rgba(15,23,42,0.34);' : 'box-shadow:0 1px 4px rgba(15,23,42,0.28);';

      const icon = L.divIcon({
        className: 'pr-div-icon',
        html: `<div style="position:relative;width:${isSelected ? 24 : 19}px;height:${isSelected ? 24 : 19}px;border-radius:5px;background:${bg};color:${fg};border:1.5px solid #ffffff;display:flex;align-items:center;justify-content:center;font-family:'${isSelected ? 'JetBrains Mono' : 'Plus Jakarta Sans'}',sans-serif;font-size:${isSelected ? 11 : 10}px;font-weight:700;${ring}">${isSelected ? orderIdx + 1 : 'B'}</div>`,
        iconSize: isSelected ? [24, 24] : [19, 19],
        iconAnchor: isSelected ? [12, 12] : [9.5, 9.5],
        popupAnchor: [0, -12],
      });

      const servicesList = bus.services ?? [];
      const servicesHtml =
        servicesList.length > 0
          ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:3px;">${servicesList
              .slice(0, 12)
              .map(
                (svc) =>
                  `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;padding:1px 4px;border-radius:3px;background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;">${escapeHtml(svc)}</span>`
              )
              .join('')}${
              servicesList.length > 12
                ? `<span style="font-size:10px;color:#64748b;padding:1px 2px;">+${servicesList.length - 12}</span>`
                : ''
            }</div>`
          : '';

      const roadLine = bus.road
        ? `<div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(bus.road)}</div>`
        : '';
      const shelterLine = bus.sheltered
        ? `<div style="font-size:10px;font-weight:500;color:#b45309;margin-top:3px;">Sheltered</div>`
        : '';
      const codeBadge = bus.ref
        ? `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#0369a1;background:#e0f2fe;padding:1px 5px;border-radius:3px;flex-shrink:0;">${escapeHtml(bus.ref)}</span>`
        : '';

      const incoming = incomingLegById[bus.clusterId];
      const legHtml = incoming
        ? `<div style="margin-top:5px;font-family:'JetBrains Mono',monospace;font-size:11px;color:#c24c30;">${escapeHtml(formatDistanceKm(incoming.distanceMeters))} · ${escapeHtml(formatDuration(incoming.durationMillis))} from previous</div>`
        : '';

      const arrivalsSlotHtml =
        ltaEnabled && bus.ref && /^\d{5}$/.test(bus.ref)
          ? `<div data-lta-arrivals="${escapeHtml(bus.ref)}" style="margin-top:6px;padding-top:5px;border-top:1px solid #f1f5f9;font-size:10px;color:#64748b;">Loading live arrivals...</div>`
          : '';

      const clusterItem: ClusterItem = {
        id: bus.clusterId,
        kind: 'bus',
        label: bus.name,
        subtitle: [bus.ref, bus.road].filter(Boolean).join(' · ') || 'Bus Stop',
        lat: bus.lat,
        lng: bus.lng,
        ref: bus.ref,
      };

      const actionBtn = isSelected
        ? `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;font-size:11px;font-weight:600;cursor:pointer;">Remove from cluster</button>`
        : `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:none;background:#e76f51;color:#ffffff;font-size:11px;font-weight:600;cursor:pointer;">Add to cluster</button>`;

      const startBtn =
        isSelected && !isStart
          ? `<button type="button" data-set-start="1" style="background:none;border:none;padding:0;color:#c24c30;font-size:11px;font-weight:500;cursor:pointer;">Set as start</button>`
          : '';

      const marker = L.marker([bus.lat, bus.lng], {
        icon,
        zIndexOffset: isSelected ? 880 : 60,
        title: bus.ref ? `Bus Stop ${bus.ref}: ${bus.name}` : bus.name,
      }).addTo(layer);

      marker.bindPopup(
        `<div style="min-width:195px;max-width:255px;">` +
          `<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">` +
          `<div style="font-size:12px;font-weight:600;color:#0f172a;line-height:1.3;">${escapeHtml(bus.name)}</div>` +
          codeBadge +
          `</div>` +
          roadLine +
          servicesHtml +
          shelterLine +
          arrivalsSlotHtml +
          legHtml +
          `<div style="margin-top:8px;padding-top:7px;border-top:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;gap:8px;">` +
          actionBtn +
          startBtn +
          `</div>` +
          `</div>`
      );

      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const toggleBtn = el?.querySelector('[data-toggle-cluster]') as HTMLButtonElement | null;
        if (toggleBtn) {
          toggleBtn.onclick = () => {
            onToggleClusterRef.current(clusterItem);
            marker.closePopup();
          };
        }
        const sBtn = el?.querySelector('[data-set-start]') as HTMLButtonElement | null;
        if (sBtn && isSelected && !isStart) {
          sBtn.onclick = () => {
            onSetClusterStartRef.current(clusterItem.id);
            marker.closePopup();
          };
        }

        if (ltaEnabled && bus.ref && /^\d{5}$/.test(bus.ref)) {
          const stopCode = bus.ref;
          const container = el?.querySelector(
            `[data-lta-arrivals="${stopCode}"]`
          ) as HTMLElement | null;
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
              const rows = data.services.slice(0, 6).map((svc) => {
                const times = svc.arrivals
                  .map((a) => {
                    const label = a.etaMinutes === 0 ? 'Arr' : `${a.etaMinutes}m`;
                    return `<span style="color:${loadColor(a.load)};font-weight:600;">${escapeHtml(label)}</span>`;
                  })
                  .join('<span style="color:#cbd5e1;"> · </span>');
                return `<div style="display:flex;justify-content:space-between;gap:8px;font-size:10px;line-height:1.5;"><span style="font-family:'JetBrains Mono',monospace;font-weight:600;color:#0f172a;">${escapeHtml(svc.serviceNo)}</span><span style="font-family:'JetBrains Mono',monospace;">${times}</span></div>`;
              });
              container.innerHTML =
                `<div style="font-size:10px;font-weight:600;color:#0369a1;margin-bottom:2px;">Live Arrivals</div>` +
                rows.join('');
            } catch {
              container.textContent = 'Live arrivals unavailable.';
            }
          })();
        }
      });
    };

    const renderStationMarker = (st: {
      clusterId: string;
      kind: 'mrt' | 'lrt';
      name: string;
      lat: number;
      lng: number;
      ref?: string;
      colours?: string[];
      wheelchair?: boolean;
    }) => {
      renderedStationIds.add(st.clusterId);
      const orderIdx = clusterOrderIndexById[st.clusterId];
      const isSelected = orderIdx !== undefined;
      const isStart = isSelected && orderIdx === 0;

      const refs = st.ref
        ? st.ref
            .split(';')
            .map((r) => r.trim())
            .filter(Boolean)
        : [];
      const colours = st.colours ?? [];
      const primaryCode = refs[0] || (st.kind === 'lrt' ? 'LRT' : 'MRT');
      const primaryColour =
        colours[0] || (st.kind === 'lrt' ? '#64748b' : '#dc2626');
      const primaryFg = getContrastTextColor(primaryColour);

      const badgeHtml = isSelected
        ? `<span style="margin-left:4px;display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:9999px;background:#e76f51;color:#ffffff;font-size:9px;font-weight:700;">${orderIdx + 1}</span>`
        : '';

      const icon = L.divIcon({
        className: 'pr-div-icon',
        html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:9999px;background:${primaryColour};color:${primaryFg};border:2px solid ${isSelected ? '#e76f51' : '#ffffff'};font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.34);transform:translate(-50%,-50%);">${escapeHtml(primaryCode)}${badgeHtml}</div>`,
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

      const kindLabel = st.kind === 'lrt' ? 'LRT Station' : 'MRT Station';
      const incoming = incomingLegById[st.clusterId];
      const legHtml = incoming
        ? `<div style="margin-top:5px;font-family:'JetBrains Mono',monospace;font-size:11px;color:#c24c30;">${escapeHtml(formatDistanceKm(incoming.distanceMeters))} · ${escapeHtml(formatDuration(incoming.durationMillis))} from previous</div>`
        : '';

      const clusterItem: ClusterItem = {
        id: st.clusterId,
        kind: st.kind,
        label: st.name,
        subtitle: refs.length > 0 ? refs.join(' · ') : kindLabel,
        lat: st.lat,
        lng: st.lng,
        ref: st.ref,
        colour: primaryColour,
      };

      const actionBtn = isSelected
        ? `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;font-size:11px;font-weight:600;cursor:pointer;">Remove from cluster</button>`
        : `<button type="button" data-toggle-cluster="1" style="padding:5px 10px;border-radius:5px;border:none;background:#e76f51;color:#ffffff;font-size:11px;font-weight:600;cursor:pointer;">Add to cluster</button>`;

      const startBtn =
        isSelected && !isStart
          ? `<button type="button" data-set-start="1" style="background:none;border:none;padding:0;color:#c24c30;font-size:11px;font-weight:500;cursor:pointer;">Set as start</button>`
          : '';

      const marker = L.marker([st.lat, st.lng], {
        icon,
        zIndexOffset: isSelected ? 890 : 120,
        title: `${st.name} (${kindLabel})`,
      }).addTo(layer);

      marker.bindPopup(
        `<div style="min-width:195px;max-width:255px;">` +
          `<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:#64748b;">${kindLabel}</div>` +
          `<div style="font-size:13px;font-weight:600;color:#0f172a;margin-top:1px;line-height:1.3;">${escapeHtml(st.name)}</div>` +
          lineChips +
          legHtml +
          `<div style="margin-top:8px;padding-top:7px;border-top:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;gap:8px;">` +
          actionBtn +
          startBtn +
          `</div>` +
          `</div>`
      );

      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const toggleBtn = el?.querySelector('[data-toggle-cluster]') as HTMLButtonElement | null;
        if (toggleBtn) {
          toggleBtn.onclick = () => {
            onToggleClusterRef.current(clusterItem);
            marker.closePopup();
          };
        }
        const sBtn = el?.querySelector('[data-set-start]') as HTMLButtonElement | null;
        if (sBtn && isSelected && !isStart) {
          sBtn.onclick = () => {
            onSetClusterStartRef.current(clusterItem.id);
            marker.closePopup();
          };
        }
      });
    };

    if (showTransit && showBus) {
      for (const bus of transitBusStops) {
        const clusterId = bus.ref ? `bus:${bus.ref}` : `bus:${bus.id}`;
        renderBusMarker({
          clusterId,
          name: bus.name,
          lat: bus.lat,
          lng: bus.lng,
          ref: bus.ref,
          road: bus.road,
          services: bus.services,
          sheltered: bus.sheltered,
          nearestStopCode: bus.nearestStopCode,
          nearestDistanceMeters: bus.nearestDistanceMeters,
        });
      }
    }

    if (showTransit && showMrt) {
      for (const st of transitStations) {
        const clusterId = `station:${st.id}`;
        renderStationMarker({
          clusterId,
          kind: st.kind === 'lrt' ? 'lrt' : 'mrt',
          name: st.name,
          lat: st.lat,
          lng: st.lng,
          ref: st.ref,
          colours: st.colours,
          wheelchair: st.wheelchair,
        });
      }
    }

    // Always render transit items that belong to the active cluster (even if overlay is toggled off)
    for (const c of clusterItems) {
      if (c.kind === 'bus' && !renderedBusIds.has(c.id)) {
        renderBusMarker({
          clusterId: c.id,
          name: c.label,
          lat: c.lat,
          lng: c.lng,
          ref: c.ref,
          road: c.subtitle,
        });
      } else if ((c.kind === 'mrt' || c.kind === 'lrt') && !renderedStationIds.has(c.id)) {
        renderStationMarker({
          clusterId: c.id,
          kind: c.kind,
          name: c.label,
          lat: c.lat,
          lng: c.lng,
          ref: c.ref,
          colours: c.colour ? [c.colour] : undefined,
        });
      }
    }
  }, [
    showTransit,
    showMrt,
    showBus,
    transitStations,
    transitBusStops,
    clusterItems,
    clusterOrderIndexById,
    incomingLegById,
    mapStyle,
    ltaEnabled,
    clusterById,
  ]);

  // Smooth pan on focus request
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusRequest) return;
    map.setView([focusRequest.lat, focusRequest.lng], Math.max(map.getZoom(), 15), {
      animate: true,
    });
  }, [focusRequest]);

  // Auto-fit bounds when plotted stops set changes or explicit fit requested
  const fitAllPoints = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = [];
    for (const s of stops) pts.push([s.lat, s.lng]);
    for (const c of clusterItems) pts.push([c.lat, c.lng]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15, { animate: true });
      return;
    }
    map.fitBounds(L.latLngBounds(pts), { padding: [64, 64] });
  }, [stops, clusterItems]);

  const stopsBoundsKey = stops.map((s) => s.id).sort().join(',');
  useEffect(() => {
    if (stops.length === 0) {
      lastFittedKeyRef.current = '';
      return;
    }
    if (lastFittedKeyRef.current === stopsBoundsKey) return;
    lastFittedKeyRef.current = stopsBoundsKey;
    fitAllPoints();
  }, [stops, stopsBoundsKey, fitAllPoints]);

  useEffect(() => {
    if (fitRequestSeq > 0) {
      fitAllPoints();
    }
  }, [fitRequestSeq, fitAllPoints]);

  const hasAnyPoints = stops.length > 0 || clusterItems.length > 0;

  return (
    <div className="relative w-full h-full bg-slate-100">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Unified Top-Right Frosted Glass Dock: Fit + Layers */}
      <div
        ref={layersMenuRef}
        className="absolute top-3.5 right-3.5 z-[500] flex flex-col items-end gap-2.5"
      >
        <div className="flex items-center h-11 p-1 bg-white/88 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/8 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)]">
          {hasAnyPoints && (
            <>
              <button
                type="button"
                onClick={fitAllPoints}
                className="inline-flex items-center justify-center w-9 h-full text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.05] rounded-xl transition-colors cursor-pointer"
                title="Fit all pins"
                aria-label="Fit all pins"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
              <span className="h-5 w-px bg-slate-200/90 mx-0.5 shrink-0" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => setLayersOpen((prev) => !prev)}
            aria-expanded={layersOpen}
            className={`inline-flex items-center gap-1.5 h-full px-3 text-xs font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
              layersOpen || showTransit || showSheltered
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.05]'
            }`}
          >
            {transitLoading || shelteredLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Layers className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Layers</span>
            {(showTransit || showSheltered) && (
              <span className="font-mono text-[10px] opacity-80 tabular-nums">
                {(showTransit ? 1 : 0) + (showSheltered ? 1 : 0)}
              </span>
            )}
          </button>
        </div>

        {layersOpen && (
          <div className="pr-pop-in w-[272px] max-w-[calc(100vw-28px)] bg-white/92 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.28)] p-4 text-xs text-slate-700">
            <div className="flex items-center justify-between mb-3.5">
              <span className="text-[13px] font-semibold text-slate-900 tracking-tight">
                Map Layers
              </span>
              <button
                type="button"
                onClick={() => setLayersOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg cursor-pointer"
                aria-label="Close layers menu"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div>
              <p className="text-[11px] font-medium text-slate-500 mb-1.5">Basemap</p>
              <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-xl">
                {MAP_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setMapStyle(opt.key)}
                    className={`py-1.5 text-[11px] font-medium rounded-[10px] transition-all cursor-pointer whitespace-nowrap ${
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

            <div className="mt-4 pt-3.5 border-t border-slate-900/6 space-y-3">
              {/* Transit Switch */}
              <div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showTransit}
                  onClick={() => setShowTransit((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 cursor-pointer select-none"
                >
                  <span className="text-[12px] font-medium text-slate-800">
                    MRT & Bus Stops
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      showTransit ? 'bg-[#e76f51]' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        showTransit ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </span>
                </button>

                {showTransit && (
                  <div className="mt-2.5 pl-1 space-y-2">
                    <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-lg">
                      {TRANSIT_RADIUS_OPTIONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setTransitRadius(r)}
                          className={`py-1 text-[10px] font-medium rounded-md transition-all cursor-pointer tabular-nums ${
                            transitRadius === r
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {formatRadiusLabel(r)}
                        </button>
                      ))}
                    </div>

                    {!queryPointsKey ? (
                      <p className="text-[11px] text-slate-400">
                        Plot locations first to load nearby transit.
                      </p>
                    ) : transitError ? (
                      <p className="text-[11px] text-red-600">{transitError}</p>
                    ) : (
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setShowMrt((prev) => !prev)}
                          className={`flex-1 py-1 px-2 rounded-lg font-medium transition-colors cursor-pointer tabular-nums ${
                            showMrt
                              ? 'bg-red-50 text-red-700 ring-1 ring-red-200/80'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          MRT · {transitLoading ? '…' : transitStations.length}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowBus((prev) => !prev)}
                          className={`flex-1 py-1 px-2 rounded-lg font-medium transition-colors cursor-pointer tabular-nums ${
                            showBus
                              ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          Bus · {transitLoading ? '…' : transitBusStops.length}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sheltered Walkways Switch */}
              <div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showSheltered}
                  onClick={() => setShowSheltered((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 cursor-pointer select-none"
                >
                  <span className="text-[12px] font-medium text-slate-800">
                    Sheltered Walkways
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      showSheltered ? 'bg-amber-500' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        showSheltered ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </span>
                </button>

                {showSheltered && (
                  <div className="mt-2 pl-1 text-[11px] text-slate-500">
                    {shelteredNeedsZoom ? (
                      <div className="flex items-center justify-between gap-2">
                        <span>Zoom in closer to view paths.</span>
                        <button
                          type="button"
                          onClick={() => {
                            handleZoomInForSheltered();
                            setLayersOpen(false);
                          }}
                          className="font-semibold text-amber-700 hover:text-amber-900 underline cursor-pointer whitespace-nowrap"
                        >
                          Zoom in
                        </button>
                      </div>
                    ) : shelteredError ? (
                      <span className="text-red-600">{shelteredError}</span>
                    ) : (
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-3 h-0.5 bg-amber-600 inline-block rounded-full" />
                          Covered
                        </span>
                        <span className="inline-flex items-center gap-1.5">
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

      {/* Minimal frosted zoom prompt if sheltered walkways need zoom */}
      {showSheltered && shelteredNeedsZoom && !layersOpen && (
        <div className="pr-pop-in absolute bottom-20 left-3.5 z-[450] bg-white/90 backdrop-blur-xl ring-1 ring-slate-900/8 rounded-2xl shadow-lg px-3.5 py-2 text-xs text-slate-700 flex items-center gap-2.5">
          <span>Zoom in to show sheltered walkways.</span>
          <button
            type="button"
            onClick={handleZoomInForSheltered}
            className="font-semibold text-amber-700 hover:text-amber-900 underline cursor-pointer whitespace-nowrap"
          >
            Zoom in
          </button>
        </div>
      )}
    </div>
  );
}
