import { useCallback, useEffect, useState } from 'react';
import { Loader2, Route } from 'lucide-react';
import {
  DistanceMatrixData,
  OptimizedRouteData,
  PostalStop,
  RouteLegSummary,
  RouteTripType,
  SAMPLE_POSTAL_CODES,
  SavedRouteBatch,
  TravelModeKey,
  UnmatchedPostalCode,
  WorkspaceView,
} from './types';
import {
  buildCostMatrixFromStops,
  buildFallbackLegs,
  buildStraightLineMatrix,
  computeSequenceDistanceMeters,
  parseSingaporePostalCodes,
  solveTspOrder,
} from './lib/geo';
import { PlannerSidebar } from './components/PlannerSidebar';
import { RouteMap } from './components/RouteMap';
import { StopsTableView } from './components/StopsTableView';
import { SavedBatchesView } from './components/SavedBatchesView';

const SAVED_STORAGE_KEY = 'postalroute_sg_saved_batches_v1';

function loadSavedBatches(): SavedRouteBatch[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>('planner');

  const [rawInput, setRawInput] = useState<string>(SAMPLE_POSTAL_CODES.join('\n'));
  const [stops, setStops] = useState<PostalStop[]>([]);
  const [orderedStopIds, setOrderedStopIds] = useState<string[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedPostalCode[]>([]);

  const [travelMode, setTravelMode] = useState<TravelModeKey>('DRIVE');
  const [tripType, setTripType] = useState<RouteTripType>('round_trip');
  const [route, setRoute] = useState<OptimizedRouteData | null>(null);

  const [matrix, setMatrix] = useState<DistanceMatrixData | null>(null);

  const [geocoding, setGeocoding] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [hoveredStopId, setHoveredStopId] = useState<string | null>(null);

  const [savedBatches, setSavedBatches] = useState<SavedRouteBatch[]>(() => loadSavedBatches());
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedBatches));
    } catch {
      // Ignore storage quota issues
    }
  }, [savedBatches]);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr));
    }, 2400);
  };

  const geocodePostalCodes = useCallback(
    async (codes: string[]): Promise<{
      found: PostalStop[];
      missing: UnmatchedPostalCode[];
    }> => {
      try {
        const resp = await fetch('/api/geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ postalCodes: codes }),
        });

        if (!resp.ok) {
          return {
            found: [],
            missing: codes.map((postalCode) => ({
              postalCode,
              reason: 'Geocoding service error',
            })),
          };
        }

        const data = (await resp.json()) as {
          results?: Array<{
            postalCode: string;
            found: boolean;
            lat?: number;
            lng?: number;
            formattedAddress?: string;
            source?: 'onemap' | 'nominatim';
            error?: string;
          }>;
        };

        const found: PostalStop[] = [];
        const missing: UnmatchedPostalCode[] = [];

        for (const item of data.results ?? []) {
          if (item.found && item.lat != null && item.lng != null) {
            found.push({
              id: item.postalCode,
              postalCode: item.postalCode,
              lat: item.lat,
              lng: item.lng,
              formattedAddress: item.formattedAddress ?? `Singapore ${item.postalCode}`,
              geocodeSource: item.source,
            });
          } else {
            missing.push({
              postalCode: item.postalCode,
              reason: item.error ?? 'Not found',
            });
          }
        }

        return { found, missing };
      } catch {
        return {
          found: [],
          missing: codes.map((postalCode) => ({
            postalCode,
            reason: 'Network error',
          })),
        };
      }
    },
    []
  );

  const computeMatrix = useCallback(
    async (
      targetStops: PostalStop[],
      mode: TravelModeKey
    ): Promise<DistanceMatrixData | null> => {
      if (targetStops.length < 2) {
        setMatrix(null);
        return null;
      }

      try {
        const resp = await fetch('/api/route-matrix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            points: targetStops.map((s) => ({ lat: s.lat, lng: s.lng })),
            travelMode: mode,
          }),
        });

        if (resp.ok) {
          const data = (await resp.json()) as {
            available?: boolean;
            distances?: (number | null)[][];
            durations?: (number | null)[][];
          };
          if (data.available && data.distances && data.durations) {
            const roadMatrix: DistanceMatrixData = {
              stopIds: targetStops.map((s) => s.id),
              distances: data.distances,
              durations: data.durations,
              source: 'road',
            };
            setMatrix(roadMatrix);
            return roadMatrix;
          }
        }

        const straight = buildStraightLineMatrix(targetStops);
        setMatrix(straight);
        return straight;
      } catch {
        const straight = buildStraightLineMatrix(targetStops);
        setMatrix(straight);
        return straight;
      }
    },
    []
  );

  const computeOptimizedRoute = useCallback(
    async (
      targetStops: PostalStop[],
      mode: TravelModeKey,
      trip: RouteTripType,
      matrixData: DistanceMatrixData | null
    ) => {
      if (targetStops.length < 2) {
        setRoute(null);
        setOrderedStopIds(targetStops.map((s) => s.id));
        setRouteError(null);
        return;
      }

      setOptimizing(true);
      setRouteError(null);

      const returnsToStart = trip === 'round_trip';
      const baselineDistanceMeters = computeSequenceDistanceMeters(
        targetStops,
        returnsToStart,
        matrixData
      );

      try {
        let orderedCandidate = targetStops;
        let serverOptimize = trip !== 'fixed_end';

        if (trip === 'fixed_end' && targetStops.length >= 4) {
          const costMatrix = buildCostMatrixFromStops(targetStops, matrixData);
          const seqIndices = solveTspOrder(costMatrix, 'fixed_end');
          orderedCandidate = seqIndices.map((i) => targetStops[i]);
          serverOptimize = false;
        }

        const resp = await fetch('/api/optimize-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            points: orderedCandidate.map((s) => ({ lat: s.lat, lng: s.lng })),
            travelMode: mode,
            tripType: trip,
            optimize: serverOptimize,
          }),
        });

        if (resp.ok) {
          const data = (await resp.json()) as {
            available?: boolean;
            source?: 'osrm_trip' | 'osrm_route';
            orderIndices?: number[];
            distanceMeters?: number;
            durationMillis?: number;
            pathCoords?: [number, number][];
            legs?: Array<{ distanceMeters: number; durationMillis: number }>;
          };

          if (data.available && Array.isArray(data.pathCoords)) {
            const finalStops =
              Array.isArray(data.orderIndices) &&
              data.orderIndices.length === orderedCandidate.length
                ? data.orderIndices.map((idx) => orderedCandidate[idx])
                : orderedCandidate;

            const legs: RouteLegSummary[] = (data.legs ?? []).map((leg, i) => ({
              fromId: finalStops[i]?.id ?? '',
              toId:
                returnsToStart && i === finalStops.length - 1
                  ? finalStops[0].id
                  : finalStops[i + 1]?.id ?? '',
              distanceMeters: leg.distanceMeters,
              durationMillis: leg.durationMillis,
            }));

            setOrderedStopIds(finalStops.map((s) => s.id));
            setRoute({
              orderedStopIds: finalStops.map((s) => s.id),
              returnsToStart,
              totalDistanceMeters: data.distanceMeters ?? 0,
              totalDurationMillis: data.durationMillis ?? 0,
              baselineDistanceMeters,
              pathCoords: data.pathCoords,
              legs,
              source: data.source ?? 'osrm_route',
              travelMode: mode,
              tripType: trip,
            });
            return;
          }
        }

        const costMatrix = buildCostMatrixFromStops(targetStops, matrixData);
        const seqIndices = solveTspOrder(costMatrix, trip);
        const orderedStops = seqIndices.map((i) => targetStops[i]);
        const fallbackLegs = buildFallbackLegs(orderedStops, returnsToStart, mode);
        const pathCoords: [number, number][] = orderedStops.map((s) => [s.lat, s.lng]);
        if (returnsToStart && orderedStops.length >= 2) {
          pathCoords.push([orderedStops[0].lat, orderedStops[0].lng]);
        }

        setOrderedStopIds(orderedStops.map((s) => s.id));
        setRoute({
          orderedStopIds: orderedStops.map((s) => s.id),
          returnsToStart,
          totalDistanceMeters: fallbackLegs.reduce((acc, l) => acc + l.distanceMeters, 0),
          totalDurationMillis: fallbackLegs.reduce((acc, l) => acc + l.durationMillis, 0),
          baselineDistanceMeters,
          pathCoords,
          legs: fallbackLegs,
          source: 'straight_fallback',
          travelMode: mode,
          tripType: trip,
        });
      } catch {
        setRouteError('Unable to reach routing service. Please try again.');
      } finally {
        setOptimizing(false);
      }
    },
    []
  );

  const runPlotAndOptimize = useCallback(
    async (
      codes: string[],
      mode: TravelModeKey = travelMode,
      trip: RouteTripType = tripType
    ): Promise<boolean> => {
      if (codes.length === 0) return false;
      setGeocoding(true);
      setRouteError(null);
      setSelectedStopId(null);

      try {
        const { found, missing } = await geocodePostalCodes(codes);
        setStops(found);
        setUnmatched(missing);
        setOrderedStopIds(found.map((s) => s.id));

        if (found.length >= 2) {
          const matrixData = await computeMatrix(found, mode);
          await computeOptimizedRoute(found, mode, trip, matrixData);
        } else {
          setMatrix(null);
          setRoute(null);
        }
        return found.length > 0;
      } finally {
        setGeocoding(false);
      }
    },
    [
      travelMode,
      tripType,
      geocodePostalCodes,
      computeMatrix,
      computeOptimizedRoute,
    ]
  );

  const handlePlotPins = async (): Promise<boolean> => {
    const { validCodes } = parseSingaporePostalCodes(rawInput);
    if (validCodes.length === 0) return false;
    return runPlotAndOptimize(validCodes);
  };

  const handleOptimizeAction = () => {
    if (stops.length >= 2) {
      setActiveView('planner');
      void computeOptimizedRoute(stops, travelMode, tripType, matrix);
    } else {
      setActiveView('planner');
      void handlePlotPins();
    }
  };

  const handleLoadSample = () => {
    setRawInput(SAMPLE_POSTAL_CODES.join('\n'));
    setActiveView('planner');
    void runPlotAndOptimize([...SAMPLE_POSTAL_CODES]);
  };

  const handleClearAll = () => {
    setRawInput('');
    setStops([]);
    setOrderedStopIds([]);
    setUnmatched([]);
    setRoute(null);
    setMatrix(null);
    setSelectedStopId(null);
    setRouteError(null);
  };

  const handleChangeTravelMode = (nextMode: TravelModeKey) => {
    setTravelMode(nextMode);
    if (stops.length >= 2) {
      void (async () => {
        const m = await computeMatrix(stops, nextMode);
        await computeOptimizedRoute(stops, nextMode, tripType, m);
      })();
    }
  };

  const handleChangeTripType = (nextTrip: RouteTripType) => {
    setTripType(nextTrip);
    if (stops.length >= 2) {
      void computeOptimizedRoute(stops, travelMode, nextTrip, matrix);
    }
  };

  const handleSetStartStop = (stopId: string) => {
    const idx = stops.findIndex((s) => s.id === stopId);
    if (idx <= 0) return;
    const nextStops = [stops[idx], ...stops.slice(0, idx), ...stops.slice(idx + 1)];
    setStops(nextStops);
    setRawInput(nextStops.map((s) => s.postalCode).join('\n'));
    setSelectedStopId(stopId);
    if (nextStops.length >= 2) {
      void computeOptimizedRoute(nextStops, travelMode, tripType, matrix);
    }
  };

  const handleRemoveStop = (stopId: string) => {
    const nextStops = stops.filter((s) => s.id !== stopId);
    setStops(nextStops);
    setRawInput(nextStops.map((s) => s.postalCode).join('\n'));
    if (selectedStopId === stopId) setSelectedStopId(null);
    if (nextStops.length >= 2) {
      void (async () => {
        const m = await computeMatrix(nextStops, travelMode);
        await computeOptimizedRoute(nextStops, travelMode, tripType, m);
      })();
    } else {
      setOrderedStopIds(nextStops.map((s) => s.id));
      setMatrix(null);
      setRoute(null);
    }
  };

  const handleSaveBatch = (name: string) => {
    const codes =
      stops.length > 0
        ? stops.map((s) => s.postalCode)
        : parseSingaporePostalCodes(rawInput).validCodes;
    if (codes.length === 0) return;
    const entry: SavedRouteBatch = {
      id: `${Date.now()}`,
      name,
      postalCodes: codes,
      savedAt: Date.now(),
      travelMode,
      tripType,
    };
    setSavedBatches((prev) => [entry, ...prev].slice(0, 20));
    showNotice('Route saved');
  };

  const handleQuickSave = () => {
    const codes = stops.map((s) => s.postalCode);
    if (codes.length === 0) return;
    handleSaveBatch(`SG Run · ${codes.length} stops (${codes[0]})`);
  };

  const handleLoadBatch = (batch: SavedRouteBatch) => {
    setRawInput(batch.postalCodes.join('\n'));
    setTravelMode(batch.travelMode);
    setTripType(batch.tripType);
    setActiveView('planner');
    void runPlotAndOptimize(batch.postalCodes, batch.travelMode, batch.tripType);
  };

  const handleDeleteBatch = (id: string) => {
    setSavedBatches((prev) => prev.filter((b) => b.id !== id));
    showNotice('Saved route removed');
  };

  const currentPostalCodes =
    stops.length > 0
      ? stops.map((s) => s.postalCode)
      : parseSingaporePostalCodes(rawInput).validCodes;

  const navItems: ReadonlyArray<{ key: WorkspaceView; label: string }> = [
    { key: 'planner', label: 'Map' },
    { key: 'stops', label: stops.length > 0 ? `Stops (${stops.length})` : 'Stops' },
    { key: 'saved', label: 'Saved' },
  ];

  return (
    <div className="h-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Clean 3-zone top bar */}
      <header className="flex items-center justify-between gap-6 px-4 sm:px-6 h-13 bg-white border-b border-slate-200 shrink-0">
        <a
          href="#map"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('planner');
          }}
          className="text-sm sm:text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          PostalRoute SG
        </a>

        <nav className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium h-full">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveView(item.key)}
              className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                activeView === item.key
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleOptimizeAction}
            disabled={geocoding || optimizing}
            className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-md hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {optimizing || geocoding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Route className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Optimize</span>
            <span className="sm:hidden">Route</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="relative flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {activeView === 'planner' && (
          <>
            <PlannerSidebar
              rawInput={rawInput}
              onRawInputChange={setRawInput}
              stops={stops}
              orderedStopIds={orderedStopIds}
              unmatched={unmatched}
              route={route}
              geocoding={geocoding}
              optimizing={optimizing}
              routeError={routeError}
              travelMode={travelMode}
              tripType={tripType}
              selectedStopId={selectedStopId}
              onPlotPins={handlePlotPins}
              onLoadSample={handleLoadSample}
              onClearAll={handleClearAll}
              onChangeTravelMode={handleChangeTravelMode}
              onChangeTripType={handleChangeTripType}
              onSelectStop={setSelectedStopId}
              onHoverStop={setHoveredStopId}
              onSetStartStop={handleSetStartStop}
              onRemoveStop={handleRemoveStop}
              onQuickSave={handleQuickSave}
            />

            <div className="relative flex-1 min-w-0 min-h-[460px] lg:min-h-0 lg:h-full bg-slate-100">
              <RouteMap
                stops={stops}
                orderedStopIds={orderedStopIds}
                route={route}
                matrix={matrix}
                selectedStopId={selectedStopId}
                hoveredStopId={hoveredStopId}
                inspectedPair={null}
                onSelectStop={setSelectedStopId}
                onHoverStop={setHoveredStopId}
                onSetStartStop={handleSetStartStop}
              />
            </div>
          </>
        )}

        {activeView === 'stops' && (
          <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50">
            <StopsTableView
              stops={stops}
              orderedStopIds={orderedStopIds}
              route={route}
              matrix={matrix}
              onFocusStopOnMap={(id) => {
                setSelectedStopId(id);
                setActiveView('planner');
              }}
              onSetStartStop={handleSetStartStop}
              onRemoveStop={handleRemoveStop}
              onGoToPlanner={() => setActiveView('planner')}
            />
          </div>
        )}

        {activeView === 'saved' && (
          <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50">
            <SavedBatchesView
              batches={savedBatches}
              currentPostalCodes={currentPostalCodes}
              onSaveCurrent={handleSaveBatch}
              onLoadBatch={handleLoadBatch}
              onDeleteBatch={handleDeleteBatch}
            />
          </div>
        )}

        {statusNotice && (
          <div className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-[1000] px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium shadow-md">
            {statusNotice}
          </div>
        )}
      </main>
    </div>
  );
}
