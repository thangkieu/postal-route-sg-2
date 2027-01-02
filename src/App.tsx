import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClusterItem,
  OptimizedRouteData,
  PostalStop,
  PredefinedList,
  RouteInteractionMode,
  RouteLegSummary,
  RouteTripType,
  SavedCluster,
  TravelModeKey,
  UnmatchedPostalCode,
} from './types';
import { buildFallbackLegs, haversineDistanceMeters, solveTspOrder } from './lib/geo';
import { geocodeDirect, optimizeRouteDirect } from './lib/directApi';
import { SgRegionKey } from './lib/regions';
import { parseShareHash } from './lib/shareLink';
import { PostalInputControl } from './components/PostalInputControl';
import { ClusterTray } from './components/ClusterTray';
import { RouteMap } from './components/RouteMap';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { QuickGuideModal } from './components/QuickGuideModal';

const SAVED_CLUSTERS_KEY = 'postalroute_sg_saved_clusters_v2';
const PREDEFINED_LISTS_KEY = 'postalroute_sg_predefined_lists_v1';
const GUIDE_SEEN_KEY = 'postalroute_sg_guide_seen_v1';

function loadSavedClusters(): SavedCluster[] {
  try {
    const raw = localStorage.getItem(SAVED_CLUSTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadPredefinedLists(): PredefinedList[] {
  try {
    const raw = localStorage.getItem(PREDEFINED_LISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [entries, setEntries] = useState<string[]>([]);
  const [stops, setStops] = useState<PostalStop[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedPostalCode[]>([]);

  const [clusterItems, setClusterItems] = useState<ClusterItem[]>([]);
  const [orderedClusterIds, setOrderedClusterIds] = useState<string[]>([]);
  const [route, setRoute] = useState<OptimizedRouteData | null>(null);

  const [travelMode, setTravelMode] = useState<TravelModeKey>('DRIVE');
  const [tripType, setTripType] = useState<RouteTripType>('free_end');
  const [routeMode, setRouteMode] = useState<RouteInteractionMode>('plan');
  const [activeSavedRouteId, setActiveSavedRouteId] = useState<string | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);

  const [geocoding, setGeocoding] = useState(false);
  const [optimizing, setOptimizing] = useState(false);

  const [savedClusters, setSavedClusters] = useState<SavedCluster[]>(() =>
    loadSavedClusters()
  );
  const [predefinedLists, setPredefinedLists] = useState<PredefinedList[]>(() =>
    loadPredefinedLists()
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);
  const [activeRegionFilter, setActiveRegionFilter] = useState<SgRegionKey | null>(null);
  const [fitRequestSeq, setFitRequestSeq] = useState(0);
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return localStorage.getItem(GUIDE_SEEN_KEY) !== '1';
    } catch {
      return false;
    }
  });

  const routeReqIdRef = useRef(0);
  const didLoadShareRef = useRef(false);

  const handleCloseGuide = useCallback(() => {
    setGuideOpen(false);
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_CLUSTERS_KEY, JSON.stringify(savedClusters));
    } catch {
      // Ignore storage quota issues
    }
  }, [savedClusters]);

  useEffect(() => {
    try {
      localStorage.setItem(PREDEFINED_LISTS_KEY, JSON.stringify(predefinedLists));
    } catch {
      // Ignore storage quota issues
    }
  }, [predefinedLists]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 2200);
  }, []);

  const syncCompletedToSavedRoute = useCallback(
    (savedId: string | null, nextCompleted: string[]) => {
      if (!savedId) return;
      setSavedClusters((prev) =>
        prev.map((c) =>
          c.id === savedId ? { ...c, completedIds: nextCompleted } : c
        )
      );
    },
    []
  );

  const calculateClusterPath = useCallback(
    async (
      items: ClusterItem[],
      mode: TravelModeKey,
      trip: RouteTripType
    ) => {
      if (items.length < 2) {
        routeReqIdRef.current += 1;
        setRoute(null);
        setOrderedClusterIds(items.map((i) => i.id));
        setOptimizing(false);
        return;
      }

      const reqId = ++routeReqIdRef.current;
      setOptimizing(true);
      const returnsToStart = trip === 'round_trip';

      try {
        const data = await optimizeRouteDirect({
          points: items.map((i) => ({ lat: i.lat, lng: i.lng })),
          travelMode: mode,
          tripType: trip,
          optimize: true,
        });

        if (reqId !== routeReqIdRef.current) return;

        if (data.available && Array.isArray(data.pathCoords)) {
          const finalItems =
            Array.isArray(data.orderIndices) &&
            data.orderIndices.length === items.length
              ? data.orderIndices.map((idx) => items[idx])
              : items;

          const legs: RouteLegSummary[] = (data.legs ?? []).map((leg, i) => ({
            fromId: finalItems[i]?.id ?? '',
            toId:
              returnsToStart && i === finalItems.length - 1
                ? finalItems[0].id
                : finalItems[i + 1]?.id ?? '',
            distanceMeters: leg.distanceMeters,
            durationMillis: leg.durationMillis,
          }));

          setOrderedClusterIds(finalItems.map((i) => i.id));
          setRoute({
            orderedStopIds: finalItems.map((i) => i.id),
            returnsToStart,
            totalDistanceMeters: data.distanceMeters ?? 0,
            totalDurationMillis: data.durationMillis ?? 0,
            baselineDistanceMeters: null,
            pathCoords: data.pathCoords,
            snappedPoints: data.snappedPoints,
            legs,
            source: data.source ?? 'osrm_route',
            travelMode: mode,
            tripType: trip,
          });
          return;
        }

        // Geodesic fallback if OSRM is temporarily unreachable
        const costMatrix = items.map((a, i) =>
          items.map((b, j) => (i === j ? 0 : haversineDistanceMeters(a, b)))
        );
        const seq = solveTspOrder(costMatrix, trip);
        const ordered = seq.map((idx) => items[idx]);
        const asStops: PostalStop[] = ordered.map((it) => ({
          id: it.id,
          postalCode: it.label,
          lat: it.lat,
          lng: it.lng,
          formattedAddress: it.subtitle || it.label,
        }));
        const fallbackLegs = buildFallbackLegs(asStops, returnsToStart, mode);
        const pathCoords: [number, number][] = ordered.map((i) => [i.lat, i.lng]);
        if (returnsToStart && ordered.length >= 2) {
          pathCoords.push([ordered[0].lat, ordered[0].lng]);
        }

        setOrderedClusterIds(ordered.map((i) => i.id));
        setRoute({
          orderedStopIds: ordered.map((i) => i.id),
          returnsToStart,
          totalDistanceMeters: fallbackLegs.reduce((acc, l) => acc + l.distanceMeters, 0),
          totalDurationMillis: fallbackLegs.reduce((acc, l) => acc + l.durationMillis, 0),
          baselineDistanceMeters: null,
          pathCoords,
          legs: fallbackLegs,
          source: 'straight_fallback',
          travelMode: mode,
          tripType: trip,
        });
      } catch {
        if (reqId !== routeReqIdRef.current) return;
        showNotice('Could not calculate path');
      } finally {
        if (reqId === routeReqIdRef.current) {
          setOptimizing(false);
        }
      }
    },
    [showNotice]
  );

  // Plot postal codes / addresses ONLY (no automatic route calculation)
  const handlePlot = async (entriesToPlot: string[]): Promise<boolean> => {
    const cleaned = entriesToPlot.map((e) => e.trim()).filter(Boolean).slice(0, 100);
    if (cleaned.length === 0) return false;

    setGeocoding(true);
    try {
      const results = await geocodeDirect(cleaned);

      const found: PostalStop[] = [];
      const missing: UnmatchedPostalCode[] = [];

      for (const item of results) {
        const displayKey = item.postalCode || item.query || '';
        if (item.found && item.lat != null && item.lng != null) {
          const stopId = item.postalCode
            ? item.postalCode
            : (item.query || `${item.lat},${item.lng}`).toLowerCase();
          if (!found.some((f) => f.id === stopId)) {
            found.push({
              id: stopId,
              postalCode: item.postalCode || item.query || '',
              query: item.query,
              lat: item.lat,
              lng: item.lng,
              formattedAddress: item.formattedAddress ?? item.query ?? displayKey,
              geocodeSource: item.source,
            });
          }
        } else {
          missing.push({
            postalCode: item.query || item.postalCode,
            reason: item.error ?? 'Not found',
          });
        }
      }

      setStops(found);
      setUnmatched(missing);
      setActiveRegionFilter(null);
      // Keep existing non-matching stops out and clear any stale route line
      const validIds = new Set(found.map((f) => `postal:${f.id}`));
      const kept = clusterItems.filter((c) => c.kind !== 'postal' || validIds.has(c.id));
      if (kept.length !== clusterItems.length) {
        const keptIdSet = new Set(kept.map((c) => c.id));
        routeReqIdRef.current += 1;
        setOptimizing(false);
        setRoute(null);
        setClusterItems(kept);
        setOrderedClusterIds((curr) => {
          const remaining = curr.filter((id) => keptIdSet.has(id));
          return remaining.length === kept.length ? remaining : kept.map((c) => c.id);
        });
      }

      const validClusterIds = new Set(
        clusterItems
          .filter((c) => c.kind !== 'postal' || validIds.has(c.id))
          .map((c) => c.id)
      );
      setCompletedIds((prev) => {
        const filtered = prev.filter((id) => validClusterIds.has(id));
        if (filtered.length !== prev.length) {
          syncCompletedToSavedRoute(activeSavedRouteId, filtered);
        }
        return filtered;
      });

      if (found.length > 0) {
        setFitRequestSeq((s) => s + 1);
      }
      return found.length > 0;
    } catch {
      showNotice('Network error while plotting');
      return false;
    } finally {
      setGeocoding(false);
    }
  };

  const handleClearAll = () => {
    setEntries([]);
    setStops([]);
    setUnmatched([]);
    setActiveRegionFilter(null);
    setClusterItems([]);
    setOrderedClusterIds([]);
    setRoute(null);
    setRouteMode('plan');
    setActiveSavedRouteId(null);
    setCompletedIds([]);
  };

  const handleBulkAddClusterItems = (itemsToAdd: ClusterItem[]) => {
    if (itemsToAdd.length === 0) {
      showNotice('No pins inside selection');
      return;
    }
    const existingIds = new Set(clusterItems.map((p) => p.id));
    const newOnes = itemsToAdd.filter((it) => !existingIds.has(it.id));
    if (newOnes.length === 0) {
      showNotice(`All ${itemsToAdd.length} pins already in route`);
      return;
    }
    const room = Math.max(0, 100 - clusterItems.length);
    if (room === 0) {
      showNotice('Route limit is 100 stops');
      return;
    }
    const added = newOnes.slice(0, room);
    const next = [...clusterItems, ...added];
    const addedIds = added.map((a) => a.id);
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setClusterItems(next);
    setOrderedClusterIds((curr) => {
      const base = curr.length > 0 ? curr : clusterItems.map((p) => p.id);
      return [...base, ...addedIds.filter((id) => !base.includes(id))];
    });
    showNotice(`Added ${added.length} stop${added.length === 1 ? '' : 's'} to route`);
  };

  const handleToggleClusterItem = (item: ClusterItem) => {
    const exists = clusterItems.some((p) => p.id === item.id);
    const next = exists
      ? clusterItems.filter((p) => p.id !== item.id)
      : [...clusterItems, item];
    if (next.length > 100) {
      showNotice('Cluster limit is 100 items');
      return;
    }
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setClusterItems(next);
    setOrderedClusterIds((curr) => {
      if (exists) return curr.filter((cid) => cid !== item.id);
      const base = curr.length > 0 ? curr : clusterItems.map((p) => p.id);
      return base.includes(item.id) ? base : [...base, item.id];
    });
    if (exists) {
      setCompletedIds((curr) => {
        if (!curr.includes(item.id)) return curr;
        const pruned = curr.filter((cid) => cid !== item.id);
        syncCompletedToSavedRoute(activeSavedRouteId, pruned);
        return pruned;
      });
    }
    showNotice(exists ? `Removed ${item.label}` : `Added ${item.label}`);
  };

  const handleRemoveClusterItem = (id: string) => {
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setClusterItems((prev) => prev.filter((p) => p.id !== id));
    setOrderedClusterIds((prev) => prev.filter((cid) => cid !== id));
    setCompletedIds((prev) => {
      if (!prev.includes(id)) return prev;
      const next = prev.filter((cid) => cid !== id);
      syncCompletedToSavedRoute(activeSavedRouteId, next);
      return next;
    });
  };

  const handleToggleCompleted = useCallback(
    (id: string) => {
      const item = clusterItems.find((c) => c.id === id);
      setCompletedIds((prev) => {
        const exists = prev.includes(id);
        const next = exists ? prev.filter((cid) => cid !== id) : [...prev, id];
        syncCompletedToSavedRoute(activeSavedRouteId, next);
        if (item) {
          showNotice(exists ? `Undone: ${item.label}` : `Done: ${item.label}`);
        }
        return next;
      });
    },
    [activeSavedRouteId, clusterItems, showNotice, syncCompletedToSavedRoute]
  );

  const handleResetCompleted = useCallback(() => {
    setCompletedIds([]);
    syncCompletedToSavedRoute(activeSavedRouteId, []);
    showNotice('Reset delivery progress');
  }, [activeSavedRouteId, showNotice, syncCompletedToSavedRoute]);

  const handleChangeRouteMode = useCallback(
    (nextMode: RouteInteractionMode) => {
      setRouteMode(nextMode);
      showNotice(
        nextMode === 'deliver'
          ? 'Deliver mode · Tap pins for address & mark done'
          : 'Plan mode · Tap pins to add or remove'
      );
    },
    [showNotice]
  );

  const handleSetClusterStart = (id: string) => {
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setClusterItems((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx <= 0) return prev;
      return [prev[idx], ...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
    setOrderedClusterIds((prev) => {
      const idx = prev.indexOf(id);
      if (idx <= 0) return prev;
      return [prev[idx], ...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
  };

  const handleOptimizeRoute = useCallback(() => {
    if (clusterItems.length < 2) {
      showNotice('Select at least 2 stops to optimise');
      return;
    }
    const byId: Record<string, ClusterItem> = {};
    for (const it of clusterItems) byId[it.id] = it;
    const ordered = (
      orderedClusterIds.length === clusterItems.length
        ? orderedClusterIds.map((id) => byId[id]).filter((i): i is ClusterItem => Boolean(i))
        : clusterItems
    );
    const itemsToOptimize = ordered.length === clusterItems.length ? ordered : clusterItems;
    void calculateClusterPath(itemsToOptimize, travelMode, tripType);
  }, [calculateClusterPath, clusterItems, orderedClusterIds, showNotice, travelMode, tripType]);

  const handleClearCluster = () => {
    routeReqIdRef.current += 1;
    setClusterItems([]);
    setOrderedClusterIds([]);
    setRoute(null);
    setOptimizing(false);
    setRouteMode('plan');
    setActiveSavedRouteId(null);
    setCompletedIds([]);
  };

  const handleChangeTravelMode = (nextMode: TravelModeKey) => {
    setTravelMode(nextMode);
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
  };

  const handleChangeTripType = (nextTrip: RouteTripType) => {
    setTripType(nextTrip);
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
  };

  const handleSaveCluster = (name: string) => {
    if (clusterItems.length === 0) return;
    const byId: Record<string, ClusterItem> = {};
    for (const it of clusterItems) byId[it.id] = it;
    const ordered = (
      orderedClusterIds.length > 0
        ? orderedClusterIds
        : clusterItems.map((i) => i.id)
    )
      .map((id) => byId[id])
      .filter((i): i is ClusterItem => Boolean(i));

    const orderedIdSet = new Set(ordered.map((it) => it.id));
    const keptCompleted = completedIds.filter((id) => orderedIdSet.has(id));

    const entry: SavedCluster = {
      id: `${Date.now()}`,
      name,
      items: ordered,
      savedAt: Date.now(),
      travelMode,
      tripType,
      completedIds: keptCompleted,
    };
    setSavedClusters((prev) => [entry, ...prev].slice(0, 30));
    setActiveSavedRouteId(entry.id);
    showNotice(`Saved route "${name}"`);
  };

  const handleLoadSavedCluster = (cluster: SavedCluster) => {
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setTravelMode(cluster.travelMode);
    setTripType(cluster.tripType);
    setClusterItems(cluster.items);
    setOrderedClusterIds(cluster.items.map((i) => i.id));
    const validIds = new Set(cluster.items.map((i) => i.id));
    setCompletedIds((cluster.completedIds ?? []).filter((id) => validIds.has(id)));
    setActiveSavedRouteId(cluster.id);
    setRouteMode('deliver');
    const postalEntries = cluster.items
      .filter((i) => i.kind === 'postal')
      .map((i) => i.label);
    if (postalEntries.length > 0) {
      setEntries(postalEntries);
      setStops(
        cluster.items
          .filter((i) => i.kind === 'postal')
          .map((i) => ({
            id: i.id.replace(/^postal:/, ''),
            postalCode: i.label,
            query: i.label,
            lat: i.lat,
            lng: i.lng,
            formattedAddress: i.subtitle || i.label,
          }))
      );
    }
    setFitRequestSeq((s) => s + 1);
    showNotice(`Opened "${cluster.name}" · Deliver mode`);
  };

  const handleDeleteSavedCluster = (id: string) => {
    setSavedClusters((prev) => prev.filter((c) => c.id !== id));
    if (activeSavedRouteId === id) {
      setActiveSavedRouteId(null);
    }
    showNotice('Route deleted');
  };

  const handleSavePredefinedList = (
    name: string,
    listEntries: string[],
    existingId?: string
  ) => {
    const cleaned = Array.from(
      new Set(listEntries.map((e) => e.trim()).filter(Boolean))
    ).slice(0, 100);
    if (cleaned.length === 0) return;
    const trimmedName = name.trim() || `List · ${cleaned.length} stops`;

    setPredefinedLists((prev) => {
      if (existingId && prev.some((p) => p.id === existingId)) {
        return prev
          .map((p) =>
            p.id === existingId
              ? { ...p, name: trimmedName, entries: cleaned, updatedAt: Date.now() }
              : p
          )
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
      const nextItem: PredefinedList = {
        id: `${Date.now()}`,
        name: trimmedName,
        entries: cleaned,
        updatedAt: Date.now(),
      };
      return [nextItem, ...prev].slice(0, 40);
    });
    showNotice(existingId ? `Updated list "${trimmedName}"` : `Saved list "${trimmedName}"`);
  };

  const handleDeletePredefinedList = (id: string) => {
    setPredefinedLists((prev) => prev.filter((p) => p.id !== id));
    showNotice('List deleted');
  };

  const handlePlotPredefinedList = async (
    list: PredefinedList,
    subsetEntries?: string[]
  ): Promise<boolean> => {
    const target = subsetEntries ?? list.entries;
    if (target.length === 0) return false;
    setEntries([...target]);
    const ok = await handlePlot(target);
    if (ok) {
      if (subsetEntries && subsetEntries.length < list.entries.length) {
        showNotice(`Plotted ${subsetEntries.length} of ${list.entries.length} from ${list.name}`);
      } else {
        showNotice(`Plotted ${list.name}`);
      }
    }
    return ok;
  };

  // Load shared Postal List (#list=...) or shared Route (#route=...) from URL hash on mount
  useEffect(() => {
    if (didLoadShareRef.current) return;
    const shared = parseShareHash(window.location.hash);
    if (!shared) return;
    didLoadShareRef.current = true;
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    } catch {
      // Ignore history errors
    }

    if (shared.type === 'list') {
      setGuideOpen(false);
      setEntries([...shared.entries]);
      showNotice(`Loaded shared list "${shared.name}"`);
      void handlePlot(shared.entries);
      return;
    }

    setGuideOpen(false);
    routeReqIdRef.current += 1;
    setOptimizing(false);
    setRoute(null);
    setTravelMode(shared.travelMode);
    setTripType(shared.tripType);
    setClusterItems(shared.items);
    setOrderedClusterIds(shared.items.map((i) => i.id));
    const postalItems = shared.items.filter((i) => i.kind === 'postal');
    if (postalItems.length > 0) {
      setEntries(postalItems.map((i) => i.label));
      setStops(
        postalItems.map((i) => ({
          id: i.id.replace(/^postal:/, ''),
          postalCode: i.label,
          query: i.label,
          lat: i.lat,
          lng: i.lng,
          formattedAddress: i.subtitle || i.label,
        }))
      );
    }
    setFitRequestSeq((s) => s + 1);
    showNotice(`Loaded shared route "${shared.name}"`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#fbf7e8]">
      <RouteMap
        stops={stops}
        clusterItems={clusterItems}
        orderedClusterIds={orderedClusterIds}
        route={route}
        focusRequest={focusRequest}
        fitRequestSeq={fitRequestSeq}
        activeRegionFilter={activeRegionFilter}
        routeMode={routeMode}
        completedIds={completedIds}
        travelMode={travelMode}
        onToggleClusterItem={handleToggleClusterItem}
        onToggleCompleted={handleToggleCompleted}
        onBulkAddClusterItems={handleBulkAddClusterItems}
        onSetClusterStart={handleSetClusterStart}
        onNotify={showNotice}
      />

      <PostalInputControl
        entries={entries}
        onEntriesChange={setEntries}
        stops={stops}
        clusterItems={clusterItems}
        unmatched={unmatched}
        geocoding={geocoding}
        onPlot={handlePlot}
        onClearAll={handleClearAll}
        onFocusStop={(stop) =>
          setFocusRequest({ lat: stop.lat, lng: stop.lng, seq: Date.now() })
        }
        onToggleStopInCluster={(stop) => {
          const isPostalSix = /^\d{6}$/.test(stop.postalCode);
          handleToggleClusterItem({
            id: `postal:${stop.id}`,
            kind: 'postal',
            label: isPostalSix ? stop.postalCode : stop.query || stop.formattedAddress,
            subtitle: stop.formattedAddress,
            lat: stop.lat,
            lng: stop.lng,
          });
        }}
        savedClusters={savedClusters}
        onLoadSavedCluster={handleLoadSavedCluster}
        onDeleteSavedCluster={handleDeleteSavedCluster}
        predefinedLists={predefinedLists}
        onSavePredefinedList={handleSavePredefinedList}
        onDeletePredefinedList={handleDeletePredefinedList}
        onPlotPredefinedList={handlePlotPredefinedList}
        activeRegionFilter={activeRegionFilter}
        onRegionFilterChange={setActiveRegionFilter}
        onNotify={showNotice}
        onOpenGuide={() => setGuideOpen(true)}
      />

      {stops.length > 0 && clusterItems.length === 0 && (
        <div className="pointer-events-none pr-pop-in absolute bottom-4 left-1/2 -translate-x-1/2 z-[450] px-4 py-2.5 rounded-2xl bg-white/88 backdrop-blur-xl ring-1 ring-slate-900/8 shadow-[0_12px_30px_-8px_rgba(15,23,42,0.18)] text-sm font-medium text-slate-700 whitespace-nowrap max-w-[calc(100vw-28px)] truncate">
          Tap any pin to add to cluster · Tap again to remove
        </div>
      )}

      <ClusterTray
        items={clusterItems}
        orderedIds={orderedClusterIds}
        route={route}
        optimizing={optimizing}
        travelMode={travelMode}
        tripType={tripType}
        routeMode={routeMode}
        completedIds={completedIds}
        onChangeTravelMode={handleChangeTravelMode}
        onChangeTripType={handleChangeTripType}
        onChangeRouteMode={handleChangeRouteMode}
        onOptimizeRoute={handleOptimizeRoute}
        onToggleCompleted={handleToggleCompleted}
        onResetCompleted={handleResetCompleted}
        onSetStart={handleSetClusterStart}
        onRemoveItem={handleRemoveClusterItem}
        onClearCluster={handleClearCluster}
        onSaveCluster={handleSaveCluster}
        onFocusItem={(item) =>
          setFocusRequest({ lat: item.lat, lng: item.lng, seq: Date.now() })
        }
        onNotify={showNotice}
      />

      <div
        className={`absolute left-3.5 z-[460] flex flex-col items-start gap-2 transition-all ${
          clusterItems.length > 0 ? 'bottom-[88px] sm:bottom-3.5' : 'bottom-4'
        }`}
      >
        <OfflineIndicator />
        <PWAInstallButton />
      </div>

      {notice && (
        <div className="pointer-events-none pr-pop-in fixed top-16 left-1/2 -translate-x-1/2 z-[1000] px-4 py-2.5 rounded-xl bg-slate-900/92 backdrop-blur-md text-white text-sm font-medium shadow-lg whitespace-nowrap">
          {notice}
        </div>
      )}

      <QuickGuideModal open={guideOpen} onClose={handleCloseGuide} />
    </div>
  );
}
