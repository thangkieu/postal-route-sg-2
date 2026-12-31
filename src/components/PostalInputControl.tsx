import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  ClipboardPaste,
  CornerDownLeft,
  HelpCircle,
  ListChecks,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  extractLocationsFromText,
  formatExtractionSummary,
  shouldAutoExtractPaste,
} from '../lib/extractLocations';
import { getRegionCounts, getRegionForStop, SgRegionKey } from '../lib/regions';
import {
  buildSharedListUrl,
  buildSharedRouteUrl,
  shareUrlOrCopy,
} from '../lib/shareLink';
import {
  ClusterItem,
  PostalStop,
  PredefinedList,
  SAMPLE_POSTAL_CODES,
  SavedCluster,
  UnmatchedPostalCode,
} from '../types';

interface PostalInputControlProps {
  entries: string[];
  onEntriesChange: (next: string[]) => void;
  stops: PostalStop[];
  clusterItems: ClusterItem[];
  unmatched: UnmatchedPostalCode[];
  geocoding: boolean;
  onPlot: (entriesToPlot: string[]) => Promise<boolean>;
  onClearAll: () => void;
  onFocusStop: (stop: PostalStop) => void;
  onToggleStopInCluster: (stop: PostalStop) => void;
  savedClusters: SavedCluster[];
  onLoadSavedCluster: (cluster: SavedCluster) => void;
  onDeleteSavedCluster: (id: string) => void;
  predefinedLists: PredefinedList[];
  onSavePredefinedList: (name: string, entries: string[], existingId?: string) => void;
  onDeletePredefinedList: (id: string) => void;
  onPlotPredefinedList: (
    list: PredefinedList,
    subsetEntries?: string[]
  ) => Promise<boolean>;
  activeRegionFilter: SgRegionKey | null;
  onRegionFilterChange: (region: SgRegionKey | null) => void;
  onNotify: (msg: string) => void;
  onOpenGuide: () => void;
}

export function PostalInputControl({
  entries,
  onEntriesChange,
  stops,
  clusterItems,
  unmatched,
  geocoding,
  onPlot,
  onClearAll,
  onFocusStop,
  onToggleStopInCluster,
  savedClusters,
  onLoadSavedCluster,
  onDeleteSavedCluster,
  predefinedLists,
  onSavePredefinedList,
  onDeletePredefinedList,
  onPlotPredefinedList,
  activeRegionFilter,
  onRegionFilterChange,
  onNotify,
  onOpenGuide,
}: PostalInputControlProps) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [listExpanded, setListExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [inputMode, setInputMode] = useState<'single' | 'bulk' | 'lists'>('single');
  const [bulkText, setBulkText] = useState('');
  const [listNameDraft, setListNameDraft] = useState('');
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [savingInlineOpen, setSavingInlineOpen] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [pickingListId, setPickingListId] = useState<string | null>(null);
  const [pickedEntries, setPickedEntries] = useState<Set<string>>(() => new Set());
  const [pickerFilter, setPickerFilter] = useState('');
  const [lastPlottedListId, setLastPlottedListId] = useState<string | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const bulkTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!panelOpen || inputMode === 'lists') return;
    window.setTimeout(() => {
      if (inputMode === 'bulk') {
        bulkTextareaRef.current?.focus();
      } else {
        draftInputRef.current?.focus();
      }
    }, 40);
  }, [panelOpen, inputMode]);

  useEffect(() => {
    if (!pasteNotice) return;
    const t = window.setTimeout(() => setPasteNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [pasteNotice]);

  useEffect(() => {
    if (!savedOpen && !listExpanded) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setSavedOpen(false);
        setListExpanded(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSavedOpen(false);
        setListExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [savedOpen, listExpanded]);

  const applyExtractedText = (raw: string, switchToSingle = false) => {
    const res = extractLocationsFromText(raw, entries, 100);
    if (res.items.length > 0) {
      onEntriesChange([...entries, ...res.items]);
      setPasteNotice(`Added ${formatExtractionSummary(res)}`);
      if (switchToSingle) {
        setBulkText('');
        setInputMode('single');
      }
    } else if (res.duplicateCount > 0) {
      setPasteNotice(`No new locations (${formatExtractionSummary(res)})`);
    } else {
      setPasteNotice('No Singapore postal codes or addresses detected');
    }
    return res;
  };

  const handleDraftPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || !shouldAutoExtractPaste(text)) return;
    const res = extractLocationsFromText(text, entries, 100);
    if (res.items.length > 0 || res.duplicateCount > 0) {
      e.preventDefault();
      if (res.items.length > 0) {
        onEntriesChange([...entries, ...res.items]);
        setDraft('');
        setPasteNotice(`Added ${formatExtractionSummary(res)}`);
      } else {
        setPasteNotice(`Already added (${formatExtractionSummary(res)})`);
      }
    }
  };

  const handleClipboardButton = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteNotice('Clipboard is empty');
        return;
      }
      if (inputMode === 'bulk') {
        setBulkText((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
      } else {
        const res = extractLocationsFromText(text, entries, 100);
        if (res.items.length > 0 || res.duplicateCount > 0) {
          applyExtractedText(text, false);
        } else {
          commitDraft(text);
        }
      }
    } catch {
      setInputMode('bulk');
      setPasteNotice('Press Ctrl+V / long-press to paste into the box');
    }
  };

  const bulkPreview = bulkText.trim()
    ? extractLocationsFromText(bulkText, entries, 100)
    : null;

  const commitDraft = (rawValue: string): string[] => {
    if (!rawValue.trim()) return entries;
    if (shouldAutoExtractPaste(rawValue)) {
      const res = extractLocationsFromText(rawValue, entries, 100);
      if (res.items.length > 0 || res.duplicateCount > 0) {
        const next = [...entries, ...res.items];
        onEntriesChange(next);
        setDraft('');
        if (res.items.length > 0) {
          setPasteNotice(`Added ${formatExtractionSummary(res)}`);
        }
        return next;
      }
    }
    const parts = rawValue
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return entries;
    const existingLower = new Set(entries.map((e) => e.trim().toLowerCase()));
    const next = [...entries];
    for (const part of parts) {
      if (next.length >= 100) break;
      const lower = part.toLowerCase();
      if (!existingLower.has(lower)) {
        existingLower.add(lower);
        next.push(part);
      }
    }
    onEntriesChange(next);
    setDraft('');
    return next;
  };

  const handleDraftKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (draft.trim().length > 0) {
        commitDraft(draft);
      } else if (entries.length > 0) {
        void handleSubmitPlot();
      }
    }
  };

  const handleUpdateEntry = (idx: number, value: string) => {
    onEntriesChange(entries.map((item, i) => (i === idx ? value : item)));
  };

  const handleRemoveEntry = (idx: number) => {
    onEntriesChange(entries.filter((_, i) => i !== idx));
  };

  const handleLoadSample = () => {
    onEntriesChange([...SAMPLE_POSTAL_CODES]);
    setDraft('');
    setBulkText('');
    setInputMode('single');
    setPasteNotice(null);
  };

  const handleSubmitPlot = async () => {
    let merged = entries;
    if (inputMode === 'bulk' && bulkText.trim().length > 0) {
      const res = extractLocationsFromText(bulkText, entries, 100);
      merged = [...entries, ...res.items];
      onEntriesChange(merged);
      setBulkText('');
      setInputMode('single');
    } else if (draft.trim().length > 0) {
      merged = commitDraft(draft);
    }
    const cleaned = merged.map((e) => e.trim()).filter(Boolean).slice(0, 100);
    if (cleaned.length === 0) return;
    const ok = await onPlot(cleaned);
    if (ok) {
      setPanelOpen(false);
      setListExpanded(false);
      setPasteNotice(null);
    }
  };

  const handleClear = () => {
    setDraft('');
    setBulkText('');
    setPasteNotice(null);
    setEditingListId(null);
    setListNameDraft('');
    setSavingInlineOpen(false);
    setPickingListId(null);
    setPickerFilter('');
    setLastPlottedListId(null);
    setListExpanded(false);
    onClearAll();
  };

  const handleSaveCurrentAsList = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = entries.map((item) => item.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      setPasteNotice('Add at least one location first');
      return;
    }
    const existing = editingListId
      ? predefinedLists.find((l) => l.id === editingListId)
      : undefined;
    const targetName =
      listNameDraft.trim() || existing?.name || `List · ${cleaned.length} stops`;
    onSavePredefinedList(targetName, cleaned, existing?.id);
    setListNameDraft('');
    setEditingListId(null);
    setSavingInlineOpen(false);
    setPasteNotice(existing ? `Updated "${targetName}"` : `Saved "${targetName}"`);
  };

  const handleEditPredefinedList = (list: PredefinedList) => {
    onEntriesChange([...list.entries]);
    setEditingListId(list.id);
    setListNameDraft(list.name);
    setInputMode('single');
    setSavedOpen(false);
    setListExpanded(false);
    setPanelOpen(true);
  };

  const handleUseAndPlotPredefinedList = async (
    list: PredefinedList,
    subsetEntries?: string[]
  ) => {
    setSavedOpen(false);
    setListExpanded(false);
    setEditingListId(null);
    setListNameDraft('');
    const ok = await onPlotPredefinedList(list, subsetEntries);
    if (ok) {
      setLastPlottedListId(list.id);
      setPickingListId(null);
      setPickerFilter('');
      setPanelOpen(false);
      setPasteNotice(null);
    }
  };

  const openSubsetPicker = (list: PredefinedList) => {
    const activeEntrySet = new Set(entries.map((e) => e.trim().toLowerCase()));
    const isCurrentlyLoadedList =
      lastPlottedListId === list.id &&
      stops.length > 0 &&
      list.entries.some((e) => activeEntrySet.has(e.trim().toLowerCase()));
    const initial = isCurrentlyLoadedList
      ? list.entries.filter((e) => activeEntrySet.has(e.trim().toLowerCase()))
      : list.entries;
    setPickedEntries(new Set(initial));
    setPickerFilter('');
    setPickingListId(list.id);
    setInputMode('lists');
    setSavedOpen(false);
    setListExpanded(false);
    setPanelOpen(true);
  };

  const togglePickedEntry = (value: string) => {
    setPickedEntries((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const handleShareList = async (list: PredefinedList) => {
    const url = buildSharedListUrl(list);
    const result = await shareUrlOrCopy({
      title: `Postals Route SG — ${list.name}`,
      text: `Open this ${list.entries.length}-stop postal list on Postals Route SG`,
      url,
    });
    if (result === 'copied') onNotify('List share link copied');
    else if (result === 'failed') onNotify('Could not share link');
  };

  const handleShareSavedRoute = async (cluster: SavedCluster) => {
    const url = buildSharedRouteUrl({
      name: cluster.name,
      travelMode: cluster.travelMode,
      tripType: cluster.tripType,
      items: cluster.items,
    });
    const result = await shareUrlOrCopy({
      title: `Postals Route SG — ${cluster.name}`,
      text: `Open this ${cluster.items.length}-stop route on Postals Route SG`,
      url,
    });
    if (result === 'copied') onNotify('Route share link copied');
    else if (result === 'failed') onNotify('Could not share link');
  };

  const clusterIds = new Set(clusterItems.map((c) => c.id));
  const regionCounts = getRegionCounts(stops);
  const filteredStops = activeRegionFilter
    ? stops.filter(
        (s) => getRegionForStop(s.postalCode, s.formattedAddress).key === activeRegionFilter
      )
    : stops;
  const stopLabel = (s: PostalStop) =>
    /^\d{6}$/.test(s.postalCode) ? s.postalCode : s.query || s.formattedAddress;

  const previewStops = filteredStops.slice(0, 3);
  const remainingCount = Math.max(0, filteredStops.length - 3);
  const hasPlotted = stops.length > 0;
  const totalDraftCount = entries.filter((e) => e.trim()).length + (draft.trim() ? 1 : 0);
  const pickingList = pickingListId
    ? predefinedLists.find((l) => l.id === pickingListId) ?? null
    : null;
  const activePlottedList = lastPlottedListId
    ? predefinedLists.find((l) => l.id === lastPlottedListId) ?? null
    : null;
  const normalizedPickerFilter = pickerFilter.trim().toLowerCase();
  const visiblePickerEntries = pickingList
    ? normalizedPickerFilter
      ? pickingList.entries.filter((e) =>
          e.toLowerCase().includes(normalizedPickerFilter)
        )
      : pickingList.entries
    : [];
  const pickedOrderedEntries = pickingList
    ? pickingList.entries.filter((e) => pickedEntries.has(e))
    : [];

  return (
    <div
      ref={containerRef}
      className="absolute top-3.5 left-3.5 right-3.5 md:right-auto md:w-[392px] z-[500] flex flex-col items-stretch gap-2.5"
    >
      {/* Initial Sleek Branded Command Dock */}
      {!panelOpen && !hasPlotted && (
        <div className="w-full bg-white/90 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/8 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] overflow-hidden">
          <div className="flex items-center justify-between gap-2.5 px-3 pt-2.5 pb-1.5 border-b border-slate-900/5">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/pwa-192x192.png"
                alt="Postals Route SG"
                className="w-6 h-6 rounded-lg ring-1 ring-slate-900/8 shrink-0 bg-[#fefcfa]"
              />
              <div className="flex items-baseline gap-1.5 min-w-0 truncate">
                <span className="text-sm font-bold text-slate-900 tracking-tight truncate">
                  Postals Route SG
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Quick guide"
              aria-label="Open quick guide"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Guide</span>
            </button>
          </div>

          <div className="flex items-center h-11 p-1">
            <button
              type="button"
              onClick={() => {
                setSavedOpen(false);
                setPanelOpen(true);
              }}
              className="flex-1 min-w-0 flex items-center gap-2.5 h-full pl-2.5 pr-3 text-sm font-medium text-slate-700 hover:text-slate-950 rounded-xl hover:bg-slate-900/[0.04] transition-colors cursor-pointer whitespace-nowrap text-left"
            >
              <Search className="w-4 h-4 text-[#e76f51] shrink-0" />
              <span className="truncate">Postal codes or address</span>
            </button>

            <span className="h-5 w-px bg-slate-200/90 mx-0.5 shrink-0" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setSavedOpen((prev) => !prev)}
              aria-expanded={savedOpen}
              className={`inline-flex items-center gap-1.5 h-full px-3 text-sm font-medium rounded-xl transition-colors cursor-pointer whitespace-nowrap ${
                savedOpen
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-950 hover:bg-slate-900/[0.04]'
              }`}
              title="Saved routes"
              aria-label="Saved routes"
            >
              <Bookmark className="w-4 h-4" />
              <span className="hidden sm:inline">Routes</span>
              {savedClusters.length > 0 && (
                <span className="font-mono text-xs opacity-75 tabular-nums">
                  {savedClusters.length}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Plotted State: Sleek Frosted Glass Dock (no bland bullet box) */}
      {!panelOpen && hasPlotted && (
        <div className="pr-pop-in w-full bg-white/88 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/8 shadow-[0_14px_36px_-10px_rgba(15,23,42,0.2)] overflow-hidden">
          {/* Top Compact Header Row */}
          <div className="flex items-center justify-between gap-2 pl-3.5 pr-2 pt-2.5 pb-1.5">
            <button
              type="button"
              onClick={() => {
                setSavedOpen(false);
                setListExpanded((prev) => !prev);
              }}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
            >
              <span className="flex items-center justify-center w-6.5 h-6.5 rounded-lg bg-gradient-to-br from-[#e76f51] to-[#cf5639] text-white shadow-sm shrink-0">
                <MapPin className="w-3.5 h-3.5" />
              </span>
              <span className="text-[15px] font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {stops.length} {stops.length === 1 ? 'pin' : 'pins'}
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-transform ${
                  listExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSavedOpen(false);
                  setListExpanded(false);
                  setPanelOpen(true);
                }}
                title="Edit postal codes"
                aria-label="Edit postal codes"
                className="inline-flex items-center gap-1 h-7.5 px-2.5 text-[13px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.06] rounded-lg transition-colors cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span className="hidden sm:inline">Edit</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setListExpanded(false);
                  setSavedOpen((prev) => !prev);
                }}
                aria-expanded={savedOpen}
                title="Saved routes"
                aria-label="Saved routes"
                className={`inline-flex items-center justify-center h-7 w-7 rounded-lg transition-colors cursor-pointer ${
                  savedOpen
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-950 hover:bg-slate-900/[0.06]'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onOpenGuide}
                title="Quick guide"
                aria-label="Open quick guide"
                className="inline-flex items-center justify-center h-7 w-7 text-slate-500 hover:text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClear}
                title="Clear all"
                aria-label="Clear all"
                className="inline-flex items-center justify-center h-7 w-7 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Region Colour Filter Strip (only shown when stops span 2+ SG regions) */}
          {regionCounts.length >= 2 && (
            <div className="flex items-center gap-1.5 px-3 pb-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => onRegionFilterChange(null)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  activeRegionFilter === null
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-900/[0.05] text-slate-600 hover:bg-slate-900/[0.1]'
                }`}
              >
                All · {stops.length}
              </button>
              {regionCounts.map(({ meta, count }) => {
                const isActive = activeRegionFilter === meta.key;
                return (
                  <button
                    key={meta.key}
                    type="button"
                    onClick={() => onRegionFilterChange(isActive ? null : meta.key)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      isActive
                        ? 'text-white shadow-sm'
                        : 'bg-slate-900/[0.05] text-slate-700 hover:bg-slate-900/[0.1]'
                    }`}
                    style={isActive ? { backgroundColor: meta.color } : undefined}
                    title={`Filter ${meta.label} pins`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: isActive ? '#ffffff' : meta.color,
                      }}
                      aria-hidden="true"
                    />
                    <span>
                      {meta.label} · {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Clickable First-3 Compact Strip */}
          {!listExpanded && (
            <div className="flex items-center gap-1.5 px-3 pb-2.5 overflow-x-auto no-scrollbar">
              {previewStops.map((stop) => {
                const label = stopLabel(stop);
                const isNumeric = /^\d{6}$/.test(label);
                const inCluster = clusterIds.has(`postal:${stop.id}`);
                const region = getRegionForStop(stop.postalCode, stop.formattedAddress);
                return (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => onFocusStop(stop)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[13px] transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      inCluster
                        ? 'bg-[#e76f51]/12 text-[#b8462a] ring-1 ring-[#e76f51]/30 font-semibold'
                        : 'bg-slate-900/[0.045] text-slate-700 hover:bg-slate-900/[0.09] font-medium'
                    } ${isNumeric ? 'font-mono tabular-nums' : 'max-w-[120px] truncate'}`}
                    title={`Focus ${label} (${region.label})`}
                  >
                    {inCluster ? (
                      <Check className="w-3 h-3 text-[#c24c30] shrink-0" />
                    ) : (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: region.color }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}

              {remainingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setListExpanded(true)}
                  className="px-2 py-1 rounded-lg text-[13px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                >
                  +{remainingCount}
                </button>
              )}
            </div>
          )}

          {unmatched.length > 0 && !listExpanded && (
            <div className="px-3.5 pb-2.5 -mt-1 flex items-center gap-1 text-xs text-red-600">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{unmatched.length} not found</span>
            </div>
          )}

          {/* Expandable Full Plotted List (Click row to jump, + button to toggle cluster) */}
          {listExpanded && (
            <div className="border-t border-slate-900/6 max-h-[42dvh] overflow-y-auto divide-y divide-slate-900/5">
              {activePlottedList && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50/90">
                  <span className="text-xs text-slate-600 truncate tabular-nums">
                    From <strong className="text-slate-800">{activePlottedList.name}</strong> ({stops.length}/{activePlottedList.entries.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => openSubsetPicker(activePlottedList)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#e76f51]/12 hover:bg-[#e76f51]/20 text-[#c24c30] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ListChecks className="w-3 h-3" />
                    <span>Pick stops</span>
                  </button>
                </div>
              )}
              {filteredStops.map((stop) => {
                const label = stopLabel(stop);
                const isNumeric = /^\d{6}$/.test(label);
                const inCluster = clusterIds.has(`postal:${stop.id}`);
                const region = getRegionForStop(stop.postalCode, stop.formattedAddress);
                return (
                  <div
                    key={stop.id}
                    className="flex items-center gap-2 px-3.5 py-2 hover:bg-slate-900/[0.03] transition-colors"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: inCluster ? '#e76f51' : region.color }}
                      title={region.label}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => onFocusStop(stop)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div
                        className={`text-sm font-semibold text-slate-900 truncate ${
                          isNumeric ? 'font-mono tabular-nums' : ''
                        }`}
                      >
                        {label}
                      </div>
                      <p className="text-xs text-slate-500 truncate">
                        {region.label} · {stop.formattedAddress}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleStopInCluster(stop)}
                      className={`h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                        inCluster
                          ? 'bg-[#e76f51] text-white hover:bg-[#cf5639]'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {inCluster ? 'In path' : '+ Add'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Spotlight-Style Expanded Input Panel */}
      {panelOpen && (
        <div className="pr-pop-in w-full bg-white/92 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.28)] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
            <span className="text-[15px] font-semibold text-slate-900 tracking-tight">
              Add Locations
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSample}
                className="text-[13px] font-semibold text-[#c24c30] hover:text-[#9f3b22] transition-colors cursor-pointer"
              >
                Sample
              </button>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg transition-colors cursor-pointer"
                aria-label="Close input panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mode Toggle: Single vs Bulk Paste vs Predefined Lists */}
          <div className="px-3.5 pb-2.5 flex items-center gap-2">
            <div className="flex-1 grid grid-cols-3 gap-0.5 p-0.5 bg-slate-900/[0.06] rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setPickingListId(null);
                  setInputMode('single');
                }}
                className={`py-1.5 text-xs font-semibold rounded-[10px] transition-all cursor-pointer ${
                  inputMode === 'single'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Single
              </button>
              <button
                type="button"
                onClick={() => {
                  setPickingListId(null);
                  setInputMode('bulk');
                }}
                className={`py-1.5 text-xs font-semibold rounded-[10px] transition-all cursor-pointer ${
                  inputMode === 'bulk'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bulk
              </button>
              <button
                type="button"
                onClick={() => setInputMode('lists')}
                className={`py-1.5 text-xs font-semibold rounded-[10px] transition-all cursor-pointer tabular-nums ${
                  inputMode === 'lists'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Lists{predefinedLists.length > 0 ? ` (${predefinedLists.length})` : ''}
              </button>
            </div>
            {inputMode !== 'lists' && (
              <button
                type="button"
                onClick={() => void handleClipboardButton()}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl bg-[#e76f51]/12 hover:bg-[#e76f51]/20 text-[#c24c30] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Paste from clipboard & extract postal codes"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Paste</span>
              </button>
            )}
          </div>

          {/* Primary Input: Single or Bulk Paste */}
          {entries.length < 100 && inputMode === 'single' && (
            <div className="px-3.5 pb-2.5">
              <div className="flex items-center gap-2 px-3 h-10 bg-slate-100/90 focus-within:bg-white rounded-xl ring-1 ring-slate-900/6 focus-within:ring-2 focus-within:ring-[#e76f51] transition-all">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={draftInputRef}
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleDraftKeyDown}
                  onPaste={handleDraftPaste}
                  placeholder="Postal code, address, or paste list..."
                  className="flex-1 min-w-0 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => commitDraft(draft)}
                  disabled={!draft.trim()}
                  title="Press Enter to add"
                  aria-label="Add to list"
                  className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-900 text-white disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer shrink-0"
                >
                  {draft.trim() ? (
                    <Plus className="w-3.5 h-3.5" />
                  ) : (
                    <CornerDownLeft className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
          )}

          {inputMode === 'bulk' && (
            <div className="px-3.5 pb-2.5 space-y-2">
              <textarea
                ref={bulkTextareaRef}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                rows={4}
                placeholder={'Paste WhatsApp, email, or Excel list:\nMdm Tan - Blk 287B Jurong East St 21 S(602287)\nMr Lim - 650309 (no chilli)\nBlk 310 Bukit Batok St 32'}
                className="w-full px-3 py-2 text-base leading-relaxed bg-slate-100/90 focus:bg-white rounded-xl ring-1 ring-slate-900/6 focus:outline-none focus:ring-2 focus:ring-[#e76f51] transition-all resize-none text-slate-900 placeholder:text-slate-400"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 truncate">
                  {bulkPreview
                    ? `Found ${formatExtractionSummary(bulkPreview)}`
                    : 'Auto-extracts 6-digit postal codes'}
                </span>
                <button
                  type="button"
                  disabled={!bulkPreview || bulkPreview.items.length === 0}
                  onClick={() => applyExtractedText(bulkText, true)}
                  className="px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-35 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                >
                  Extract & Add
                </button>
              </div>
            </div>
          )}

          {inputMode === 'lists' && pickingList && (
            <div className="px-3.5 pb-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPickingListId(null);
                    setPickerFilter('');
                  }}
                  className="inline-flex items-center gap-1 min-w-0 text-left text-sm font-semibold text-slate-900 hover:text-[#c24c30] transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  <span className="truncate">{pickingList.name}</span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPickedEntries(new Set(pickingList.entries))}
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06] transition-colors cursor-pointer"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickedEntries(new Set())}
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06] transition-colors cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>

              {pickingList.entries.length > 6 && (
                <div className="flex items-center gap-2 px-3 h-9 bg-slate-100/90 focus-within:bg-white rounded-xl ring-1 ring-slate-900/6 focus-within:ring-2 focus-within:ring-[#e76f51] transition-all">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={pickerFilter}
                    onChange={(e) => setPickerFilter(e.target.value)}
                    placeholder="Filter postal code or address..."
                    className="flex-1 min-w-0 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  />
                  {pickerFilter && (
                    <button
                      type="button"
                      onClick={() => setPickerFilter('')}
                      className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Clear filter"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <ul className="max-h-[34dvh] overflow-y-auto space-y-1">
                {visiblePickerEntries.map((val) => {
                  const checked = pickedEntries.has(val);
                  const region = getRegionForStop(val);
                  const isNumeric = /^\d{6}$/.test(val.trim());
                  return (
                    <li key={val}>
                      <button
                        type="button"
                        onClick={() => togglePickedEntry(val)}
                        aria-pressed={checked}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                          checked
                            ? 'bg-[#e76f51]/[0.08] hover:bg-[#e76f51]/[0.13]'
                            : 'bg-slate-50/70 hover:bg-slate-100/90 opacity-65'
                        }`}
                      >
                        <span
                          className={`flex items-center justify-center w-4.5 h-4.5 rounded-md ring-1 transition-colors shrink-0 ${
                            checked
                              ? 'bg-[#e76f51] ring-[#e76f51] text-white'
                              : 'bg-white ring-slate-300 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: region.color }}
                          aria-hidden="true"
                        />
                        <span
                          className={`flex-1 min-w-0 text-sm text-slate-900 truncate ${
                            isNumeric ? 'font-mono font-medium tabular-nums' : ''
                          }`}
                        >
                          {val}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {region.label}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {visiblePickerEntries.length === 0 && (
                  <li className="py-4 text-center text-xs text-slate-500">
                    No matches for "{pickerFilter}"
                  </li>
                )}
              </ul>

              <p className="text-[11px] text-slate-500">
                Only plots checked stops — your saved list stays unchanged.
              </p>
            </div>
          )}

          {inputMode === 'lists' && !pickingList && (
            <div className="px-3.5 pb-2.5 space-y-2.5">
              {entries.length > 0 && (
                <form onSubmit={handleSaveCurrentAsList} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={listNameDraft}
                    onChange={(e) => setListNameDraft(e.target.value)}
                    placeholder={
                      editingListId ? 'Update list name...' : 'Name current list (e.g. Mon AM)'
                    }
                    className="flex-1 min-w-0 px-3 h-9 text-base bg-slate-100/90 focus:bg-white rounded-xl ring-1 ring-slate-900/6 focus:outline-none focus:ring-2 focus:ring-[#e76f51] transition-all text-slate-900 placeholder:text-slate-400"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {editingListId ? 'Update' : `Save (${entries.length})`}
                  </button>
                </form>
              )}

              {predefinedLists.length === 0 ? (
                <div className="px-3 py-5 rounded-xl bg-slate-50/90 ring-1 ring-slate-900/5 text-center space-y-1.5">
                  <p className="text-xs font-medium text-slate-700">No postal lists yet</p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Add or paste postal codes in <strong>Single</strong> or <strong>Bulk</strong>, then tap <strong>Save as list</strong> to reuse anytime.
                  </p>
                </div>
              ) : (
                <ul className="max-h-[34dvh] overflow-y-auto space-y-2">
                  {predefinedLists.map((list) => (
                    <li
                      key={list.id}
                      className="px-3 py-2.5 rounded-xl bg-slate-50/90 ring-1 ring-slate-900/5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openSubsetPicker(list)}
                          className="min-w-0 flex-1 text-left cursor-pointer group"
                        >
                          <p className="text-sm font-semibold text-slate-900 group-hover:text-[#c24c30] transition-colors truncate">
                            {list.name}
                          </p>
                          <p className="text-xs text-slate-500 truncate tabular-nums">
                            {list.entries.length} {list.entries.length === 1 ? 'stop' : 'stops'} ·{' '}
                            {list.entries.slice(0, 3).join(', ')}
                            {list.entries.length > 3 ? '…' : ''}
                          </p>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleShareList(list)}
                            title="Share list link"
                            aria-label={`Share ${list.name}`}
                            className="p-1.5 text-slate-400 hover:text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditPredefinedList(list)}
                            title="Edit list"
                            aria-label={`Edit ${list.name}`}
                            className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-900/[0.06] rounded-lg transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (lastPlottedListId === list.id) setLastPlottedListId(null);
                              onDeletePredefinedList(list.id);
                            }}
                            title="Delete list"
                            aria-label={`Delete ${list.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openSubsetPicker(list)}
                          disabled={geocoding}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-white ring-1 ring-slate-900/10 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
                        >
                          <ListChecks className="w-3.5 h-3.5 text-[#c24c30]" />
                          <span>Pick stops</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUseAndPlotPredefinedList(list)}
                          disabled={geocoding}
                          className="flex-1 h-8 px-2.5 rounded-lg bg-[#e76f51] hover:bg-[#cf5639] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
                        >
                          Plot all ({list.entries.length})
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {pasteNotice && (
            <div className="mx-3.5 mb-2 px-2.5 py-1.5 rounded-lg bg-[#e76f51]/10 text-[#b8462a] text-xs font-medium">
              {pasteNotice}
            </div>
          )}

          {/* Added Items List (editable per-row + X remove) */}
          {entries.length > 0 && inputMode !== 'lists' && (
            <div className="px-2.5 pb-2 max-h-[34dvh] overflow-y-auto space-y-1">
              {entries.map((val, idx) => (
                <div
                  key={idx}
                  className="group flex items-center gap-2 px-2 py-1 rounded-xl hover:bg-slate-900/[0.035] transition-colors"
                >
                  <span className="w-5 text-center font-mono text-xs text-slate-400 tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <input
                    type="text"
                    value={val}
                    onChange={(e) => handleUpdateEntry(idx, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        draftInputRef.current?.focus();
                      }
                    }}
                    className={`flex-1 min-w-0 bg-transparent py-1 text-base text-slate-900 focus:outline-none ${
                      /^\d{6}$/.test(val.trim()) ? 'font-mono font-medium tabular-nums' : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveEntry(idx)}
                    className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer shrink-0"
                    aria-label={`Remove ${val || 'entry'}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {unmatched.length > 0 && (
            <div className="mx-3.5 mb-2.5 px-3 py-2 rounded-xl bg-red-50 text-xs text-red-700 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Not found: {unmatched.map((u) => u.postalCode).join(', ')}</span>
            </div>
          )}

          {/* Optional Inline Save as Predefined List */}
          {savingInlineOpen && entries.length > 0 && inputMode !== 'lists' && (
            <form
              onSubmit={handleSaveCurrentAsList}
              className="mx-3.5 mb-2.5 pt-2 border-t border-slate-900/6 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={listNameDraft}
                onChange={(e) => setListNameDraft(e.target.value)}
                placeholder="List name (e.g. Jurong AM)"
                autoFocus
                className="flex-1 min-w-0 px-3 h-9 text-base bg-slate-100/90 focus:bg-white rounded-xl ring-1 ring-slate-900/6 focus:outline-none focus:ring-2 focus:ring-[#e76f51] transition-all text-slate-900 placeholder:text-slate-400"
              />
              <button
                type="submit"
                className="h-9 px-3 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {editingListId ? 'Update' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => setSavingInlineOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Cancel saving list"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {/* Footer CTA */}
          {inputMode === 'lists' && pickingList ? (
            <div className="px-4 py-3 bg-slate-50/80 border-t border-slate-900/6 flex items-center justify-between gap-2">
              <span className="text-xs text-slate-600 font-medium tabular-nums whitespace-nowrap">
                {pickedOrderedEntries.length} of {pickingList.entries.length} selected
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPickingListId(null);
                    setPickerFilter('');
                  }}
                  className="px-3 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-900/[0.05] rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleUseAndPlotPredefinedList(
                      pickingList,
                      pickedOrderedEntries
                    )
                  }
                  disabled={geocoding || pickedOrderedEntries.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-sm font-semibold text-white bg-gradient-to-b from-[#e76f51] to-[#cf5639] rounded-xl shadow-[0_4px_12px_-2px_rgba(231,111,81,0.45)] hover:from-[#ec7f63] hover:to-[#cf5639] disabled:opacity-45 disabled:shadow-none transition-all cursor-pointer whitespace-nowrap"
                >
                  {geocoding ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Plotting...
                    </>
                  ) : (
                    `Plot selected (${pickedOrderedEntries.length})`
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="px-4 py-3 bg-slate-50/80 border-t border-slate-900/6 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  {totalDraftCount} {totalDraftCount === 1 ? 'location' : 'locations'}
                </span>
                {entries.length > 0 && inputMode !== 'lists' && !savingInlineOpen && (
                  <button
                    type="button"
                    onClick={() => setSavingInlineOpen(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    title="Save as reusable postal list"
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    <span>{editingListId ? 'Update list' : 'Save as list'}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {(entries.length > 0 || hasPlotted) && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="px-3 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-900/[0.05] rounded-xl transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSubmitPlot()}
                  disabled={geocoding || totalDraftCount === 0}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-sm font-semibold text-white bg-gradient-to-b from-[#e76f51] to-[#cf5639] rounded-xl shadow-[0_4px_12px_-2px_rgba(231,111,81,0.45)] hover:from-[#ec7f63] hover:to-[#cf5639] disabled:opacity-45 disabled:shadow-none transition-all cursor-pointer whitespace-nowrap"
                >
                  {geocoding ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Plotting...
                    </>
                  ) : (
                    'Plot'
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sleek Saved Routes Frosted Popover (Bookmark button is strictly for finished routes) */}
      {savedOpen && !panelOpen && (
        <div className="pr-pop-in w-full bg-white/95 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.26)] overflow-hidden text-sm">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-900/6">
            <div className="flex items-center gap-2 min-w-0">
              <Bookmark className="w-4 h-4 text-[#e76f51] shrink-0" />
              <span className="font-semibold text-slate-900 tracking-tight truncate">
                Saved Routes
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSavedOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg cursor-pointer"
              aria-label="Close saved routes"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {savedClusters.length === 0 ? (
            <p className="px-5 py-7 text-center text-[13px] text-slate-500 leading-relaxed">
              Tap pins on the map to build an ordered route, then tap <strong>Save route</strong> in the bottom tray to keep it here.
            </p>
          ) : (
            <ul className="max-h-[45dvh] overflow-y-auto divide-y divide-slate-900/5">
              {savedClusters.map((cluster) => (
                <li
                  key={cluster.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-900/[0.03] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">
                      {cluster.name}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {cluster.items.length} stop{cluster.items.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onLoadSavedCluster(cluster);
                        setSavedOpen(false);
                      }}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1 text-[13px] font-semibold text-[#b8462a] bg-[#e76f51]/12 hover:bg-[#e76f51]/22 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Open route
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShareSavedRoute(cluster)}
                      className="p-1.5 text-slate-400 hover:text-[#c24c30] hover:bg-[#e76f51]/10 rounded-lg transition-colors cursor-pointer"
                      title="Share route link"
                      aria-label={`Share ${cluster.name}`}
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSavedCluster(cluster.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                      aria-label={`Delete ${cluster.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
