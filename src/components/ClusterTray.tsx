import { useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  Navigation,
  Pencil,
  RotateCcw,
  Route,
  Share2,
  X,
} from 'lucide-react';
import {
  ClusterItem,
  OptimizedRouteData,
  RouteInteractionMode,
  RouteLegSummary,
  RouteTripType,
  TRAVEL_MODE_OPTIONS,
  TravelModeKey,
} from '../types';
import { formatDistanceKm, formatDuration } from '../lib/geo';
import {
  buildSharedRouteUrl,
  copyTextWithFallback,
  shareUrlOrCopy,
} from '../lib/shareLink';

interface ClusterTrayProps {
  items: ClusterItem[];
  orderedIds: string[];
  route: OptimizedRouteData | null;
  optimizing: boolean;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
  routeMode: RouteInteractionMode;
  completedIds: string[];
  onChangeTravelMode: (mode: TravelModeKey) => void;
  onChangeTripType: (trip: RouteTripType) => void;
  onChangeRouteMode: (mode: RouteInteractionMode) => void;
  onOptimizeRoute: () => void;
  onToggleCompleted: (id: string) => void;
  onResetCompleted: () => void;
  onSetStart: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearCluster: () => void;
  onSaveCluster: (name: string) => void;
  onFocusItem: (item: ClusterItem) => void;
  onNotify: (msg: string) => void;
}

export function ClusterTray({
  items,
  orderedIds,
  route,
  optimizing,
  travelMode,
  tripType,
  routeMode,
  completedIds,
  onChangeTravelMode,
  onChangeTripType,
  onChangeRouteMode,
  onOptimizeRoute,
  onToggleCompleted,
  onResetCompleted,
  onSetStart,
  onRemoveItem,
  onClearCluster,
  onSaveCluster,
  onFocusItem,
  onNotify,
}: ClusterTrayProps) {
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [copiedSummary, setCopiedSummary] = useState(false);

  if (items.length === 0) return null;

  const byId: Record<string, ClusterItem> = {};
  for (const it of items) byId[it.id] = it;

  const orderedItems = (orderedIds.length > 0 ? orderedIds : items.map((i) => i.id))
    .map((id) => byId[id])
    .filter((i): i is ClusterItem => Boolean(i));

  const completedSet = new Set(completedIds);
  const doneCount = orderedItems.reduce(
    (count, it) => count + (completedSet.has(it.id) ? 1 : 0),
    0
  );
  const remainingCount = orderedItems.length - doneCount;
  const allDone = orderedItems.length > 0 && remainingCount === 0;
  const isDeliver = routeMode === 'deliver';

  const gTravelMode =
    travelMode === 'WALK'
      ? 'walking'
      : travelMode === 'BICYCLE'
        ? 'bicycling'
        : travelMode === 'TWO_WHEELER'
          ? 'two-wheeler'
          : 'driving';

  const buildStopDirectionsUrl = (item: ClusterItem) =>
    `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
      `${item.lat.toFixed(6)},${item.lng.toFixed(6)}`
    )}&travelmode=${gTravelMode}`;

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

  const googleMapsUrl =
    orderedItems.length >= 2
      ? (() => {
          const gMode =
            travelMode === 'WALK'
              ? 'walking'
              : travelMode === 'BICYCLE'
                ? 'bicycling'
                : travelMode === 'TWO_WHEELER'
                  ? 'two-wheeler'
                  : 'driving';
          const fullPts =
            tripType === 'round_trip'
              ? [...orderedItems, orderedItems[0]]
              : orderedItems;
          // Google Maps supports origin + destination + up to 9 waypoints (11 points total)
          const capped = fullPts.length > 11 ? fullPts.slice(0, 11) : fullPts;
          const origin = `${capped[0].lat.toFixed(5)},${capped[0].lng.toFixed(5)}`;
          const destination = `${capped[capped.length - 1].lat.toFixed(5)},${capped[capped.length - 1].lng.toFixed(5)}`;
          const waypoints = capped
            .slice(1, -1)
            .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
            .join('|');
          const base = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&travelmode=${gMode}`;
          return waypoints ? `${base}&waypoints=${encodeURIComponent(waypoints)}` : base;
        })()
      : null;

  const handleCopyWhatsAppSummary = async () => {
    const modeLabel =
      TRAVEL_MODE_OPTIONS.find((o) => o.key === travelMode)?.label ?? travelMode;
    const stats = route
      ? `${formatDistanceKm(route.totalDistanceMeters)} · ${formatDuration(route.totalDurationMillis)} · ${modeLabel}`
      : modeLabel;
    const lines = [
      `Postals Route SG (${orderedItems.length} stops · ${stats})`,
      ...orderedItems.map((it, idx) => {
        const leg = incomingLegById[it.id];
        const legTxt = leg ? ` (+${formatDistanceKm(leg.distanceMeters)})` : '';
        return `${idx + 1}. ${it.label}${legTxt}`;
      }),
    ];
    if (tripType === 'round_trip' && orderedItems.length >= 2) {
      lines.push(`↩ Back to ${orderedItems[0].label}`);
    }
    if (googleMapsUrl) {
      lines.push(`Google Maps: ${googleMapsUrl}`);
    }
    const ok = await copyTextWithFallback(lines.join('\n'));
    if (ok) {
      setCopiedSummary(true);
      onNotify('Copied route summary');
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } else {
      onNotify('Could not copy summary');
    }
  };

  const handleShareRoute = async () => {
    const routeName = `Route · ${orderedItems.length} stops`;
    const url = buildSharedRouteUrl({
      name: routeName,
      travelMode,
      tripType,
      items: orderedItems,
    });
    const result = await shareUrlOrCopy({
      title: `Postals Route SG — ${routeName}`,
      text: `Open this ${orderedItems.length}-stop route on Postals Route SG`,
      url,
    });
    if (result === 'copied') onNotify('Route share link copied');
    else if (result === 'failed') onNotify('Could not share link');
  };

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    const defaultName = `Cluster · ${items.length} stops (${orderedItems[0]?.label ?? ''})`;
    onSaveCluster(saveName.trim() || defaultName);
    setSaveName('');
    setSaving(false);
  };

  return (
    <div className="pr-pop-in absolute bottom-3.5 left-1/2 -translate-x-1/2 z-[500] w-[calc(100vw-28px)] max-w-[480px]">
      <div className="bg-white/90 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.28)] overflow-hidden text-sm">
        {/* Compact Summary Bar */}
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
          >
            <span
              className={`inline-flex items-center justify-center h-8 min-w-8 px-2.5 rounded-xl font-mono text-sm font-bold tabular-nums shadow-sm shrink-0 text-white ${
                isDeliver && allDone
                  ? 'bg-gradient-to-br from-emerald-500 to-emerald-600'
                  : 'bg-gradient-to-br from-accent to-accent-dark'
              }`}
            >
              {isDeliver ? `${doneCount}/${items.length}` : items.length}
            </span>

            <div className="min-w-0">
              {optimizing ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-accent-dark font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Calculating path...
                </span>
              ) : isDeliver ? (
                <div className="flex items-baseline gap-2 truncate">
                  <span
                    className={`text-sm font-semibold truncate ${
                      allDone ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {allDone ? 'All done!' : `${remainingCount} left`}
                  </span>
                  {route && (
                    <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                      {formatDistanceKm(route.totalDistanceMeters)}
                    </span>
                  )}
                </div>
              ) : route ? (
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                    {formatDistanceKm(route.totalDistanceMeters)}
                  </span>
                  <span className="font-mono text-sm text-slate-500 tabular-nums">
                    {formatDuration(route.totalDurationMillis)}
                  </span>
                </div>
              ) : items.length >= 2 ? (
                <span className="text-sm font-medium text-slate-700 truncate block">
                  {items.length} stops
                </span>
              ) : (
                <span className="text-sm font-medium text-slate-700 truncate block">
                  Pick 1 more stop
                </span>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {isDeliver ? (
              <>
                {!route && items.length >= 2 && (
                  <button
                    type="button"
                    onClick={onOptimizeRoute}
                    disabled={optimizing}
                    className="inline-flex items-center gap-1.5 h-8.5 px-3 text-[13px] font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap bg-gradient-to-b from-accent to-accent-dark hover:from-accent-light hover:to-accent-dark text-white shadow-sm disabled:opacity-60"
                    title="Calculate the shortest route order"
                  >
                    {optimizing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Route className="w-3.5 h-3.5" />
                    )}
                    Optimise
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onChangeRouteMode('plan')}
                  className={`inline-flex items-center gap-1.5 h-8.5 text-[13px] font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap bg-slate-900/[0.06] text-slate-800 hover:bg-slate-900/[0.11] ${
                    !route && items.length >= 2 ? 'w-8.5 justify-center sm:w-auto sm:px-3' : 'px-3'
                  }`}
                  title="Switch back to Plan mode to add or remove stops"
                  aria-label="Edit stops"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span className={!route && items.length >= 2 ? 'hidden sm:inline' : ''}>
                    Edit
                  </span>
                </button>
              </>
            ) : (
              <>
                {!route && items.length >= 2 && (
                  <button
                    type="button"
                    onClick={onOptimizeRoute}
                    disabled={optimizing}
                    className="inline-flex items-center gap-1.5 h-8.5 px-3 text-[13px] font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap bg-gradient-to-b from-accent to-accent-dark hover:from-accent-light hover:to-accent-dark text-white shadow-sm disabled:opacity-60"
                    title="Calculate the shortest route order"
                  >
                    {optimizing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Route className="w-3.5 h-3.5" />
                    )}
                    Optimise
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSaving((prev) => !prev);
                    setExpanded(false);
                  }}
                  className={`inline-flex items-center gap-1.5 h-8.5 text-[13px] font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                    !route && items.length >= 2 ? 'w-8.5 justify-center sm:w-auto sm:px-3' : 'px-3'
                  } ${
                    saving
                      ? 'bg-gradient-to-b from-accent to-accent-dark text-white shadow-sm'
                      : 'bg-slate-900/[0.06] text-slate-800 hover:bg-slate-900/[0.11]'
                  }`}
                  title="Save route"
                  aria-label="Save route"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span className={!route && items.length >= 2 ? 'hidden sm:inline' : ''}>
                    Save route
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setSaving(false);
                setExpanded((prev) => !prev);
              }}
              className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.06] rounded-xl transition-colors cursor-pointer"
              aria-label={expanded ? 'Collapse route' : 'Expand route'}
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
              placeholder="Route name (e.g. Jurong Run A)"
              autoFocus
              className="flex-1 min-w-0 px-3 py-2 text-base bg-slate-100/90 focus:bg-white rounded-xl ring-1 ring-slate-900/6 focus:outline-none focus:ring-2 focus:ring-accent transition-all"
            />
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-gradient-to-b from-accent to-accent-dark hover:from-accent-light hover:to-accent-dark rounded-xl shadow-sm transition-all cursor-pointer whitespace-nowrap"
            >
              Save route
            </button>
          </form>
        )}

        {/* Expanded Cluster Drawer */}
        {expanded && (
          <div className="border-t border-slate-900/6">
            {/* Mode Switch Header */}
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white/80 border-b border-slate-900/5">
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-lg">
                {(
                  [
                    { key: 'plan', label: 'Plan' },
                    { key: 'deliver', label: 'Deliver' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onChangeRouteMode(opt.key)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                      routeMode === opt.key
                        ? opt.key === 'deliver'
                          ? 'bg-accent text-white shadow-sm'
                          : 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {doneCount > 0 && (
                  <button
                    type="button"
                    onClick={onResetCompleted}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    title="Mark all stops as not done"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset done
                  </button>
                )}
                {isDeliver && (
                  <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                    {doneCount}/{items.length}
                  </span>
                )}
              </div>
            </div>

            <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 border-b border-slate-900/5">
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-lg">
                {TRAVEL_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onChangeTravelMode(opt.key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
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
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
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
                const isDone = isDeliver && completedSet.has(item.id);
                const leg = incomingLegById[item.id];
                return (
                  <li
                    key={item.id}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-slate-900/[0.03] transition-colors ${
                      isDone ? 'opacity-65' : ''
                    }`}
                  >
                    {isDeliver ? (
                      <button
                        type="button"
                        onClick={() => onToggleCompleted(item.id)}
                        className={`w-7 h-7 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer shadow-sm transition-colors ${
                          isDone
                            ? 'bg-emerald-500 text-white'
                            : 'bg-gradient-to-br from-accent to-accent-dark text-white'
                        }`}
                        title={isDone ? 'Mark as not done' : 'Mark as done'}
                        aria-label={isDone ? `Mark ${item.label} undone` : `Mark ${item.label} done`}
                      >
                        {isDone ? <Check className="w-3.5 h-3.5" strokeWidth={2.75} /> : idx + 1}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onFocusItem(item)}
                        className="w-7 h-7 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer shadow-sm bg-gradient-to-br from-accent to-accent-dark text-white"
                      >
                        {idx + 1}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onFocusItem(item)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-semibold truncate ${
                            isDone ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {item.label}
                        </span>
                        {leg ? (
                          <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                            {formatDistanceKm(leg.distanceMeters)} ·{' '}
                            {formatDuration(leg.durationMillis)}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 shrink-0">
                            {kindTag(item.kind)}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <p className="text-xs text-slate-500 truncate">
                          {kindTag(item.kind)} · {item.subtitle}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {isDeliver ? (
                        <a
                          href={buildStopDirectionsUrl(item)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Directions to ${item.label}`}
                          className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-lg transition-colors"
                          aria-label={`Open directions to ${item.label}`}
                        >
                          <Navigation className="w-3.5 h-3.5" />
                        </a>
                      ) : (
                        <>
                          {!isStart && (
                            <button
                              type="button"
                              onClick={() => onSetStart(item.id)}
                              title="Set as start"
                              className="p-1.5 text-slate-400 hover:text-accent-dark hover:bg-accent/10 rounded-lg transition-colors cursor-pointer"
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
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-slate-900/5 space-y-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {items.length >= 2 && (
                  <button
                    type="button"
                    onClick={onOptimizeRoute}
                    disabled={optimizing}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                      route
                        ? 'bg-white hover:bg-slate-100 text-slate-700 ring-1 ring-slate-900/8'
                        : 'bg-accent hover:bg-accent-dark text-white'
                    }`}
                  >
                    {optimizing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Route className="w-3 h-3" />
                    )}
                    <span>{route ? 'Re-optimise' : 'Optimise route'}</span>
                  </button>
                )}

                {googleMapsUrl ? (
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={
                      orderedItems.length > 11
                        ? 'Google Maps supports up to 11 stops per link'
                        : 'Open route in Google Maps'
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 ring-1 ring-slate-900/8 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <span>Google Maps</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">Select 2+ stops for directions</span>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopyWhatsAppSummary()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 ring-1 ring-slate-900/8 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  title="Copy ordered list for WhatsApp"
                >
                  {copiedSummary ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareRoute()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 ring-1 ring-slate-900/8 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  title="Share link to this route"
                >
                  <Share2 className="w-3 h-3" />
                  <span>Share</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                {osmUrl ? (
                  <a
                    href={osmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-accent-dark"
                  >
                    <span>OpenStreetMap</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={onClearCluster}
                  className="text-slate-500 hover:text-red-600 font-medium cursor-pointer"
                >
                  Clear route
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
