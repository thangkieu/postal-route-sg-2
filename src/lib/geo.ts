import {
  DistanceMatrixData,
  PostalStop,
  RouteLegSummary,
  RouteTripType,
  TRAVEL_MODE_OPTIONS,
  TravelModeKey,
} from '../types';

export interface ParsedPostalInput {
  validCodes: string[];
  invalidTokens: string[];
  duplicateCount: number;
  truncatedCount: number;
}

const MAX_STOPS = 100;

/**
 * Extracts Singapore 6-digit postal codes from free-form text (newlines,
 * commas, spaces, semicolons, or full street addresses containing 6 digits).
 */
export function parseSingaporePostalCodes(raw: string): ParsedPostalInput {
  const validCodes: string[] = [];
  const invalidTokens: string[] = [];
  const seen = new Set<string>();
  let duplicateCount = 0;

  const segments = raw
    .split(/[\n,;\t]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const exactSixMatches = segment.match(/\b\d{6}\b/g);
    if (exactSixMatches && exactSixMatches.length > 0) {
      for (const code of exactSixMatches) {
        if (seen.has(code)) {
          duplicateCount += 1;
        } else {
          seen.add(code);
          validCodes.push(code);
        }
      }
      continue;
    }

    const parts = segment.split(/\s+/).filter(Boolean);
    for (const part of parts) {
      if (/^\d{6}$/.test(part)) {
        if (seen.has(part)) {
          duplicateCount += 1;
        } else {
          seen.add(part);
          validCodes.push(part);
        }
      } else {
        invalidTokens.push(part);
      }
    }
  }

  const truncatedCount = Math.max(0, validCodes.length - MAX_STOPS);
  return {
    validCodes: validCodes.slice(0, MAX_STOPS),
    invalidTokens,
    duplicateCount,
    truncatedCount,
  };
}

/**
 * Great-circle Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

export function buildStraightLineMatrix(
  stops: PostalStop[],
  note?: string
): DistanceMatrixData {
  const n = stops.length;
  const distances: (number | null)[][] = Array.from({ length: n }, () =>
    Array<number | null>(n).fill(0)
  );
  const durations: (number | null)[][] = Array.from({ length: n }, () =>
    Array<number | null>(n).fill(null)
  );

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) {
        distances[i][j] = 0;
        durations[i][j] = 0;
      } else {
        distances[i][j] = haversineDistanceMeters(stops[i], stops[j]);
        durations[i][j] = null;
      }
    }
  }

  return {
    stopIds: stops.map((s) => s.id),
    distances,
    durations,
    source: 'straight',
    note,
  };
}

/**
 * Solves for an efficient delivery sequence using exact Held-Karp (for small
 * stop counts) or Nearest-Neighbor + 2-opt improvement over any N×N cost matrix.
 * Index 0 is always fixed as the starting depot.
 */
export function solveTspOrder(
  costMatrix: number[][],
  tripType: RouteTripType
): number[] {
  const n = costMatrix.length;
  if (n <= 2) {
    return Array.from({ length: n }, (_, i) => i);
  }

  const fixedEnd = tripType === 'fixed_end';
  const roundTrip = tripType === 'round_trip';

  const unvisited = new Set<number>();
  for (let i = 1; i < n; i++) {
    if (fixedEnd && i === n - 1) continue;
    unvisited.add(i);
  }

  const order: number[] = [0];
  let current = 0;
  while (unvisited.size > 0) {
    let bestNext = -1;
    let bestCost = Infinity;
    for (const candidate of unvisited) {
      const c = costMatrix[current][candidate];
      if (c < bestCost) {
        bestCost = c;
        bestNext = candidate;
      }
    }
    if (bestNext === -1) break;
    unvisited.delete(bestNext);
    order.push(bestNext);
    current = bestNext;
  }

  if (fixedEnd) {
    order.push(n - 1);
  }

  const pathCost = (seq: number[]): number => {
    let total = 0;
    for (let i = 0; i < seq.length - 1; i++) {
      total += costMatrix[seq[i]][seq[i + 1]];
    }
    if (roundTrip) {
      total += costMatrix[seq[seq.length - 1]][seq[0]];
    }
    return total;
  };

  if (n <= 12) {
    const intermediateIndices: number[] = [];
    for (let i = 1; i < n; i++) {
      if (fixedEnd && i === n - 1) continue;
      intermediateIndices.push(i);
    }
    const m = intermediateIndices.length;
    if (m >= 2) {
      const size = 1 << m;
      const dp: number[][] = Array.from({ length: size }, () =>
        Array<number>(m).fill(Infinity)
      );
      const parent: number[][] = Array.from({ length: size }, () =>
        Array<number>(m).fill(-1)
      );

      for (let j = 0; j < m; j++) {
        dp[1 << j][j] = costMatrix[0][intermediateIndices[j]];
      }

      for (let mask = 1; mask < size; mask++) {
        for (let last = 0; last < m; last++) {
          if (!(mask & (1 << last))) continue;
          const prevCost = dp[mask][last];
          if (!Number.isFinite(prevCost)) continue;
          for (let next = 0; next < m; next++) {
            if (mask & (1 << next)) continue;
            const nextMask = mask | (1 << next);
            const candidate =
              prevCost +
              costMatrix[intermediateIndices[last]][intermediateIndices[next]];
            if (candidate < dp[nextMask][next]) {
              dp[nextMask][next] = candidate;
              parent[nextMask][next] = last;
            }
          }
        }
      }

      const fullMask = size - 1;
      let bestLast = 0;
      let bestTotal = Infinity;
      for (let last = 0; last < m; last++) {
        let total = dp[fullMask][last];
        if (fixedEnd) {
          total += costMatrix[intermediateIndices[last]][n - 1];
        } else if (roundTrip) {
          total += costMatrix[intermediateIndices[last]][0];
        }
        if (total < bestTotal) {
          bestTotal = total;
          bestLast = last;
        }
      }

      const reversed: number[] = [];
      let mask = fullMask;
      let cur = bestLast;
      while (cur !== -1) {
        reversed.push(intermediateIndices[cur]);
        const prev = parent[mask][cur];
        mask = mask ^ (1 << cur);
        cur = prev;
      }
      reversed.reverse();
      return fixedEnd ? [0, ...reversed, n - 1] : [0, ...reversed];
    }
  }

  const endIdx = fixedEnd ? order.length - 1 : order.length;
  let improved = true;
  let currentCost = pathCost(order);
  let iterations = 0;

  while (improved && iterations < 100) {
    improved = false;
    iterations += 1;
    for (let i = 1; i < endIdx - 1; i++) {
      for (let j = i + 1; j < endIdx; j++) {
        const candidate = [
          ...order.slice(0, i),
          ...order.slice(i, j + 1).reverse(),
          ...order.slice(j + 1),
        ];
        const candidateCost = pathCost(candidate);
        if (candidateCost + 1 < currentCost) {
          order.splice(0, order.length, ...candidate);
          currentCost = candidateCost;
          improved = true;
        }
      }
    }
  }

  return order;
}

export function buildCostMatrixFromStops(
  stops: PostalStop[],
  matrix: DistanceMatrixData | null
): number[][] {
  const n = stops.length;
  const idxById: Record<string, number> = {};
  if (matrix) {
    matrix.stopIds.forEach((id, idx) => {
      idxById[id] = idx;
    });
  }

  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i === j) return 0;
      if (matrix) {
        const mi = idxById[stops[i].id];
        const mj = idxById[stops[j].id];
        if (mi != null && mj != null) {
          const dur = matrix.durations[mi]?.[mj];
          if (dur != null && dur > 0) return dur;
          const dist = matrix.distances[mi]?.[mj];
          if (dist != null && dist > 0) return dist;
        }
      }
      return haversineDistanceMeters(stops[i], stops[j]);
    })
  );
}

export function computeSequenceDistanceMeters(
  stops: PostalStop[],
  returnsToStart: boolean,
  matrix?: DistanceMatrixData | null
): number {
  if (stops.length < 2) return 0;
  const idxById: Record<string, number> = {};
  if (matrix) {
    matrix.stopIds.forEach((id, idx) => {
      idxById[id] = idx;
    });
  }

  let total = 0;
  const segCount = returnsToStart ? stops.length : stops.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = stops[i];
    const b = stops[(i + 1) % stops.length];
    const mi = idxById[a.id];
    const mj = idxById[b.id];
    const matrixDist =
      matrix && mi != null && mj != null ? matrix.distances[mi]?.[mj] : null;
    total += matrixDist != null ? matrixDist : haversineDistanceMeters(a, b);
  }
  return total;
}

export function buildFallbackLegs(
  orderedStops: PostalStop[],
  returnsToStart: boolean,
  travelMode: TravelModeKey
): RouteLegSummary[] {
  const modeSpec =
    TRAVEL_MODE_OPTIONS.find((m) => m.key === travelMode) ?? TRAVEL_MODE_OPTIONS[0];
  const legs: RouteLegSummary[] = [];
  const segCount = returnsToStart ? orderedStops.length : orderedStops.length - 1;

  for (let i = 0; i < segCount; i++) {
    const from = orderedStops[i];
    const to = orderedStops[(i + 1) % orderedStops.length];
    const dist = haversineDistanceMeters(from, to);
    const estDurationMs = Math.round((dist / 1000 / modeSpec.avgSpeedKmh) * 3600 * 1000);
    legs.push({
      fromId: from.id,
      toId: to.id,
      distanceMeters: dist,
      durationMillis: estDurationMs,
    });
  }
  return legs;
}

export function formatDistanceKm(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return '—';
  if (meters === 0) return '0.0 km';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(millis: number | null | undefined): string {
  if (millis == null || !Number.isFinite(millis)) return '—';
  const totalMinutes = Math.round(millis / 60000);
  if (totalMinutes < 1) return '< 1 min';
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hrs} hr ${mins} min` : `${hrs} hr`;
}

export function formatCompactDuration(millis: number | null | undefined): string {
  if (millis == null || !Number.isFinite(millis)) return '—';
  const mins = Math.round(millis / 60000);
  return `${mins}m`;
}

export function findNearestNeighborForStop(
  stopId: string,
  stops: PostalStop[],
  matrix: DistanceMatrixData | null
): { stop: PostalStop; distanceMeters: number; durationMillis: number | null } | null {
  if (stops.length < 2) return null;
  const fromIdx = matrix ? matrix.stopIds.indexOf(stopId) : -1;
  const current = stops.find((s) => s.id === stopId);
  if (!current) return null;

  let best: { stop: PostalStop; distanceMeters: number; durationMillis: number | null } | null =
    null;

  for (const candidate of stops) {
    if (candidate.id === stopId) continue;
    let dist = haversineDistanceMeters(current, candidate);
    let dur: number | null = null;
    if (matrix && fromIdx !== -1) {
      const toIdx = matrix.stopIds.indexOf(candidate.id);
      if (toIdx !== -1) {
        const md = matrix.distances[fromIdx]?.[toIdx];
        if (md != null) dist = md;
        dur = matrix.durations[fromIdx]?.[toIdx] ?? null;
      }
    }
    if (!best || dist < best.distanceMeters) {
      best = { stop: candidate, distanceMeters: dist, durationMillis: dur };
    }
  }
  return best;
}

export function buildOpenStreetMapDirectionsUrl(
  orderedStops: PostalStop[],
  returnsToStart: boolean,
  travelMode: TravelModeKey
): string | null {
  if (orderedStops.length < 2) return null;
  const engine =
    travelMode === 'WALK'
      ? 'fossgis_osrm_foot'
      : travelMode === 'BICYCLE'
        ? 'fossgis_osrm_bike'
        : 'fossgis_osrm_car';
  const routePts = returnsToStart ? [...orderedStops, orderedStops[0]] : orderedStops;
  const routeParam = routePts.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join(';');
  return `https://www.openstreetmap.org/directions?engine=${engine}&route=${encodeURIComponent(routeParam)}`;
}

export function triggerCsvDownload(filename: string, rows: string[][]): void {
  const escape = (val: string) => {
    if (val.includes(',') || val.includes('"') || val.includes('\n')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const csv = rows.map((row) => row.map(escape).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
