import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  ChevronDown,
  Download,
  ExternalLink,
  Flag,
  Loader2,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  OptimizedRouteData,
  PostalStop,
  RouteLegSummary,
  RouteTripType,
  TRAVEL_MODE_OPTIONS,
  TravelModeKey,
  UnmatchedPostalCode,
} from '../types';
import {
  buildOpenStreetMapDirectionsUrl,
  formatDistanceKm,
  formatDuration,
  parseSingaporePostalCodes,
  triggerCsvDownload,
} from '../lib/geo';

interface PlannerSidebarProps {
  rawInput: string;
  onRawInputChange: (value: string) => void;
  stops: PostalStop[];
  orderedStopIds: string[];
  unmatched: UnmatchedPostalCode[];
  route: OptimizedRouteData | null;
  geocoding: boolean;
  optimizing: boolean;
  routeError: string | null;
  travelMode: TravelModeKey;
  tripType: RouteTripType;
  selectedStopId: string | null;
  onPlotPins: () => Promise<boolean>;
  onLoadSample: () => void;
  onClearAll: () => void;
  onChangeTravelMode: (mode: TravelModeKey) => void;
  onChangeTripType: (trip: RouteTripType) => void;
  onSelectStop: (id: string) => void;
  onHoverStop: (id: string | null) => void;
  onSetStartStop: (id: string) => void;
  onRemoveStop: (id: string) => void;
  onQuickSave: () => void;
}

export function PlannerSidebar({
  rawInput,
  onRawInputChange,
  stops,
  orderedStopIds,
  unmatched,
  route,
  geocoding,
  optimizing,
  routeError,
  travelMode,
  tripType,
  selectedStopId,
  onPlotPins,
  onLoadSample,
  onClearAll,
  onChangeTravelMode,
  onChangeTripType,
  onSelectStop,
  onHoverStop,
  onSetStartStop,
  onRemoveStop,
  onQuickSave,
}: PlannerSidebarProps) {
  const [isEditing, setIsEditing] = useState(stops.length === 0);
  const [showOptions, setShowOptions] = useState(false);

  // Automatically collapse the editor once stops are successfully plotted
  useEffect(() => {
    if (stops.length === 0) {
      setIsEditing(true);
    }
  }, [stops.length]);

  const parsed = parseSingaporePostalCodes(rawInput);

  const stopsById: Record<string, PostalStop> = {};
  for (const s of stops) {
    stopsById[s.id] = s;
  }

  const orderedStops = (
    orderedStopIds.length > 0 ? orderedStopIds : stops.map((s) => s.id)
  )
    .map((id) => stopsById[id])
    .filter((s): s is PostalStop => Boolean(s));

  const incomingLegByStopId: Record<string, RouteLegSummary> = {};
  if (route) {
    for (let i = 0; i < route.legs.length; i++) {
      const leg = route.legs[i];
      if (route.returnsToStart && i === route.legs.length - 1) continue;
      incomingLegByStopId[leg.toId] = leg;
    }
  }

  const returnLeg =
    route && route.returnsToStart && route.legs.length > 0
      ? route.legs[route.legs.length - 1]
      : null;

  const savedMeters =
    route &&
    route.baselineDistanceMeters != null &&
    route.baselineDistanceMeters > route.totalDistanceMeters + 100
      ? route.baselineDistanceMeters - route.totalDistanceMeters
      : 0;

  const savedPct =
    savedMeters > 0 && route?.baselineDistanceMeters
      ? Math.round((savedMeters / route.baselineDistanceMeters) * 100)
      : 0;

  const modeLabel =
    TRAVEL_MODE_OPTIONS.find((m) => m.key === travelMode)?.label ?? travelMode;
  const tripLabel =
    tripType === 'round_trip'
      ? 'Round trip'
      : tripType === 'fixed_end'
        ? 'Fixed end'
        : 'Free end';

  const osmUrl =
    orderedStops.length >= 2
      ? buildOpenStreetMapDirectionsUrl(
          orderedStops,
          route?.returnsToStart ?? tripType === 'round_trip',
          travelMode
        )
      : null;

  const handleSubmitPlot = async () => {
    const ok = await onPlotPins();
    if (ok) {
      setIsEditing(false);
    }
  };

  const handleExportRoute = () => {
    if (orderedStops.length === 0) return;
    const header = [
      'Stop #',
      'Postal Code',
      'Address',
      'Leg Distance (km)',
      'Leg Time (min)',
    ];
    const rows = orderedStops.map((stop, idx) => {
      const leg = incomingLegByStopId[stop.id];
      return [
        String(idx + 1),
        stop.postalCode,
        stop.formattedAddress,
        leg ? (leg.distanceMeters / 1000).toFixed(2) : '0.00',
        leg ? String(Math.round(leg.durationMillis / 60000)) : '0',
      ];
    });
    if (returnLeg && orderedStops[0]) {
      rows.push([
        String(orderedStops.length + 1),
        `${orderedStops[0].postalCode} (Return)`,
        orderedStops[0].formattedAddress,
        (returnLeg.distanceMeters / 1000).toFixed(2),
        String(Math.round(returnLeg.durationMillis / 60000)),
      ]);
    }
    triggerCsvDownload('singapore-optimized-route.csv', [header, ...rows]);
  };

  return (
    <aside className="w-full lg:w-[344px] xl:w-[360px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col lg:h-full overflow-hidden">
      {/* Top Pane: Editor OR Compact Route Summary */}
      {isEditing ? (
        <section className="p-5 border-b border-slate-200 shrink-0">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label
              htmlFor="sg-postal-input"
              className="text-sm font-semibold text-slate-900"
            >
              Postal Codes
            </label>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  onLoadSample();
                  setIsEditing(false);
                }}
                className="font-medium text-teal-700 hover:text-teal-900 transition-colors cursor-pointer whitespace-nowrap"
              >
                Sample
              </button>
              {rawInput.trim().length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <textarea
            id="sg-postal-input"
            value={rawInput}
            onChange={(e) => onRawInputChange(e.target.value)}
            rows={5}
            placeholder={'018956\n238801\n529509\n608531'}
            spellCheck={false}
            className="w-full px-3 py-2.5 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 resize-y min-h-[110px]"
          />

          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span className="tabular-nums">
              {parsed.validCodes.length} of 25 codes
            </span>
            {parsed.invalidTokens.length > 0 && (
              <span className="text-red-600">
                {parsed.invalidTokens.length} invalid skipped
              </span>
            )}
          </div>

          {parsed.truncatedCount > 0 && (
            <p className="mt-1.5 text-xs text-amber-700">
              First 25 codes used ({parsed.truncatedCount} extra skipped).
            </p>
          )}

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSubmitPlot()}
              disabled={geocoding || optimizing || parsed.validCodes.length === 0}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
            >
              {geocoding ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Locating...
                </>
              ) : (
                'Plot & Calculate'
              )}
            </button>
            {stops.length > 0 && (
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
            )}
          </div>

          {unmatched.length > 0 && (
            <div className="mt-3 flex items-start gap-2 text-xs text-red-600">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>
                Not found: <span className="font-mono">{unmatched.map((u) => u.postalCode).join(', ')}</span>
              </span>
            </div>
          )}
        </section>
      ) : (
        <section className="px-5 pt-4 pb-3 border-b border-slate-200 shrink-0">
          {/* Headline distance & duration */}
          {optimizing ? (
            <div className="flex items-center gap-2 py-2 text-sm text-teal-800">
              <Loader2 className="w-4 h-4 animate-spin" />
              Calculating fastest route...
            </div>
          ) : routeError ? (
            <div className="flex items-start gap-2 py-1 text-xs text-red-600">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{routeError}</span>
            </div>
          ) : route ? (
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                {formatDistanceKm(route.totalDistanceMeters)}
              </span>
              <span className="font-mono text-base font-medium text-slate-500 tabular-nums">
                {formatDuration(route.totalDurationMillis)}
              </span>
            </div>
          ) : (
            <div className="text-sm font-semibold text-slate-900">
              {orderedStops.length} {orderedStops.length === 1 ? 'stop' : 'stops'} plotted
            </div>
          )}

          {/* Quiet metadata line */}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
            <span className="tabular-nums">
              {orderedStops.length} {orderedStops.length === 1 ? 'stop' : 'stops'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{modeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{tripLabel}</span>
            {savedMeters > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-teal-700 font-medium tabular-nums">
                  {savedPct}% shorter
                </span>
              </>
            )}
          </div>

          {unmatched.length > 0 && (
            <p className="mt-1.5 text-xs text-red-600">
              {unmatched.length} postal code{unmatched.length > 1 ? 's' : ''} not found
            </p>
          )}

          {/* Clean single-row actions */}
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3 h-3 text-slate-500" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => setShowOptions((prev) => !prev)}
                aria-expanded={showOptions}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  showOptions
                    ? 'bg-slate-100 text-slate-900 font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3 text-slate-500" />
                Options
                <ChevronDown
                  className={`w-3 h-3 text-slate-400 transition-transform ${
                    showOptions ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onQuickSave}
                title="Save route"
                aria-label="Save route"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                <Bookmark className="w-3.5 h-3.5" />
              </button>
              {route && (
                <button
                  type="button"
                  onClick={handleExportRoute}
                  title="Export CSV"
                  aria-label="Export CSV"
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              {osmUrl && (
                <a
                  href={osmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open directions in OpenStreetMap"
                  aria-label="Open directions in OpenStreetMap"
                  className="p-1.5 text-teal-700 hover:text-teal-900 hover:bg-teal-50 rounded transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>

          {/* Progressive-disclosure route options */}
          {showOptions && (
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
              <div>
                <p className="text-[11px] font-medium text-slate-500 mb-1">Trip Type</p>
                <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-slate-100 rounded-md">
                  {(
                    [
                      { key: 'round_trip', label: 'Round Trip' },
                      { key: 'free_end', label: 'Free End' },
                      { key: 'fixed_end', label: 'Fixed End' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => onChangeTripType(opt.key)}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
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

              <div>
                <p className="text-[11px] font-medium text-slate-500 mb-1">Travel Mode</p>
                <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-slate-100 rounded-md">
                  {TRAVEL_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => onChangeTravelMode(opt.key)}
                      className={`px-1 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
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
              </div>
            </div>
          )}
        </section>
      )}

      {/* Spacious Stop Sequence */}
      <section className="flex-1 min-h-0 overflow-y-auto">
        {orderedStops.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-xs text-slate-500 leading-relaxed">
              Enter 6-digit Singapore postal codes above to plot your stops and find the fastest delivery sequence.
            </p>
          </div>
        ) : (
          <ol className="divide-y divide-slate-100">
            {orderedStops.map((stop, idx) => {
              const isStart = idx === 0;
              const isEnd =
                orderedStops.length > 1 &&
                idx === orderedStops.length - 1 &&
                !(route?.returnsToStart);
              const isSelected = selectedStopId === stop.id;
              const leg = incomingLegByStopId[stop.id];

              return (
                <li
                  key={stop.id}
                  onMouseEnter={() => onHoverStop(stop.id)}
                  onMouseLeave={() => onHoverStop(null)}
                  className={`group flex items-center gap-3 px-5 py-3 transition-colors ${
                    isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectStop(stop.id)}
                    className={`flex items-center justify-center w-6 h-6 rounded-full font-mono text-[11px] font-semibold tabular-nums shrink-0 cursor-pointer ${
                      isStart
                        ? 'bg-teal-700 text-white'
                        : isEnd
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                    aria-label={`Focus stop ${idx + 1}`}
                  >
                    {idx + 1}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectStop(stop.id)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-semibold text-slate-900 tabular-nums">
                        {stop.postalCode}
                      </span>
                      {leg ? (
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                          {formatDistanceKm(leg.distanceMeters)} · {formatDuration(leg.durationMillis)}
                        </span>
                      ) : isStart ? (
                        <span className="text-[11px] text-teal-700 font-medium">
                          Start
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      {stop.formattedAddress}
                    </p>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    {!isStart && (
                      <button
                        type="button"
                        onClick={() => onSetStartStop(stop.id)}
                        title="Set as start"
                        className="p-1 text-slate-400 hover:text-teal-700 rounded cursor-pointer"
                        aria-label={`Set ${stop.postalCode} as start`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveStop(stop.id)}
                      title="Remove stop"
                      className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                      aria-label={`Remove ${stop.postalCode}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}

            {returnLeg && orderedStops[0] && (
              <li className="flex items-center justify-between gap-3 px-5 py-2.5 bg-slate-50/70 text-xs text-slate-500">
                <span>
                  Return to{' '}
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {orderedStops[0].postalCode}
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums">
                  {formatDistanceKm(returnLeg.distanceMeters)} · {formatDuration(returnLeg.durationMillis)}
                </span>
              </li>
            )}
          </ol>
        )}
      </section>
    </aside>
  );
}
