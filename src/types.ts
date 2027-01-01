export type TravelModeKey = 'DRIVE' | 'TWO_WHEELER' | 'WALK' | 'BICYCLE';
export type RouteTripType = 'round_trip' | 'fixed_end' | 'free_end';
export type RouteInteractionMode = 'plan' | 'deliver';
export type WorkspaceView = 'planner' | 'stops' | 'saved';
export type MapStyleKey = 'onemap_default' | 'onemap_grey' | 'onemap_night' | 'osm';

export interface TransitItem {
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

export type ClusterItemKind = 'postal' | 'mrt' | 'lrt' | 'bus';

export interface ClusterItem {
  id: string;
  kind: ClusterItemKind;
  label: string;
  subtitle?: string;
  lat: number;
  lng: number;
  ref?: string;
  colour?: string;
}

export interface PostalStop {
  id: string;
  postalCode: string;
  query?: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  geocodeSource?: 'onemap' | 'nominatim';
}

export interface RouteLegSummary {
  fromId: string;
  toId: string;
  distanceMeters: number;
  durationMillis: number;
}

export interface OptimizedRouteData {
  orderedStopIds: string[];
  returnsToStart: boolean;
  totalDistanceMeters: number;
  totalDurationMillis: number;
  baselineDistanceMeters: number | null;
  pathCoords: [number, number][]; // [lat, lng][]
  snappedPoints?: [number, number][]; // [lat, lng][] aligned with orderedStopIds
  legs: RouteLegSummary[];
  source: 'osrm_trip' | 'osrm_route' | 'straight_fallback';
  travelMode: TravelModeKey;
  tripType: RouteTripType;
}

export interface DistanceMatrixData {
  stopIds: string[];
  distances: (number | null)[][]; // meters
  durations: (number | null)[][]; // milliseconds (null when unavailable)
  source: 'road' | 'straight';
  note?: string;
}

export interface SavedCluster {
  id: string;
  name: string;
  items: ClusterItem[];
  savedAt: number;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
  completedIds?: string[];
}

export interface SavedRouteBatch {
  id: string;
  name: string;
  postalCodes: string[];
  savedAt: number;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
}

export interface PredefinedList {
  id: string;
  name: string;
  entries: string[];
  updatedAt: number;
}

export interface UnmatchedPostalCode {
  postalCode: string;
  reason: string;
}

export const TRAVEL_MODE_OPTIONS: ReadonlyArray<{
  key: TravelModeKey;
  label: string;
  avgSpeedKmh: number;
}> = [
  { key: 'DRIVE', label: 'Drive', avgSpeedKmh: 32 },
  { key: 'TWO_WHEELER', label: 'Motorbike', avgSpeedKmh: 36 },
  { key: 'BICYCLE', label: 'Bicycle', avgSpeedKmh: 15 },
  { key: 'WALK', label: 'Walk', avgSpeedKmh: 4.8 },
];

export const MAP_STYLE_OPTIONS: ReadonlyArray<{
  key: MapStyleKey;
  label: string;
  url: string;
  attribution: string;
  maxZoom: number;
}> = [
  {
    key: 'onemap_default',
    label: 'OneMap',
    url: 'https://www.onemap.gov.sg/maps/tiles/Default/{z}/{x}/{y}.png',
    attribution:
      'Map data © <a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener noreferrer">Singapore Land Authority (OneMap)</a>',
    maxZoom: 19,
  },
  {
    key: 'onemap_grey',
    label: 'Grey',
    url: 'https://www.onemap.gov.sg/maps/tiles/Grey/{z}/{x}/{y}.png',
    attribution:
      'Map data © <a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener noreferrer">Singapore Land Authority (OneMap)</a>',
    maxZoom: 19,
  },
  {
    key: 'onemap_night',
    label: 'Night',
    url: 'https://www.onemap.gov.sg/maps/tiles/Night/{z}/{x}/{y}.png',
    attribution:
      'Map data © <a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener noreferrer">Singapore Land Authority (OneMap)</a>',
    maxZoom: 19,
  },
  {
    key: 'osm',
    label: 'OSM',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
];

export const SAMPLE_POSTAL_CODES: readonly string[] = [
  '018956',
  '238801',
  '308433',
  '409051',
  '529509',
  '608531',
];
