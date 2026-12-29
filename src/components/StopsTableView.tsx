import { useMemo, useState } from 'react';
import { Download, Flag, MapPin, Search, Trash2 } from 'lucide-react';
import { DistanceMatrixData, OptimizedRouteData, PostalStop } from '../types';
import {
  findNearestNeighborForStop,
  formatDistanceKm,
  formatDuration,
  triggerCsvDownload,
} from '../lib/geo';

interface StopsTableViewProps {
  stops: PostalStop[];
  orderedStopIds: string[];
  route: OptimizedRouteData | null;
  matrix: DistanceMatrixData | null;
  onFocusStopOnMap: (id: string) => void;
  onSetStartStop: (id: string) => void;
  onRemoveStop: (id: string) => void;
  onGoToPlanner: () => void;
}

export function StopsTableView({
  stops,
  orderedStopIds,
  route,
  matrix,
  onFocusStopOnMap,
  onSetStartStop,
  onRemoveStop,
  onGoToPlanner,
}: StopsTableViewProps) {
  const [query, setQuery] = useState('');
  const [showDetails, setShowDetails] = useState(false);

  const rows = useMemo(() => {
    const dict: Record<string, PostalStop> = {};
    stops.forEach((s) => {
      dict[s.id] = s;
    });
    const order =
      orderedStopIds.length > 0
        ? orderedStopIds.filter((id) => Boolean(dict[id]))
        : stops.map((s) => s.id);

    let cumulativeDist = 0;
    let cumulativeDur = 0;

    return order.map((id, idx) => {
      const stop = dict[id];
      const leg =
        idx > 0 && route
          ? route.legs.find((l, li) => {
              if (route.returnsToStart && li === route.legs.length - 1) return false;
              return l.toId === id;
            }) ?? null
          : null;

      if (leg) {
        cumulativeDist += leg.distanceMeters;
        cumulativeDur += leg.durationMillis;
      }

      return {
        index: idx + 1,
        stop,
        isStart: idx === 0,
        isEnd: order.length > 1 && idx === order.length - 1 && !route?.returnsToStart,
        legDist: leg ? leg.distanceMeters : null,
        legDur: leg ? leg.durationMillis : null,
        cumulativeDist: idx === 0 ? 0 : leg ? cumulativeDist : null,
        cumulativeDur: idx === 0 ? 0 : leg ? cumulativeDur : null,
        nearest: findNearestNeighborForStop(id, stops, matrix),
      };
    });
  }, [stops, orderedStopIds, route, matrix]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.stop.postalCode.includes(q) ||
        r.stop.formattedAddress.toLowerCase().includes(q)
    );
  }, [rows, query]);

  const handleExport = () => {
    const header = [
      'Sequence',
      'Postal Code',
      'Address',
      'Leg Distance (km)',
      'Leg Time (min)',
      'Cumulative Distance (km)',
      'Nearest Stop',
    ];
    const data = rows.map((r) => [
      String(r.index),
      r.stop.postalCode,
      r.stop.formattedAddress,
      r.legDist != null ? (r.legDist / 1000).toFixed(2) : '',
      r.legDur != null ? String(Math.round(r.legDur / 60000)) : '',
      r.cumulativeDist != null ? (r.cumulativeDist / 1000).toFixed(2) : '',
      r.nearest
        ? `${r.nearest.stop.postalCode} (${(r.nearest.distanceMeters / 1000).toFixed(1)} km)`
        : '',
    ]);
    triggerCsvDownload('singapore-delivery-stops.csv', [header, ...data]);
  };

  if (stops.length === 0) {
    return (
      <div className="max-w-lg mx-auto px-6 py-24 text-center">
        <p className="text-base font-semibold text-slate-900">No stops yet</p>
        <p className="mt-1.5 text-sm text-slate-500">
          Add Singapore postal codes on the map to build your delivery manifest.
        </p>
        <button
          type="button"
          onClick={onGoToPlanner}
          className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Go to Map
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-5 sm:px-8 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 tracking-tight">Stops</h1>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {rows.length} stops
            {route && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                {formatDistanceKm(route.totalDistanceMeters)}
                <span aria-hidden="true" className="mx-1.5">·</span>
                {formatDuration(route.totalDurationMillis)}
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search stops..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 w-44 sm:w-52"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className={`px-3 py-1.5 text-xs font-medium border rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              showDetails
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {showDetails ? 'Hide Details' : 'More Details'}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="px-4 py-3 text-left whitespace-nowrap w-12">#</th>
                <th className="px-4 py-3 text-left whitespace-nowrap">Postal Code</th>
                <th className="px-4 py-3 text-left">Address</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Distance</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Time</th>
                {showDetails && (
                  <>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Cumulative</th>
                    <th className="px-4 py-3 text-left whitespace-nowrap">Nearest Stop</th>
                  </>
                )}
                <th className="px-4 py-3 text-right whitespace-nowrap w-28">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((row) => (
                <tr key={row.stop.id} className="group hover:bg-slate-50 transition-colors">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full font-mono text-[11px] font-semibold tabular-nums ${
                        row.isStart
                          ? 'bg-teal-700 text-white'
                          : row.isEnd
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {row.index}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {row.stop.postalCode}
                    {row.isStart && (
                      <span className="ml-2 font-sans font-normal text-teal-700">
                        Start
                      </span>
                    )}
                  </td>
                  <td
                    className="px-4 py-3 text-slate-600 max-w-[360px] truncate"
                    title={row.stop.formattedAddress}
                  >
                    {row.stop.formattedAddress}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {row.isStart ? '—' : formatDistanceKm(row.legDist)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {row.isStart ? '—' : formatDuration(row.legDur)}
                  </td>
                  {showDetails && (
                    <>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {row.cumulativeDist != null ? formatDistanceKm(row.cumulativeDist) : '—'}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {row.nearest ? (
                          <>
                            {row.nearest.stop.postalCode}{' '}
                            <span className="text-slate-400">
                              ({formatDistanceKm(row.nearest.distanceMeters)})
                            </span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    </>
                  )}
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      {!row.isStart && (
                        <button
                          type="button"
                          onClick={() => onSetStartStop(row.stop.id)}
                          title="Set as start"
                          className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded transition-colors cursor-pointer"
                          aria-label={`Set ${row.stop.postalCode} as start`}
                        >
                          <Flag className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onFocusStopOnMap(row.stop.id)}
                        title="Show on map"
                        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                        aria-label={`Focus ${row.stop.postalCode} on map`}
                      >
                        <MapPin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveStop(row.stop.id)}
                        title="Remove stop"
                        className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                        aria-label={`Remove ${row.stop.postalCode}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
