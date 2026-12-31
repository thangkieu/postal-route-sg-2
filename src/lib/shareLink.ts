import {
  ClusterItem,
  ClusterItemKind,
  PredefinedList,
  RouteTripType,
  TravelModeKey,
} from '../types';

type CompactRouteItem = [
  ClusterItemKind,
  string, // label
  string, // subtitle
  number, // lat
  number, // lng
  string?, // ref
  string?, // colour
];

interface ListPayload {
  v: 1;
  n: string;
  e: string[];
}

interface RoutePayload {
  v: 1;
  n: string;
  m: TravelModeKey;
  t: RouteTripType;
  i: CompactRouteItem[];
}

export type DecodedShare =
  | { type: 'list'; name: string; entries: string[] }
  | {
      type: 'route';
      name: string;
      travelMode: TravelModeKey;
      tripType: RouteTripType;
      items: ClusterItem[];
    };

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function getBaseUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function buildSharedListUrl(list: Pick<PredefinedList, 'name' | 'entries'>): string {
  const payload: ListPayload = {
    v: 1,
    n: list.name.trim().slice(0, 80) || 'Shared List',
    e: list.entries.map((s) => s.trim()).filter(Boolean).slice(0, 100),
  };
  return `${getBaseUrl()}#list=${toBase64Url(JSON.stringify(payload))}`;
}

export function buildSharedRouteUrl(params: {
  name: string;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
  items: ClusterItem[];
}): string {
  const payload: RoutePayload = {
    v: 1,
    n: params.name.trim().slice(0, 80) || 'Shared Route',
    m: params.travelMode,
    t: params.tripType,
    i: params.items.slice(0, 100).map((it) => {
      const tuple: CompactRouteItem = [
        it.kind,
        it.label.slice(0, 60),
        (it.subtitle ?? '').slice(0, 120),
        Math.round(it.lat * 100000) / 100000,
        Math.round(it.lng * 100000) / 100000,
      ];
      if (it.ref) tuple.push(it.ref.slice(0, 24));
      else if (it.colour) tuple.push('');
      if (it.colour) tuple.push(it.colour.slice(0, 16));
      return tuple;
    }),
  };
  return `${getBaseUrl()}#route=${toBase64Url(JSON.stringify(payload))}`;
}

const VALID_MODES = new Set<TravelModeKey>(['DRIVE', 'TWO_WHEELER', 'WALK', 'BICYCLE']);
const VALID_TRIPS = new Set<RouteTripType>(['round_trip', 'fixed_end', 'free_end']);
const VALID_KINDS = new Set<ClusterItemKind>(['postal', 'mrt', 'lrt', 'bus']);

export function parseShareHash(hash: string): DecodedShare | null {
  try {
    const clean = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!clean) return null;

    if (clean.startsWith('list=')) {
      const decoded = JSON.parse(fromBase64Url(clean.slice(5))) as Partial<ListPayload>;
      if (!decoded || !Array.isArray(decoded.e)) return null;
      const entries = decoded.e
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 100);
      if (entries.length === 0) return null;
      return {
        type: 'list',
        name: typeof decoded.n === 'string' && decoded.n.trim() ? decoded.n.trim() : 'Shared List',
        entries,
      };
    }

    if (clean.startsWith('route=')) {
      const decoded = JSON.parse(fromBase64Url(clean.slice(6))) as Partial<RoutePayload>;
      if (!decoded || !Array.isArray(decoded.i)) return null;
      const items: ClusterItem[] = [];
      for (const row of decoded.i.slice(0, 100)) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const [kind, label, subtitle, lat, lng, ref, colour] = row;
        if (
          !VALID_KINDS.has(kind) ||
          typeof label !== 'string' ||
          typeof lat !== 'number' ||
          typeof lng !== 'number' ||
          !Number.isFinite(lat) ||
          !Number.isFinite(lng)
        ) {
          continue;
        }
        const safeRef = typeof ref === 'string' && ref ? ref : undefined;
        const safeColour = typeof colour === 'string' && colour ? colour : undefined;
        const id =
          kind === 'postal'
            ? `postal:${label.toLowerCase()}`
            : kind === 'bus'
              ? `bus:${safeRef || `${lat},${lng}`}`
              : `station:${label.toLowerCase()}-${lat.toFixed(4)}`;
        items.push({
          id,
          kind,
          label,
          subtitle: typeof subtitle === 'string' ? subtitle : undefined,
          lat,
          lng,
          ref: safeRef,
          colour: safeColour,
        });
      }
      if (items.length === 0) return null;
      return {
        type: 'route',
        name: typeof decoded.n === 'string' && decoded.n.trim() ? decoded.n.trim() : 'Shared Route',
        travelMode:
          decoded.m && VALID_MODES.has(decoded.m) ? decoded.m : 'DRIVE',
        tripType:
          decoded.t && VALID_TRIPS.has(decoded.t) ? decoded.t : 'free_end',
        items,
      };
    }

    return null;
  } catch {
    return null;
  }
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export async function shareUrlOrCopy(params: {
  title: string;
  text: string;
  url: string;
}): Promise<'shared' | 'copied' | 'failed'> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to copy on unsupported/denied share sheet
    }
  }
  const ok = await copyTextWithFallback(params.url);
  return ok ? 'copied' : 'failed';
}
