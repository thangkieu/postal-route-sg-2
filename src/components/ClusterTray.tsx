import { useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flag,
  Loader2,
  X,
} from 'lucide-react';
import {
  ClusterItem,
  OptimizedRouteData,
  RouteLegSummary,
  RouteTripType,
  TRAVEL_MODE_OPTIONS,
  TravelModeKey,
} from '../types';
import { formatDistanceKm, formatDuration } from '../lib/geo';

interface ClusterTrayProps {
  items: ClusterItem[];
  orderedIds: string[];
  route: OptimizedRouteData | null;
  optimizing: boolean;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
  onChangeTravelMode: (mode: TravelModeKey) => void;
  onChangeTripType: (trip: RouteTripType) => void;
  onSetStart: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearCluster: () => void;
  onSaveCluster: (name: string) => void;
  onFocusItem: (item: ClusterItem) => void;
}

export function ClusterTray({
  items,
  orderedIds,
  route,
  optimizing,
  travelMode,
  tripType,
  onChangeTravelMode,
  onChangeTripType,
  onSetStart,
  onRemoveItem,
  onClearCluster,
  onSaveCluster,
  onFocusItem,
}: ClusterTrayProps) {
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveName, setSaveName] = useState('');

  if (items.length === 0) return null;

  const byId: Record<string, ClusterItem> = {};
  for (const it of items) byId[it.id] = it;

  const orderedItems = (orderedIds.length > 0 ? orderedIds : items.map((i) => i.id))
    .map((id) => byId[id])
    .filter((i): i is ClusterItem => Boolean(i));

  const incomingLegById: Record<string, RouteLegSummary> = {};
  if (route) {
    for (let i = 0; i < route.legs.length; i++) {
      const leg = route.legs[i];
      if (route.returnsToStart && i === route.legs.length - 1) continue;
      incomingLegById[leg.toId] = leg;
    }
  }

  const kindTag = (kind: ClusterItem['kind']) => {
    if (kind === 'mrt') return 'MRT';
    if (kind === 'lrt') return 'LRT';
    if (kind === 'bus') return 'Bus';
    return 'Pin';
  };

  const osmUrl =
    orderedItems.length >= 2
      ? (() => {
          const engine =
            travelMode === 'WALK'
              ? 'fossgis_osrm_foot'
              : travelMode === 'BICYCLE'
                ? 'fossgis_osrm_bike'
                : 'fossgis_osrm_car';
          const pts =
            tripType === 'round_trip'
              ? [...orderedItems, orderedItems[0]]
              : orderedItems;
          const param = pts.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
          return `https://www.openstreetmap.org/directions?engine=${engine}&route=${encodeURIComponent(param)}`;
        })()
      : null;

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    const defaultName = `Cluster · ${items.length} stops (${orderedItems[0]?.label ?? ''})`;
    onSaveCluster(saveName.trim() || defaultName);
    setSaveName('');
    setSaving(false);
  };

  return (
    <div className="pr-pop-in absolute bottom-3.5 left-1/2 -translate-x-1/2 z-[500] w-[calc(100vw-28px)] max-w-[452px]">
      <div className="bg-white/90 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.28)] overflow-hidden text-xs">
        {/* Compact Summary Bar */}
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
          >
            <span className="inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-xl bg-gradient-to-br from-[#e76f51] to-[#cf5639] text-white font-mono text-xs font-bold tabular-nums shadow-sm shrink-0">
              {items.length}
            </span>

            <div className="min-w-0">
              {optimizing ? (
                <span className="inline-flex items-center gap-1.5 text-[#c24c30] font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Calculating path...
                </span>
              ) : route ? (
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {formatDistanceKm(route.totalDistanceMeters)}
                  </span>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {formatDuration(route.totalDurationMillis)}
                  </span>
                </div>
              ) : (
                <span className="text-xs font-medium text-slate-700 truncate block">
                  Select 1 more stop for path
                </span>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSaving((prev) => !prev);
                setExpanded(false);
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 text-[11px] font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                saving
                  ? 'bg-gradient-to-b from-[#e76f51] to-[#cf5639] text-white shadow-sm'
                  : 'bg-slate-900/[0.06] text-slate-800 hover:bg-slate-900/[0.11]'
              }`}
            >
              <Bookmark className="w-3 h-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setSaving(false);
                setExpanded((prev) => !prev);
              }}
              className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.06] rounded-xl transition-colors cursor-pointer"
              aria-label={expanded ? 'Collapse cluster' : 'Expand cluster'}
            >
              {expanded ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronUp className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Inline Save Form */}
        {saving && (
          <form
            onSubmit={handleConfirmSave}
            className="px-3.5 pb-3 pt-2 border-t border-slate-900/6 flex items-center gap-2"
          >
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Name this cluster (e.g. Marina Run)"
              autoFocus
              className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-slate-100/90 focus:bg-white rounded-xl ring-1 ring-slate-900/6 focus:outline-none focus:ring-2 focus:ring-[#e76f51] transition-all"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-gradient-to-b from-[#e76f51] to-[#cf5639] hover:from-[#ec7f63] hover:to-[#cf5639] rounded-xl shadow-sm transition-all cursor-pointer whitespace-nowrap"
            >
              Save
            </button>
          </form>
        )}

        {/* Expanded Cluster Drawer */}
        {expanded && (
          <div className="border-t border-slate-900/6">
            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 border-b border-slate-900/5">
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-lg">
                {TRAVEL_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onChangeTravelMode(opt.key)}
                    className={`px-2 py-1 text-[10px] font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
                      travelMode === opt.key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.key === 'TWO_WHEELER'
                      ? 'Moto'
                      : opt.key === 'BICYCLE'
                        ? 'Cycle'
                        : opt.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-lg">
                {(
                  [
                    { key: 'free_end', label: 'One Way' },
                    { key: 'round_trip', label: 'Round Trip' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onChangeTripType(opt.key)}
                    className={`px-2 py-1 text-[10px] font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
                      tripType === opt.key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <ol className="max-h-[34dvh] overflow-y-auto divide-y divide-slate-900/5">
              {orderedItems.map((item, idx) => {
                const isStart = idx === 0;
                const leg = incomingLegById[item.id];
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-slate-900/[0.03] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onFocusItem(item)}
                      className={`w-6 h-6 rounded-full font-mono text-[10px] font-bold flex items-center justify-center shrink-0 cursor-pointer shadow-sm ${
                        isStart
                          ? 'bg-gradient-to-br from-[#e76f51] to-[#cf5639] text-white'
                          : 'bg-[#264653] text-white'
                      }`}
                    >
                      {idx + 1}
                    </button>

                    <button
                      type="button"
                      onClick={() => onFocusItem(item)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">
                          {item.label}
                        </span>
                        {leg ? (
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                            {formatDistanceKm(leg.distanceMeters)} ·{' '}
                            {formatDuration(leg.durationMillis)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {kindTag(item.kind)}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {kindTag(item.kind)} · {item.subtitle}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isStart && (
                        <button
                          type="button"
                          onClick={() => onSetStart(item.id)}
                          title="Set as start"
                          className="p-1.5 text-slate-400 hover:text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer"
                          aria-label={`Set ${item.label} as start`}
                        >
                          <Flag className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        title="Remove from cluster"
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        aria-label={`Remove ${item.label}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-slate-900/5 flex items-center justify-between gap-2 text-[11px]">
              {osmUrl ? (
                <a
                  href={osmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#c24c30] hover:text-[#9f3b22]"
                >
                  Open in OpenStreetMap
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="text-slate-400">Select 2+ items for path</span>
              )}
              <button
                type="button"
                onClick={onClearCluster}
                className="text-slate-500 hover:text-red-600 font-medium cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
