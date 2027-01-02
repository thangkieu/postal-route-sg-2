import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Check, Lasso, Layers, Loader2, LocateFixed, Maximize2, X } from 'lucide-react';
import {
  ClusterItem,
  MAP_STYLE_OPTIONS,
  MapStyleKey,
  OptimizedRouteData,
  PostalStop,
  RouteInteractionMode,
  TransitItem,
  TravelModeKey,
} from '../types';
import {
  fetchNearbyTransitDirect,
  fetchPostalBlockDetailsDirect,
  fetchShelteredWalkwaysDirect,
  getCachedPostalBlockDetails,
  PostalBlockInfo,
} from '../lib/directApi';
import {
  ACCENT_PALETTES,
  AccentThemeKey,
  applyAccentTheme,
  getAccentPalette,
  loadSavedAccentKey,
  saveAccentKey,
} from '../lib/accentTheme';
import { getRegionForStop, SgRegionKey } from '../lib/regions';
import { extractPinUnitLabel } from '../lib/extractLocations';

function pointInPolygon(
  point: { x: number; y: number },
  polygon: Array<{ x: number; y: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const SINGAPORE_CENTER: [number, number] = [1.3521, 103.8198];
const SINGAPORE_BOUNDS: [[number, number], [number, number]] = [
  [1.14, 103.58],
  [1.49, 104.12],
];

const TRANSIT_RADIUS_OPTIONS = [300, 500, 800, 1200] as const;
const MAP_PREFS_KEY = 'postalroute_sg_map_prefs_v1';

interface SavedMapPrefs {
  mapStyle: MapStyleKey;
  showSheltered: boolean;
  showTransit: boolean;
  transitRadius: number;
  showMrt: boolean;
  showBus: boolean;
}

const DEFAULT_MAP_PREFS: SavedMapPrefs = {
  mapStyle: 'onemap_default',
  showSheltered: false,
  showTransit: false,
  transitRadius: 500,
  showMrt: true,
  showBus: true,
};

function loadMapPrefs(): SavedMapPrefs {
  try {
    const raw = localStorage.getItem(MAP_PREFS_KEY);
    if (!raw) return DEFAULT_MAP_PREFS;
    const parsed = JSON.parse(raw) as Partial<SavedMapPrefs>;
    const validStyle = MAP_STYLE_OPTIONS.some((o) => o.key === parsed.mapStyle)
      ? (parsed.mapStyle as MapStyleKey)
      : DEFAULT_MAP_PREFS.mapStyle;
    const validRadius = (TRANSIT_RADIUS_OPTIONS as readonly number[]).includes(
      parsed.transitRadius as number
    )
      ? (parsed.transitRadius as number)
      : DEFAULT_MAP_PREFS.transitRadius;
    return {
      mapStyle: validStyle,
      showSheltered:
        typeof parsed.showSheltered === 'boolean'
          ? parsed.showSheltered
          : DEFAULT_MAP_PREFS.showSheltered,
      showTransit:
        typeof parsed.showTransit === 'boolean'
          ? parsed.showTransit
          : DEFAULT_MAP_PREFS.showTransit,
      transitRadius: validRadius,
      showMrt:
        typeof parsed.showMrt === 'boolean'
          ? parsed.showMrt
          : DEFAULT_MAP_PREFS.showMrt,
      showBus:
        typeof parsed.showBus === 'boolean'
          ? parsed.showBus
          : DEFAULT_MAP_PREFS.showBus,
    };
  } catch {
    return DEFAULT_MAP_PREFS;
  }
}

function approxMetersBetween(a: [number, number], b: [number, number]): number {
  const dx = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  const dy = (b[0] - a[0]) * 110540;
  return Math.hypot(dx, dy);
}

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

function buildGoogleMapsDirectionUrl(
  lat: number,
  lng: number,
  travelMode: TravelModeKey
): string {
  const gMode =
    travelMode === 'WALK'
      ? 'walking'
      : travelMode === 'BICYCLE'
        ? 'bicycling'
        : travelMode === 'TWO_WHEELER'
          ? 'two-wheeler'
          : 'driving';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${lat.toFixed(6)},${lng.toFixed(6)}`
  )}&travelmode=${gMode}`;
}

interface RouteMapProps {
  stops: PostalStop[];
  clusterItems: ClusterItem[];
  orderedClusterIds: string[];
  route: OptimizedRouteData | null;
  focusRequest: { lat: number; lng: number; seq: number } | null;
  fitRequestSeq: number;
  activeRegionFilter?: SgRegionKey | null;
  routeMode?: RouteInteractionMode;
  completedIds?: string[];
  travelMode?: TravelModeKey;
  onToggleClusterItem: (item: ClusterItem) => void;
  onToggleCompleted?: (id: string) => void;
  onBulkAddClusterItems: (items: ClusterItem[]) => void;
  onSetClusterStart: (id: string) => void;
  onNotify?: (msg: string) => void;
}

export function RouteMap({
  stops,
  clusterItems,
  orderedClusterIds,
  route,
  focusRequest,
  fitRequestSeq,
  activeRegionFilter = null,
  routeMode = 'plan',
  completedIds = [],
  travelMode = 'DRIVE',
  onToggleClusterItem,
  onToggleCompleted,
  onBulkAddClusterItems,
  onNotify,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeHaloLayerRef = useRef<L.Polyline | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const routeConnectorsLayerRef = useRef<L.LayerGroup | null>(null);
  const shelteredLayerRef = useRef<L.LayerGroup | null>(null);
  const shelteredReqIdRef = useRef(0);
  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const transitReqIdRef = useRef(0);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const lastFittedKeyRef = useRef<string>('');
  const queryPointsRef = useRef<Array<{ lat: number; lng: number; postalCode: string }>>([]);

  const [initialPrefs] = useState<SavedMapPrefs>(() => loadMapPrefs());
  const [mapStyle, setMapStyle] = useState<MapStyleKey>(initialPrefs.mapStyle);
  const [showSheltered, setShowSheltered] = useState(initialPrefs.showSheltered);
  const [shelteredLoading, setShelteredLoading] = useState(false);
  const [shelteredCount, setShelteredCount] = useState<number>(0);
  const [shelteredNeedsZoom, setShelteredNeedsZoom] = useState(false);
  const [shelteredError, setShelteredError] = useState<string | null>(null);

  const [showTransit, setShowTransit] = useState(initialPrefs.showTransit);
  const [transitRadius, setTransitRadius] = useState<number>(initialPrefs.transitRadius);
  const [showMrt, setShowMrt] = useState(initialPrefs.showMrt);
  const [showBus, setShowBus] = useState(initialPrefs.showBus);
  const [transitLoading, setTransitLoading] = useState(false);
  const [transitError, setTransitError] = useState<string | null>(null);
  const [transitStations, setTransitStations] = useState<TransitItem[]>([]);
  const [transitBusStops, setTransitBusStops] = useState<TransitItem[]>([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [accentKey, setAccentKey] = useState<AccentThemeKey>(() => loadSavedAccentKey());
  const accentPalette = useMemo(() => getAccentPalette(accentKey), [accentKey]);
  const [blockDetailsByPostal, setBlockDetailsByPostal] = useState<
    Record<string, PostalBlockInfo>
  >(() => getCachedPostalBlockDetails());

  const postalLookupTargets = useMemo(() => {
    const byCode = new Map<string, { postalCode: string; lat: number; lng: number }>();
    for (const s of stops) {
      if (/^\d{6}$/.test(s.postalCode) && !byCode.has(s.postalCode)) {
        byCode.set(s.postalCode, { postalCode: s.postalCode, lat: s.lat, lng: s.lng });
      }
    }
    for (const c of clusterItems) {
      if (c.kind === 'postal' && /^\d{6}$/.test(c.label) && !byCode.has(c.label)) {
        byCode.set(c.label, { postalCode: c.label, lat: c.lat, lng: c.lng });
      }
    }
    return Array.from(byCode.values());
  }, [stops, clusterItems]);

  const postalCodesKey = postalLookupTargets
    .map((t) => t.postalCode)
    .sort()
    .join(',');

  useEffect(() => {
    if (!postalCodesKey) return;
    const missing = postalLookupTargets.filter((t) => !blockDetailsByPostal[t.postalCode]);
    if (missing.length === 0) return;

    let cancelled = false;
    void fetchPostalBlockDetailsDirect(
      missing,
      (partial) => {
        if (cancelled) return;
        setBlockDetailsByPostal((prev) => ({ ...prev, ...partial }));
      },
      () => cancelled
    );
    return () => {
      cancelled = true;
    };
    // Only re-fetch when the visible set of postal codes changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postalCodesKey]);

  const [trackingLocation, setTrackingLocation] = useState(false);
  const [locatingFirstFix, setLocatingFirstFix] = useState(false);
  const geoWatchIdRef = useRef<number | null>(null);
  const orientationCleanupRef = useRef<(() => void) | null>(null);
  const lastRawHeadingRef = useRef<number | null>(null);
  const lastUnwrappedHeadingRef = useRef<number | null>(null);
  const hasCompassHeadingRef = useRef(false);
  const userLocMarkerRef = useRef<L.Marker | null>(null);
  const userLocAccuracyRef = useRef<L.Circle | null>(null);
  const hasCenteredOnUserRef = useRef(false);
  const warnedOutsideSgRef = useRef(false);
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  });

  const applyHeadingToMarker = useCallback((rawHeading: number) => {
    if (!Number.isFinite(rawHeading)) return;
    const normalized = ((rawHeading % 360) + 360) % 360;
    lastRawHeadingRef.current = normalized;

    let nextUnwrapped = normalized;
    if (lastUnwrappedHeadingRef.current !== null) {
      const prevNorm = ((lastUnwrappedHeadingRef.current % 360) + 360) % 360;
      const delta = ((normalized - prevNorm + 540) % 360) - 180;
      nextUnwrapped = lastUnwrappedHeadingRef.current + delta;
    }
    lastUnwrappedHeadingRef.current = nextUnwrapped;

    const markerEl = userLocMarkerRef.current?.getElement();
    const headingEl = markerEl?.querySelector<HTMLElement>('.pr-loc-heading');
    if (headingEl) {
      headingEl.style.opacity = '1';
      headingEl.style.transform = `translate(-50%, -50%) rotate(${nextUnwrapped.toFixed(1)}deg)`;
    }
  }, []);

  const startOrientationListeners = useCallback(() => {
    if (typeof window === 'undefined' || orientationCleanupRef.current) return;

    const getScreenAngle = (): number => {
      const screenAngle = window.screen?.orientation?.angle;
      if (typeof screenAngle === 'number' && Number.isFinite(screenAngle)) {
        return screenAngle;
      }
      const legacy = (window as Window & { orientation?: number }).orientation;
      return typeof legacy === 'number' && Number.isFinite(legacy) ? legacy : 0;
    };

    const handleOrientation = (event: DeviceOrientationEvent, fromAbsoluteEvent: boolean) => {
      const iosHeading = (
        event as DeviceOrientationEvent & { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (typeof iosHeading === 'number' && Number.isFinite(iosHeading)) {
        hasCompassHeadingRef.current = true;
        applyHeadingToMarker(iosHeading);
        return;
      }

      if (typeof event.alpha !== 'number' || !Number.isFinite(event.alpha)) {
        return;
      }

      const isAbsolute = fromAbsoluteEvent || event.absolute === true;
      if (isAbsolute) {
        hasCompassHeadingRef.current = true;
        const heading = (360 - event.alpha + getScreenAngle()) % 360;
        applyHeadingToMarker(heading);
      } else if (!hasCompassHeadingRef.current) {
        const heading = (360 - event.alpha + getScreenAngle()) % 360;
        applyHeadingToMarker(heading);
      }
    };

    const onAbsolute = (e: Event) => handleOrientation(e as DeviceOrientationEvent, true);
    const onRelative = (e: Event) => handleOrientation(e as DeviceOrientationEvent, false);

    const hasAbsoluteEvent = 'ondeviceorientationabsolute' in window;
    if (hasAbsoluteEvent) {
      window.addEventListener('deviceorientationabsolute', onAbsolute, true);
    }
    window.addEventListener('deviceorientation', onRelative, true);

    orientationCleanupRef.current = () => {
      if (hasAbsoluteEvent) {
        window.removeEventListener('deviceorientationabsolute', onAbsolute, true);
      }
      window.removeEventListener('deviceorientation', onRelative, true);
    };
  }, [applyHeadingToMarker]);

  useEffect(() => {
    applyAccentTheme(accentKey);
    saveAccentKey(accentKey);
  }, [accentKey]);

  useEffect(() => {
    try {
      const prefs: SavedMapPrefs = {
        mapStyle,
        showSheltered,
        showTransit,
        transitRadius,
        showMrt,
        showBus,
      };
      localStorage.setItem(MAP_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [mapStyle, showSheltered, showTransit, transitRadius, showMrt, showBus]);

  const stopLocationTracking = useCallback(() => {
    if (geoWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    if (orientationCleanupRef.current) {
      orientationCleanupRef.current();
      orientationCleanupRef.current = null;
    }
    const map = mapRef.current;
    if (map) {
      if (userLocMarkerRef.current) {
        map.removeLayer(userLocMarkerRef.current);
        userLocMarkerRef.current = null;
      }
      if (userLocAccuracyRef.current) {
        map.removeLayer(userLocAccuracyRef.current);
        userLocAccuracyRef.current = null;
      }
    }
    hasCenteredOnUserRef.current = false;
    warnedOutsideSgRef.current = false;
    hasCompassHeadingRef.current = false;
    lastRawHeadingRef.current = null;
    lastUnwrappedHeadingRef.current = null;
    setTrackingLocation(false);
    setLocatingFirstFix(false);
  }, []);

  const toggleLocationTracking = useCallback(() => {
    if (trackingLocation) {
      stopLocationTracking();
      onNotifyRef.current?.('Live location off');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      onNotifyRef.current?.('Location is not supported on this device');
      return;
    }

    // Request iOS 13+ compass permission synchronously inside the tap gesture
    type DeviceOrientationWithPermission = typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    const doe =
      typeof DeviceOrientationEvent !== 'undefined'
        ? (DeviceOrientationEvent as DeviceOrientationWithPermission)
        : null;
    if (doe && typeof doe.requestPermission === 'function') {
      void doe
        .requestPermission()
        .then((state) => {
          if (state === 'granted') {
            startOrientationListeners();
          }
        })
        .catch(() => {
          // GPS movement heading fallback still works if compass permission is declined
        });
    } else {
      startOrientationListeners();
    }

    setTrackingLocation(true);
    setLocatingFirstFix(true);
    hasCenteredOnUserRef.current = false;
    warnedOutsideSgRef.current = false;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const map = mapRef.current;
        if (!map) return;
        const { latitude, longitude, accuracy, heading, speed } = pos.coords;
        const latlng: [number, number] = [latitude, longitude];
        const safeAccuracy = Number.isFinite(accuracy) ? Math.min(Math.max(accuracy, 8), 500) : 25;

        if (!userLocAccuracyRef.current) {
          userLocAccuracyRef.current = L.circle(latlng, {
            radius: safeAccuracy,
            color: '#2563eb',
            weight: 1,
            opacity: 0.35,
            fillColor: '#3b82f6',
            fillOpacity: 0.12,
            interactive: false,
          }).addTo(map);
        } else {
          userLocAccuracyRef.current.setLatLng(latlng);
          userLocAccuracyRef.current.setRadius(safeAccuracy);
        }

        if (!userLocMarkerRef.current) {
          const icon = L.divIcon({
            className: 'pr-div-icon',
            html: `<div class="pr-loc-dot">
              <span class="pr-loc-heading">
                <svg width="72" height="72" viewBox="0 0 72 72" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                  <defs>
                    <radialGradient id="pr-loc-heading-grad" cx="36" cy="36" r="34" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stop-color="#2563eb" stop-opacity="0.5"/>
                      <stop offset="55%" stop-color="#3b82f6" stop-opacity="0.22"/>
                      <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
                    </radialGradient>
                  </defs>
                  <path d="M36 36 L14 8 A35 35 0 0 1 58 8 Z" fill="url(#pr-loc-heading-grad)"/>
                  <path d="M36 16 L41 25 L36 22.5 L31 25 Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
                </svg>
              </span>
              <span class="pr-loc-pulse"></span>
              <span class="pr-loc-core"></span>
            </div>`,
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          });
          userLocMarkerRef.current = L.marker(latlng, {
            icon,
            zIndexOffset: 1000,
            interactive: false,
          }).addTo(map);
          if (lastRawHeadingRef.current !== null) {
            applyHeadingToMarker(lastRawHeadingRef.current);
          }
        } else {
          userLocMarkerRef.current.setLatLng(latlng);
        }

        // Fall back to GPS travel heading when moving if no compass event has fired
        if (
          !hasCompassHeadingRef.current &&
          typeof heading === 'number' &&
          Number.isFinite(heading) &&
          heading >= 0 &&
          typeof speed === 'number' &&
          speed > 0.8
        ) {
          applyHeadingToMarker(heading);
        }

        setLocatingFirstFix(false);
        const inSg =
          latitude >= SINGAPORE_BOUNDS[0][0] &&
          latitude <= SINGAPORE_BOUNDS[1][0] &&
          longitude >= SINGAPORE_BOUNDS[0][1] &&
          longitude <= SINGAPORE_BOUNDS[1][1];

        if (!hasCenteredOnUserRef.current) {
          hasCenteredOnUserRef.current = true;
          if (inSg) {
            map.setView(latlng, Math.max(map.getZoom(), 15.5), { animate: true });
          } else if (!warnedOutsideSgRef.current) {
            warnedOutsideSgRef.current = true;
            onNotifyRef.current?.('Your location is outside Singapore');
          }
        }
      },
      (err) => {
        stopLocationTracking();
        if (err.code === err.PERMISSION_DENIED) {
          onNotifyRef.current?.('Location permission denied');
        } else if (err.code === err.TIMEOUT) {
          onNotifyRef.current?.('Location request timed out');
        } else {
          onNotifyRef.current?.('Could not get your location');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );

    geoWatchIdRef.current = watchId;
  }, [trackingLocation, stopLocationTracking, startOrientationListeners, applyHeadingToMarker]);

  useEffect(() => {
    return () => {
      stopLocationTracking();
    };
  }, [stopLocationTracking]);
  const [lassoMode, setLassoMode] = useState(false);
  const [lassoPoints, setLassoPoints] = useState<Array<{ x: number; y: number }>>([]);
  const isDrawingLassoRef = useRef(false);
  const lassoPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  const onToggleClusterRef = useRef(onToggleClusterItem);
  const onToggleCompletedRef = useRef(onToggleCompleted);
  const onBulkAddClusterRef = useRef(onBulkAddClusterItems);
  useEffect(() => {
    onToggleClusterRef.current = onToggleClusterItem;
    onToggleCompletedRef.current = onToggleCompleted;
    onBulkAddClusterRef.current = onBulkAddClusterItems;
  });

  const completedIdSet = useMemo(() => new Set(completedIds), [completedIds]);

  const bindDeliverPopup = useCallback(
    (
      marker: L.Marker,
      opts: {
        item: ClusterItem;
        orderIdx: number;
        address: string;
        isDone: boolean;
      }
    ) => {
      const { item, orderIdx, address, isDone } = opts;
      const gmapsUrl = buildGoogleMapsDirectionUrl(item.lat, item.lng, travelMode);
      const isPostalSix = /^\d{6}$/.test(item.label);
      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '210px';
      popupEl.style.maxWidth = '265px';

      const badgeStyle = isDone
        ? 'background:#10b981;color:#ffffff;'
        : `background:${accentPalette.dark};color:#ffffff;`;
      const badgeInner = isDone
        ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : `${orderIdx + 1}`;
      const statusChip = isDone
        ? `<span style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:6px;background:#d1fae5;color:#047857;font-size:10px;font-weight:700;flex-shrink:0;">Done</span>`
        : '';

      const addressLine =
        address && address.trim() !== item.label.trim()
          ? `<div style="margin-top:6px;font-size:12px;color:#475569;line-height:1.4;">${escapeHtml(address)}</div>`
          : '';

      popupEl.innerHTML = `
        <div style="display:flex;align-items:flex-start;gap:8px;padding-right:18px;">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;flex-shrink:0;${badgeStyle}">${badgeInner}</span>
          <div style="min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-size:14px;font-weight:700;color:${isDone ? '#64748b' : '#0f172a'};line-height:1.25;${isPostalSix ? "font-family:'JetBrains Mono',monospace;" : ''}${isDone ? 'text-decoration:line-through;' : ''}">${escapeHtml(item.label)}</span>
              ${statusChip}
            </div>
            ${addressLine}
          </div>
        </div>
        <div style="margin-top:10px;display:flex;align-items:center;gap:6px;">
          <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" style="flex:1;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:34px;padding:0 10px;border-radius:9px;background:#0284c7;color:#ffffff;font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap;">Directions ↗</a>
          <button type="button" data-deliver-toggle="1" style="flex:1;height:34px;padding:0 10px;border-radius:9px;border:none;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;${
            isDone
              ? 'background:#f1f5f9;color:#334155;'
              : `background:${accentPalette.dark};color:#ffffff;`
          }">${isDone ? 'Undo' : 'Mark done'}</button>
        </div>
      `;

      const toggleBtn = popupEl.querySelector<HTMLButtonElement>('[data-deliver-toggle="1"]');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          marker.closePopup();
          onToggleCompletedRef.current?.(item.id);
        });
      }

      marker.bindPopup(popupEl, {
        closeButton: true,
        autoPanPadding: [24, 96],
      });
    },
    [accentPalette.dark, travelMode]
  );

  // Pause map panning/zooming while drawing a lasso polygon
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lassoMode) {
      map.dragging.disable();
      map.touchZoom.disable();
      map.doubleClickZoom.disable();
      map.scrollWheelZoom.disable();
      map.boxZoom.disable();
    } else {
      map.dragging.enable();
      map.touchZoom.enable();
      map.doubleClickZoom.enable();
      map.scrollWheelZoom.enable();
      map.boxZoom.enable();
      isDrawingLassoRef.current = false;
      lassoPointsRef.current = [];
      setLassoPoints([]);
    }
  }, [lassoMode]);

  useEffect(() => {
    if (!lassoMode) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLassoMode(false);
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [lassoMode]);

  // Turn off lasso mode if there are no stops left
  useEffect(() => {
    if (stops.length === 0 && lassoMode) {
      setLassoMode(false);
    }
  }, [stops.length, lassoMode]);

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
      preferCanvas: true,
      zoomSnap: 0,
      zoomDelta: 1,
      bounceAtZoomLimits: false,
      zoomAnimation: true,
      markerZoomAnimation: true,
      fadeAnimation: true,
      inertia: true,
      inertiaDeceleration: 2400,
      inertiaMaxSpeed: 1800,
      easeLinearity: 0.2,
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
      routeConnectorsLayerRef.current = null;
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
      maxNativeZoom: styleSpec.maxZoom,
      detectRetina: false,
      updateWhenZooming: false,
      updateWhenIdle: true,
      keepBuffer: 4,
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
      const data = await fetchShelteredWalkwaysDirect({
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
      });
      if (reqId !== shelteredReqIdRef.current) return;
      if (data.error) {
        setShelteredError(data.error);
        return;
      }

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
        const data = await fetchNearbyTransitDirect({
          points: queryPointsRef.current,
          radiusMeters: transitRadius,
        });
        if (reqId !== transitReqIdRef.current) return;
        if (data.error) {
          setTransitError(data.error);
          setTransitStations([]);
          setTransitBusStops([]);
          return;
        }
        setTransitStations(data.stations ?? []);
        setTransitBusStops(data.busStops ?? []);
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
    if (routeConnectorsLayerRef.current) {
      routeConnectorsLayerRef.current.clearLayers();
      map.removeLayer(routeConnectorsLayerRef.current);
      routeConnectorsLayerRef.current = null;
    }

    if (!route || route.pathCoords.length < 2) return;

    const isDashed = route.source === 'straight_fallback';
    const isNight = mapStyle === 'onemap_night';
    const coreColor = isNight ? accentPalette.night : accentPalette.dark;
    const haloColor = isNight ? '#0f172a' : '#ffffff';

    if (!isDashed) {
      routeHaloLayerRef.current = L.polyline(route.pathCoords, {
        color: haloColor,
        weight: 9,
        opacity: 0.78,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(map);
    }

    routeLayerRef.current = L.polyline(route.pathCoords, {
      color: coreColor,
      weight: isDashed ? 3 : 4.5,
      opacity: isDashed ? 0.8 : 0.96,
      dashArray: isDashed ? '8 8' : undefined,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(map);

    // Connect each pin to its snapped road/footpath point when OSRM snaps off the building center
    if (!isDashed && Array.isArray(route.snappedPoints) && route.snappedPoints.length > 0) {
      const connectors = L.layerGroup().addTo(map);
      routeConnectorsLayerRef.current = connectors;
      route.orderedStopIds.forEach((id, idx) => {
        const item = clusterById[id];
        const snapped = route.snappedPoints?.[idx];
        if (!item || !snapped) return;
        const pinPt: [number, number] = [item.lat, item.lng];
        if (approxMetersBetween(pinPt, snapped) < 5) return;

        L.polyline([pinPt, snapped], {
          color: haloColor,
          weight: 5,
          opacity: 0.72,
          dashArray: '3 6',
          lineCap: 'round',
          interactive: false,
        }).addTo(connectors);

        L.polyline([pinPt, snapped], {
          color: coreColor,
          weight: 2.25,
          opacity: 0.92,
          dashArray: '3 6',
          lineCap: 'round',
          interactive: false,
        }).addTo(connectors);

        L.circleMarker(snapped, {
          radius: 3.5,
          color: haloColor,
          weight: 1.5,
          fillColor: coreColor,
          fillOpacity: 1,
          interactive: false,
        }).addTo(connectors);
      });
    }
  }, [route, mapStyle, clusterById, accentPalette]);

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

    const renderPostalMarker = (
      clusterItem: ClusterItem,
      formattedAddress: string,
      rawQuery?: string
    ) => {
      renderedIds.add(clusterItem.id);
      const orderIdx = clusterOrderIndexById[clusterItem.id];
      const isSelected = orderIdx !== undefined;
      const isDeliverSelected = isSelected && routeMode === 'deliver';
      const isDone = isDeliverSelected && completedIdSet.has(clusterItem.id);
      const region = getRegionForStop(clusterItem.label, formattedAddress);

      if (!isSelected && activeRegionFilter && region.key !== activeRegionFilter) {
        return;
      }

      const blockInfo = /^\d{6}$/.test(clusterItem.label)
        ? blockDetailsByPostal[clusterItem.label]
        : undefined;
      const extractedLabel = extractPinUnitLabel({
        label: clusterItem.label,
        query: rawQuery,
        address: formattedAddress,
      });
      const unitLabel =
        extractedLabel && extractedLabel.startsWith('#')
          ? extractedLabel
          : extractedLabel || blockInfo?.blockNumber || null;

      const resolvedAddress = (() => {
        if (!blockInfo) return formattedAddress;
        const hasStreet =
          !blockInfo.street ||
          formattedAddress.toLowerCase().includes(blockInfo.street.toLowerCase());
        const hasBlock =
          !blockInfo.blockNumber ||
          new RegExp(`\\b${blockInfo.blockNumber}\\b`, 'i').test(formattedAddress);
        if (hasStreet && hasBlock) return formattedAddress;
        const parts: string[] = [];
        if (blockInfo.blockNumber && blockInfo.street) {
          parts.push(`${blockInfo.blockNumber} ${blockInfo.street}`);
        } else if (blockInfo.street) {
          parts.push(blockInfo.street);
        } else if (blockInfo.blockNumber) {
          parts.push(`Blk ${blockInfo.blockNumber}`);
        }
        if (
          blockInfo.buildingName &&
          (!blockInfo.blockNumber || !blockInfo.buildingName.includes(blockInfo.blockNumber))
        ) {
          parts.push(blockInfo.buildingName);
        }
        return parts.length > 0
          ? `${parts.join(', ')}, Singapore ${clusterItem.label}`
          : formattedAddress;
      })();
      const unitBorderColor = isSelected
        ? isDone
          ? '#cbd5e1'
          : accentPalette.dark
        : region.color;
      const unitBadgeHtml = unitLabel
        ? `<span class="pr-pin-unit${isSelected ? ' pr-pin-unit-selected' : ''}${isDone ? ' pr-pin-unit-done' : ''}" style="border-color:${unitBorderColor};">${escapeHtml(unitLabel)}</span>`
        : '';

      let icon: L.DivIcon;
      if (isSelected) {
        const pinFill = isDone ? '#64748b' : accentPalette.dark;
        const pinHighlight = isDone ? '#94a3b8' : accentPalette.light;
        const shadowFill = isDone ? 'rgba(15,23,42,0.18)' : accentPalette.shadowRgba;
        const fontSize = orderIdx + 1 >= 100 ? '10' : orderIdx + 1 >= 10 ? '11.5' : '13';
        const innerMark = isDone
          ? `<path d="M12.2 17.5L16.1 21.4L23.8 13.4" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
          : `<text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="'JetBrains Mono', monospace" font-size="${fontSize}" font-weight="700">${orderIdx + 1}</text>`;
        icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div class="pr-pin-wrap pr-pin-selected" style="width:36px;height:46px;${isDone ? 'opacity:0.84;' : ''}">
            ${unitBadgeHtml}
            <svg width="36" height="46" viewBox="0 0 36 46" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <ellipse cx="18" cy="43" rx="9" ry="3" fill="${shadowFill}"/>
              <ellipse cx="18" cy="43" rx="4.5" ry="1.6" fill="rgba(15,23,42,0.28)"/>
              <path d="M18 2C9.716 2 3 8.716 3 17C3 27.6 15.1 39.2 17.15 41.05C17.63 41.48 18.37 41.48 18.85 41.05C20.9 39.2 33 27.6 33 17C33 8.716 26.284 2 18 2Z" fill="${pinFill}" stroke="#ffffff" stroke-width="2.5"/>
              <path d="M18 5.2C11.483 5.2 6.2 10.483 6.2 17C6.2 19.6 7.05 22.35 8.5 25C8.5 14 14 8.5 24.5 9.2C22.6 6.75 20.45 5.2 18 5.2Z" fill="${pinHighlight}" fill-opacity="0.45"/>
              ${innerMark}
            </svg>
          </div>`,
          iconSize: [36, 46],
          iconAnchor: [18, 43],
          popupAnchor: [0, unitLabel ? -56 : -40],
        });
      } else {
        icon = L.divIcon({
          className: 'pr-div-icon',
          html: `<div class="pr-pin-wrap" style="width:30px;height:40px;">
            ${unitBadgeHtml}
            <svg width="30" height="40" viewBox="0 0 30 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <ellipse cx="15" cy="37.2" rx="5" ry="1.8" fill="rgba(15,23,42,0.34)"/>
              <path d="M15 2C8.096 2 2.5 7.596 2.5 14.5C2.5 23.3 12.6 33.4 14.2 34.95C14.65 35.38 15.35 35.38 15.8 34.95C17.4 33.4 27.5 23.3 27.5 14.5C27.5 7.596 21.904 2 15 2Z" fill="${region.color}" stroke="#ffffff" stroke-width="2.5"/>
              <path d="M15 4.8C9.643 4.8 5.3 9.143 5.3 14.5C5.3 16.5 5.95 18.6 7.05 20.6C7.15 11.7 11.75 7.4 20.2 7.8C18.75 5.95 16.95 4.8 15 4.8Z" fill="${region.highlight}" fill-opacity="0.52"/>
              <circle cx="15" cy="14.2" r="5" fill="#ffffff"/>
            </svg>
          </div>`,
          iconSize: [30, 40],
          iconAnchor: [15, 37],
          popupAnchor: [0, unitLabel ? -50 : -34],
        });
      }

      const marker = L.marker([clusterItem.lat, clusterItem.lng], {
        icon,
        zIndexOffset: isSelected ? (isDone ? 500 : 900) : 400,
        title: isDeliverSelected
          ? `${clusterItem.label}${unitLabel ? ` (${unitLabel})` : ''} — tap for details & mark ${isDone ? 'undone' : 'done'}`
          : `${clusterItem.label}${unitLabel ? ` (${unitLabel})` : ''} (${region.label}) — ${resolvedAddress} (tap to ${isSelected ? 'remove' : 'add'})`,
      }).addTo(layer);

      if (isDeliverSelected) {
        const displayAddr =
          unitLabel &&
          unitLabel.startsWith('#') &&
          !resolvedAddress.toUpperCase().includes(unitLabel)
            ? `${unitLabel} · ${resolvedAddress}`
            : resolvedAddress;
        bindDeliverPopup(marker, {
          item: clusterItem,
          orderIdx,
          address: displayAddr,
          isDone,
        });
      } else {
        marker.on('click', () => {
          onToggleClusterRef.current(clusterItem);
        });
      }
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
      renderPostalMarker(item, stop.formattedAddress, stop.query);
    }

    // Ensure saved cluster postal items that aren't currently in `stops` still show
    for (const c of clusterItems) {
      if (c.kind === 'postal' && !renderedIds.has(c.id)) {
        renderPostalMarker(c, c.subtitle || c.label, c.label);
      }
    }
  }, [
    stops,
    clusterItems,
    clusterOrderIndexById,
    activeRegionFilter,
    accentPalette,
    routeMode,
    completedIdSet,
    blockDetailsByPostal,
    bindDeliverPopup,
  ]);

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
      wheelchair?: boolean;
      nearestStopCode?: string;
      nearestDistanceMeters?: number;
    }) => {
      renderedBusIds.add(bus.clusterId);
      const orderIdx = clusterOrderIndexById[bus.clusterId];
      const isSelected = orderIdx !== undefined;
      const isDeliverSelected = isSelected && routeMode === 'deliver';
      const isDone = isDeliverSelected && completedIdSet.has(bus.clusterId);

      const bg = isSelected
        ? isDone
          ? '#64748b'
          : accentPalette.dark
        : isNight
          ? '#38bdf8'
          : '#0284c7';
      const fg = isSelected ? '#ffffff' : isNight ? '#0c4a6e' : '#ffffff';
      const ring = isSelected
        ? `box-shadow:0 0 0 2px ${isDone ? '#64748b' : accentPalette.dark}, 0 2px 6px rgba(15,23,42,0.3);`
        : 'box-shadow:0 1px 4px rgba(15,23,42,0.28);';
      const innerBusContent = isDone
        ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : isSelected
          ? `${orderIdx + 1}`
          : 'B';

      const icon = L.divIcon({
        className: 'pr-div-icon',
        html: `<div style="position:relative;width:${isSelected ? 24 : 19}px;height:${isSelected ? 24 : 19}px;border-radius:5px;background:${bg};color:${fg};border:1.5px solid #ffffff;display:flex;align-items:center;justify-content:center;font-family:'${isSelected ? 'JetBrains Mono' : 'Plus Jakarta Sans'}',sans-serif;font-size:${isSelected ? 11 : 10}px;font-weight:700;cursor:pointer;${isDone ? 'opacity:0.86;' : ''}${ring}">${innerBusContent}</div>`,
        iconSize: isSelected ? [24, 24] : [19, 19],
        iconAnchor: isSelected ? [12, 12] : [9.5, 9.5],
        popupAnchor: [0, -12],
      });

      const clusterItem: ClusterItem = {
        id: bus.clusterId,
        kind: 'bus',
        label: bus.name,
        subtitle: [bus.ref, bus.road].filter(Boolean).join(' · ') || 'Bus Stop',
        lat: bus.lat,
        lng: bus.lng,
        ref: bus.ref,
      };

      const marker = L.marker([bus.lat, bus.lng], {
        icon,
        zIndexOffset: isSelected ? (isDone ? 510 : 880) : 60,
        title: `${bus.ref ? `Bus Stop ${bus.ref}: ${bus.name}` : bus.name} (tap for details)`,
      }).addTo(layer);

      const gmapsUrl = buildGoogleMapsDirectionUrl(
        bus.lat,
        bus.lng,
        isDeliverSelected ? travelMode : 'WALK'
      );

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '210px';
      popupEl.style.maxWidth = '260px';

      const codeBadge = bus.ref
        ? `<span style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:6px;background:#e0f2fe;color:#0369a1;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;letter-spacing:0.02em;flex-shrink:0;">${escapeHtml(bus.ref)}</span>`
        : '';
      const stopBadge = isDeliverSelected
        ? `<span style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:6px;background:${isDone ? '#d1fae5' : '#f1f5f9'};color:${isDone ? '#047857' : '#334155'};font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;flex-shrink:0;">${isDone ? `#${orderIdx + 1} Done` : `Stop #${orderIdx + 1}`}</span>`
        : '';

      const metaParts: string[] = [];
      if (bus.sheltered) metaParts.push('Sheltered');
      if (bus.wheelchair) metaParts.push('Wheelchair OK');
      if (typeof bus.nearestDistanceMeters === 'number' && bus.nearestStopCode) {
        metaParts.push(`${bus.nearestDistanceMeters}m from ${escapeHtml(bus.nearestStopCode)}`);
      }
      const metaHtml =
        metaParts.length > 0
          ? `<div style="margin-top:6px;font-size:11px;color:#64748b;line-height:1.35;">${metaParts.join(' · ')}</div>`
          : '';

      const servicesHtml =
        bus.services && bus.services.length > 0
          ? `<div style="margin-top:8px;">
              <div style="font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px;">Buses</div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;">${bus.services
                .map(
                  (svc) =>
                    `<span style="display:inline-flex;align-items:center;padding:2px 6px;border-radius:6px;background:#f1f5f9;color:#0f172a;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:600;">${escapeHtml(svc)}</span>`
                )
                .join('')}</div>
            </div>`
          : `<div style="margin-top:8px;font-size:11px;color:#94a3b8;">Bus numbers not listed in map data.</div>`;

      const actionButtonHtml = isDeliverSelected
        ? `<button type="button" data-bus-deliver-toggle="1" style="flex:1;height:32px;padding:0 10px;border-radius:9px;border:none;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;${
            isDone
              ? 'background:#f1f5f9;color:#334155;'
              : `background:${accentPalette.dark};color:#ffffff;`
          }">${isDone ? 'Undo' : 'Mark done'}</button>`
        : `<button type="button" data-bus-toggle="1" style="flex:1;height:32px;padding:0 10px;border-radius:9px;border:none;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;${
            isSelected
              ? 'background:#fee2e2;color:#b91c1c;'
              : `background:${accentPalette.dark};color:#ffffff;`
          }">${isSelected ? `Remove (#${orderIdx + 1})` : '+ Add stop'}</button>`;

      popupEl.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding-right:18px;">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${codeBadge}
              ${stopBadge}
              <span style="font-size:13px;font-weight:700;color:${isDone ? '#64748b' : '#0f172a'};line-height:1.25;${isDone ? 'text-decoration:line-through;' : ''}">${escapeHtml(bus.name)}</span>
            </div>
            ${
              bus.road
                ? `<div style="margin-top:2px;font-size:11px;color:#475569;line-height:1.3;">${escapeHtml(bus.road)}</div>`
                : ''
            }
          </div>
        </div>
        ${metaHtml}
        ${servicesHtml}
        <div style="margin-top:10px;display:flex;align-items:center;gap:6px;">
          <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" style="flex:1;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:32px;padding:0 10px;border-radius:9px;background:#0284c7;color:#ffffff;font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap;">Directions ↗</a>
          ${actionButtonHtml}
        </div>
      `;

      const deliverBtn = popupEl.querySelector<HTMLButtonElement>('[data-bus-deliver-toggle="1"]');
      if (deliverBtn) {
        deliverBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          marker.closePopup();
          onToggleCompletedRef.current?.(clusterItem.id);
        });
      }

      const toggleBtn = popupEl.querySelector<HTMLButtonElement>('[data-bus-toggle="1"]');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          marker.closePopup();
          onToggleClusterRef.current(clusterItem);
        });
      }

      marker.bindPopup(popupEl, {
        closeButton: true,
        autoPanPadding: [24, 96],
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
      const isDeliverSelected = isSelected && routeMode === 'deliver';
      const isDone = isDeliverSelected && completedIdSet.has(st.clusterId);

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
        ? `<span style="margin-left:4px;display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:9999px;background:${isDone ? '#64748b' : accentPalette.dark};color:#ffffff;font-size:9px;font-weight:700;">${isDone ? '✓' : orderIdx + 1}</span>`
        : '';

      const icon = L.divIcon({
        className: 'pr-div-icon',
        html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:9999px;background:${primaryColour};color:${primaryFg};border:2px solid ${isSelected ? (isDone ? '#64748b' : accentPalette.dark) : '#ffffff'};font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.34);transform:translate(-50%,-50%);cursor:pointer;${isDone ? 'opacity:0.8;' : ''}">${escapeHtml(primaryCode)}${badgeHtml}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        popupAnchor: [0, -14],
      });

      const kindLabel = st.kind === 'lrt' ? 'LRT Station' : 'MRT Station';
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

      const marker = L.marker([st.lat, st.lng], {
        icon,
        zIndexOffset: isSelected ? (isDone ? 520 : 890) : 120,
        title: isDeliverSelected
          ? `${st.name} — tap for details & mark ${isDone ? 'undone' : 'done'}`
          : `${st.name} (${kindLabel}) — tap to ${isSelected ? 'remove' : 'add'}`,
      }).addTo(layer);

      if (isDeliverSelected) {
        bindDeliverPopup(marker, {
          item: clusterItem,
          orderIdx,
          address: clusterItem.subtitle || kindLabel,
          isDone,
        });
      } else {
        marker.on('click', () => {
          onToggleClusterRef.current(clusterItem);
        });
      }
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
          wheelchair: bus.wheelchair,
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
    mapStyle,
    clusterById,
    accentPalette,
    routeMode,
    completedIdSet,
    travelMode,
    bindDeliverPopup,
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

  const fitAllPointsRef = useRef(fitAllPoints);
  useEffect(() => {
    fitAllPointsRef.current = fitAllPoints;
  });

  const stopsBoundsKey = stops.map((s) => s.id).sort().join(',');
  useEffect(() => {
    if (!stopsBoundsKey) {
      lastFittedKeyRef.current = '';
      return;
    }
    if (lastFittedKeyRef.current === stopsBoundsKey) return;
    lastFittedKeyRef.current = stopsBoundsKey;
    fitAllPointsRef.current();
  }, [stopsBoundsKey]);

  useEffect(() => {
    if (fitRequestSeq > 0) {
      fitAllPointsRef.current();
    }
  }, [fitRequestSeq]);

  const hasAnyPoints = stops.length > 0 || clusterItems.length > 0;

  const handleLassoPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!lassoMode) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    isDrawingLassoRef.current = true;
    lassoPointsRef.current = [pt];
    setLassoPoints([pt]);
  };

  const handleLassoPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawingLassoRef.current) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const prev = lassoPointsRef.current[lassoPointsRef.current.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 4) {
      const next = [...lassoPointsRef.current, pt];
      lassoPointsRef.current = next;
      setLassoPoints(next);
    }
  };

  const handleLassoPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawingLassoRef.current) return;
    e.preventDefault();
    isDrawingLassoRef.current = false;
    const polygon = lassoPointsRef.current;
    lassoPointsRef.current = [];
    setLassoPoints([]);

    const map = mapRef.current;
    if (!map || polygon.length < 3) {
      return;
    }

    const matched: ClusterItem[] = [];
    for (const stop of stops) {
      const region = getRegionForStop(stop.postalCode, stop.formattedAddress);
      if (activeRegionFilter && region.key !== activeRegionFilter) continue;
      const pt = map.latLngToContainerPoint([stop.lat, stop.lng]);
      if (pointInPolygon({ x: pt.x, y: pt.y }, polygon)) {
        const isPostalSix = /^\d{6}$/.test(stop.postalCode);
        matched.push({
          id: `postal:${stop.id}`,
          kind: 'postal',
          label: isPostalSix ? stop.postalCode : stop.query || stop.formattedAddress,
          subtitle: stop.formattedAddress,
          lat: stop.lat,
          lng: stop.lng,
        });
      }
    }

    if (matched.length > 0) {
      onBulkAddClusterRef.current(matched);
      setLassoMode(false);
    } else {
      setLassoMode(false);
      onBulkAddClusterRef.current([]);
    }
  };

  const lassoPathD =
    lassoPoints.length > 1
      ? `M ${lassoPoints.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} Z`
      : '';

  return (
    <div className="relative w-full h-full bg-slate-100">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Freehand Lasso Selection Overlay */}
      {lassoMode && (
        <>
          <svg
            className="absolute inset-0 w-full h-full z-[480] cursor-crosshair touch-none select-none"
            onPointerDown={handleLassoPointerDown}
            onPointerMove={handleLassoPointerMove}
            onPointerUp={handleLassoPointerUp}
            onPointerCancel={handleLassoPointerUp}
            aria-label="Draw around pins to select them"
          >
            {lassoPathD && (
              <>
                <path
                  d={lassoPathD}
                  fill={accentPalette.fillRgba}
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth={5.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <path
                  d={lassoPathD}
                  fill="none"
                  stroke={accentPalette.dark}
                  strokeWidth={3}
                  strokeDasharray="7 5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            )}
          </svg>
          <div className="pointer-events-none pr-pop-in absolute bottom-4 left-1/2 -translate-x-1/2 z-[490] px-4 py-2 rounded-2xl bg-slate-900/90 backdrop-blur-md text-white text-xs sm:text-sm font-medium shadow-lg whitespace-nowrap">
            Draw a loop around pins to add them
          </div>
        </>
      )}

      {/* Unified Bottom-Right Frosted Glass Stack above Zoom (+ / -): Lasso (with NEW badge) + Layers + Fit */}
      <div
        ref={layersMenuRef}
        className={`absolute bottom-[112px] right-[14px] flex flex-col-reverse items-end gap-2.5 ${
          layersOpen ? 'z-[560]' : 'z-[500]'
        }`}
      >
        <div className="flex flex-col items-center w-[36px] bg-white/92 backdrop-blur-xl rounded-[14px] border border-slate-900/10 shadow-[0_10px_28px_-8px_rgba(15,23,42,0.2)] overflow-hidden">
          <button
            type="button"
            onClick={() => {
              setLassoMode(false);
              setLayersOpen((prev) => !prev);
            }}
            aria-expanded={layersOpen}
            title="Map layers"
            aria-label="Map layers"
            className={`relative inline-flex items-center justify-center w-[34px] h-[34px] transition-all cursor-pointer ${
              layersOpen || showTransit || showSheltered
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.06]'
            }`}
          >
            {transitLoading || shelteredLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Layers className="w-4 h-4" />
            )}
            {(showTransit || showSheltered) && (
              <span
                className="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent ring-1 ring-white"
                aria-hidden="true"
              />
            )}
          </button>

          <span className="w-full h-px bg-slate-900/8 shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={toggleLocationTracking}
            aria-pressed={trackingLocation}
            title={trackingLocation ? 'Turn off live location' : 'Show my live location'}
            aria-label={trackingLocation ? 'Turn off live location' : 'Show my live location'}
            className={`inline-flex items-center justify-center w-[34px] h-[34px] transition-colors cursor-pointer ${
              trackingLocation
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 hover:text-blue-600 hover:bg-blue-50'
            }`}
          >
            {locatingFirstFix ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LocateFixed className="w-4 h-4" />
            )}
          </button>

          {hasAnyPoints && (
            <>
              <span className="w-full h-px bg-slate-900/8 shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={fitAllPoints}
                className="inline-flex items-center justify-center w-[34px] h-[34px] text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.06] transition-colors cursor-pointer"
                title="Fit all pins"
                aria-label="Fit all pins"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {stops.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setLayersOpen(false);
                setLassoMode((prev) => !prev);
              }}
              aria-pressed={lassoMode}
              title={lassoMode ? 'Cancel lasso select' : 'Draw lasso to select stops'}
              aria-label={lassoMode ? 'Cancel lasso select' : 'Draw lasso to select stops'}
              className={`inline-flex items-center justify-center w-[38px] h-[38px] rounded-[14px] backdrop-blur-xl shadow-[0_10px_28px_-8px_rgba(15,23,42,0.28)] transition-all cursor-pointer ${
                lassoMode
                  ? 'bg-accent text-white ring-2 ring-white'
                  : 'bg-white text-accent-dark ring-2 ring-accent/55 hover:bg-accent-soft'
              }`}
            >
              <Lasso className="w-4.5 h-4.5 stroke-[2.25]" />
            </button>
            <span className="pointer-events-none absolute -top-2 -right-2 px-1.5 py-[1px] rounded-full bg-red-600 text-white text-[9px] font-bold leading-tight tracking-wider uppercase shadow-sm ring-1 ring-white">
              New
            </span>
          </div>
        )}

        {layersOpen && (
          <>
            <div
              className="md:hidden fixed inset-0 z-[550] bg-slate-900/20 backdrop-blur-[1px]"
              onClick={() => setLayersOpen(false)}
              aria-hidden="true"
            />
            <div className="pr-pop-in fixed left-3.5 right-3.5 bottom-3.5 z-[560] max-h-[75dvh] overflow-y-auto md:static md:w-[292px] md:max-w-[calc(100vw-28px)] bg-white/95 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.28)] p-4 text-sm text-slate-700">
              <div className="flex items-center justify-between mb-3.5">
                <span className="text-[15px] font-semibold text-slate-900 tracking-tight">
                  Map Layers
                </span>
              <button
                type="button"
                onClick={() => setLayersOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg cursor-pointer"
                aria-label="Close layers menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">Basemap</p>
              <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-xl">
                {MAP_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setMapStyle(opt.key)}
                    className={`py-1.5 text-xs font-medium rounded-[10px] transition-all cursor-pointer whitespace-nowrap ${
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

            <div className="mt-3.5">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-xs font-medium text-slate-500">Accent Color</p>
                <span className="text-[11px] font-medium text-slate-600">
                  {accentPalette.label}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                {ACCENT_PALETTES.map((palette) => {
                  const active = palette.key === accentKey;
                  return (
                    <button
                      key={palette.key}
                      type="button"
                      onClick={() => setAccentKey(palette.key)}
                      aria-label={`${palette.label} accent color`}
                      aria-pressed={active}
                      title={palette.label}
                      className={`inline-flex items-center justify-center w-9 h-9 rounded-full transition-transform cursor-pointer ${
                        active ? 'scale-105 ring-2 ring-offset-2 ring-slate-900' : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: palette.swatch }}
                    >
                      {active && <Check className="w-4 h-4 text-white stroke-[3]" />}
                    </button>
                  );
                })}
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
                  <span className="text-sm font-medium text-slate-800">
                    MRT & Bus Stops
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      showTransit ? 'bg-accent' : 'bg-slate-200'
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
                          className={`py-1 text-xs font-medium rounded-md transition-all cursor-pointer tabular-nums ${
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
                      <p className="text-xs text-slate-400">
                        Plot locations first to load nearby transit.
                      </p>
                    ) : transitError ? (
                      <p className="text-xs text-red-600">{transitError}</p>
                    ) : (
                      <div className="flex items-center gap-2 text-xs">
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
                  <span className="text-sm font-medium text-slate-800">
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
                  <div className="mt-2 pl-1 text-xs text-slate-500">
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
          </>
        )}
      </div>

      {/* Minimal frosted zoom prompt if sheltered walkways need zoom */}
      {showSheltered && shelteredNeedsZoom && !layersOpen && (
        <div className="pr-pop-in absolute bottom-20 left-3.5 z-[450] bg-white/90 backdrop-blur-xl ring-1 ring-slate-900/8 rounded-2xl shadow-lg px-4 py-2.5 text-sm text-slate-700 flex items-center gap-2.5">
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
