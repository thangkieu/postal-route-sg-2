export type SgRegionKey =
  | 'central'
  | 'east'
  | 'northeast'
  | 'west'
  | 'north'
  | 'unknown';

export interface SgRegionMeta {
  key: SgRegionKey;
  label: string;
  color: string;
  highlight: string;
}

export const SG_REGIONS: Record<SgRegionKey, SgRegionMeta> = {
  central: {
    key: 'central',
    label: 'Central',
    color: '#334155',
    highlight: '#4f627a',
  },
  east: {
    key: 'east',
    label: 'East',
    color: '#0369a1',
    highlight: '#0284c7',
  },
  northeast: {
    key: 'northeast',
    label: 'North-East',
    color: '#6d28d9',
    highlight: '#8b5cf6',
  },
  west: {
    key: 'west',
    label: 'West',
    color: '#2f6f4e',
    highlight: '#3f8f66',
  },
  north: {
    key: 'north',
    label: 'North',
    color: '#92400e',
    highlight: '#b45309',
  },
  unknown: {
    key: 'unknown',
    label: 'Other',
    color: '#264653',
    highlight: '#3a6575',
  },
};

export const SG_REGION_ORDER: SgRegionKey[] = [
  'central',
  'east',
  'northeast',
  'west',
  'north',
  'unknown',
];

function extractSectorDigits(postalCode: string, formattedAddress?: string): number | null {
  const direct = postalCode.trim().match(/^(?:0[1-9]|[1-7]\d|8[0-3])\d{4}$/);
  if (direct) {
    return parseInt(direct[0].slice(0, 2), 10);
  }
  if (formattedAddress) {
    const match = formattedAddress.match(/(?<!\d)(?:0[1-9]|[1-7]\d|8[0-3])\d{4}(?!\d)/);
    if (match) {
      return parseInt(match[0].slice(0, 2), 10);
    }
  }
  return null;
}

export function getRegionForStop(
  postalCode: string,
  formattedAddress?: string
): SgRegionMeta {
  const sector = extractSectorDigits(postalCode, formattedAddress);
  if (sector === null) return SG_REGIONS.unknown;

  if ((sector >= 1 && sector <= 41) || sector === 58 || sector === 59) {
    return SG_REGIONS.central;
  }
  if (sector >= 42 && sector <= 52) {
    return SG_REGIONS.east;
  }
  if ((sector >= 53 && sector <= 57) || (sector >= 79 && sector <= 83)) {
    return SG_REGIONS.northeast;
  }
  if (sector >= 60 && sector <= 71) {
    return SG_REGIONS.west;
  }
  if (sector >= 72 && sector <= 78) {
    return SG_REGIONS.north;
  }

  return SG_REGIONS.unknown;
}

export function getRegionCounts(
  stops: Array<{ postalCode: string; formattedAddress?: string }>
): Array<{ meta: SgRegionMeta; count: number }> {
  const counts: Partial<Record<SgRegionKey, number>> = {};
  for (const s of stops) {
    const meta = getRegionForStop(s.postalCode, s.formattedAddress);
    counts[meta.key] = (counts[meta.key] ?? 0) + 1;
  }
  return SG_REGION_ORDER.filter((k) => (counts[k] ?? 0) > 0).map((k) => ({
    meta: SG_REGIONS[k],
    count: counts[k] ?? 0,
  }));
}
