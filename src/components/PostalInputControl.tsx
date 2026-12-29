import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  CornerDownLeft,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ClusterItem,
  PostalStop,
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
}: PostalInputControlProps) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [listExpanded, setListExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (panelOpen) {
      window.setTimeout(() => draftInputRef.current?.focus(), 40);
    }
  }, [panelOpen]);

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

  const splitPastedEntries = (raw: string): string[] =>
    raw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const commitDraft = (rawValue: string): string[] => {
    const parts = splitPastedEntries(rawValue);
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
  };

  const handleSubmitPlot = async () => {
    const merged = draft.trim().length > 0 ? commitDraft(draft) : entries;
    const cleaned = merged.map((e) => e.trim()).filter(Boolean).slice(0, 100);
    if (cleaned.length === 0) return;
    const ok = await onPlot(cleaned);
    if (ok) {
      setPanelOpen(false);
      setListExpanded(false);
    }
  };

  const handleClear = () => {
    setDraft('');
    setListExpanded(false);
    onClearAll();
  };

  const clusterIds = new Set(clusterItems.map((c) => c.id));
  const stopLabel = (s: PostalStop) =>
    /^\d{6}$/.test(s.postalCode) ? s.postalCode : s.query || s.formattedAddress;

  const previewStops = stops.slice(0, 3);
  const remainingCount = Math.max(0, stops.length - 3);
  const hasPlotted = stops.length > 0;
  const totalDraftCount = entries.filter((e) => e.trim()).length + (draft.trim() ? 1 : 0);

  return (
    <div
      ref={containerRef}
      className="absolute top-3.5 left-3.5 z-[500] flex flex-col items-start gap-2.5 max-w-[calc(100vw-116px)] sm:max-w-[360px]"
    >
      {/* Initial Sleek Spotlight Command Bar */}
      {!panelOpen && !hasPlotted && (
        <div className="flex items-center h-11 p-1 bg-white/88 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/8 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)]">
          <button
            type="button"
            onClick={() => {
              setSavedOpen(false);
              setPanelOpen(true);
            }}
            className="flex items-center gap-2.5 h-full pl-3 pr-3.5 text-[13px] font-medium text-slate-700 hover:text-slate-950 rounded-xl hover:bg-slate-900/[0.04] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Search className="w-4 h-4 text-[#e76f51] shrink-0" />
            <span>Postal codes or address</span>
          </button>

          <span className="h-5 w-px bg-slate-200/90 mx-0.5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setSavedOpen((prev) => !prev)}
            aria-expanded={savedOpen}
            className={`inline-flex items-center gap-1.5 h-full px-3 text-xs font-medium rounded-xl transition-colors cursor-pointer whitespace-nowrap ${
              savedOpen
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-950 hover:bg-slate-900/[0.04]'
            }`}
            title="Saved lists"
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Saved</span>
            {savedClusters.length > 0 && (
              <span className="font-mono text-[10px] opacity-75 tabular-nums">
                {savedClusters.length}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Plotted State: Sleek Frosted Glass Dock (no bland bullet box) */}
      {!panelOpen && hasPlotted && (
        <div className="pr-pop-in w-[288px] sm:w-[324px] max-w-[calc(100vw-116px)] bg-white/88 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/8 shadow-[0_14px_36px_-10px_rgba(15,23,42,0.2)] overflow-hidden">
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
              <span className="flex items-center justify-center w-6 h-6 rounded-lg bg-gradient-to-br from-[#e76f51] to-[#cf5639] text-white shadow-sm shrink-0">
                <MapPin className="w-3.5 h-3.5" />
              </span>
              <span className="text-[13px] font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {stops.length} {stops.length === 1 ? 'pin' : 'pins'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 transition-transform ${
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
                className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-900/[0.06] rounded-lg transition-colors cursor-pointer"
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
                title="Saved lists"
                aria-label="Saved lists"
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
                onClick={handleClear}
                title="Clear all"
                aria-label="Clear all"
                className="inline-flex items-center justify-center h-7 w-7 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Clickable First-3 Compact Strip */}
          {!listExpanded && (
            <div className="flex items-center gap-1.5 px-3 pb-2.5 overflow-x-auto no-scrollbar">
              {previewStops.map((stop) => {
                const label = stopLabel(stop);
                const isNumeric = /^\d{6}$/.test(label);
                const inCluster = clusterIds.has(`postal:${stop.id}`);
                return (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => onFocusStop(stop)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      inCluster
                        ? 'bg-[#e76f51]/12 text-[#b8462a] ring-1 ring-[#e76f51]/30 font-semibold'
                        : 'bg-slate-900/[0.045] text-slate-700 hover:bg-slate-900/[0.09] font-medium'
                    } ${isNumeric ? 'font-mono tabular-nums' : 'max-w-[110px] truncate'}`}
                    title={`Focus ${label}`}
                  >
                    {inCluster && <Check className="w-2.5 h-2.5 text-[#c24c30] shrink-0" />}
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}

              {remainingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setListExpanded(true)}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                >
                  +{remainingCount}
                </button>
              )}
            </div>
          )}

          {unmatched.length > 0 && !listExpanded && (
            <div className="px-3.5 pb-2.5 -mt-1 flex items-center gap-1 text-[11px] text-red-600">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{unmatched.length} not found</span>
            </div>
          )}

          {/* Expandable Full Plotted List (Click row to jump, + button to toggle cluster) */}
          {listExpanded && (
            <div className="border-t border-slate-900/6 max-h-[42dvh] overflow-y-auto divide-y divide-slate-900/5">
              {stops.map((stop) => {
                const label = stopLabel(stop);
                const isNumeric = /^\d{6}$/.test(label);
                const inCluster = clusterIds.has(`postal:${stop.id}`);
                return (
                  <div
                    key={stop.id}
                    className="flex items-center gap-2 px-3.5 py-2 hover:bg-slate-900/[0.03] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onFocusStop(stop)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div
                        className={`text-xs font-semibold text-slate-900 truncate ${
                          isNumeric ? 'font-mono tabular-nums' : ''
                        }`}
                      >
                        {label}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {stop.formattedAddress}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleStopInCluster(stop)}
                      className={`h-6 px-2 rounded-md text-[10px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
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
        <div className="pr-pop-in w-[320px] sm:w-[348px] max-w-[calc(100vw-28px)] bg-white/92 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.28)] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
            <span className="text-[13px] font-semibold text-slate-900 tracking-tight">
              Add Locations
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSample}
                className="text-[11px] font-semibold text-[#c24c30] hover:text-[#9f3b22] transition-colors cursor-pointer"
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

          {/* Primary Top Input Row */}
          {entries.length < 100 && (
            <div className="px-3.5 pb-2.5">
              <div className="flex items-center gap-2 px-3 h-10 bg-slate-100/90 focus-within:bg-white rounded-xl ring-1 ring-slate-900/6 focus-within:ring-2 focus-within:ring-[#e76f51] transition-all">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={draftInputRef}
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleDraftKeyDown}
                  placeholder="Postal code or address..."
                  className="flex-1 min-w-0 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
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

          {/* Added Items List (editable per-row + X remove) */}
          {entries.length > 0 && (
            <div className="px-2.5 pb-2 max-h-[34dvh] overflow-y-auto space-y-1">
              {entries.map((val, idx) => (
                <div
                  key={idx}
                  className="group flex items-center gap-2 px-2 py-1 rounded-xl hover:bg-slate-900/[0.035] transition-colors"
                >
                  <span className="w-5 text-center font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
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
                    className={`flex-1 min-w-0 bg-transparent py-1 text-xs text-slate-900 focus:outline-none ${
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
            <div className="mx-3.5 mb-2.5 px-2.5 py-2 rounded-xl bg-red-50 text-[11px] text-red-700 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Not found: {unmatched.map((u) => u.postalCode).join(', ')}</span>
            </div>
          )}

          {/* Footer CTA */}
          <div className="px-3.5 py-3 bg-slate-50/80 border-t border-slate-900/6 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 tabular-nums">
              {totalDraftCount} {totalDraftCount === 1 ? 'location' : 'locations'}
            </span>
            <div className="flex items-center gap-1.5">
              {(entries.length > 0 || hasPlotted) && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-900/[0.05] rounded-xl transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSubmitPlot()}
                disabled={geocoding || totalDraftCount === 0}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-gradient-to-b from-[#e76f51] to-[#cf5639] rounded-xl shadow-[0_4px_12px_-2px_rgba(231,111,81,0.45)] hover:from-[#ec7f63] hover:to-[#cf5639] disabled:opacity-45 disabled:shadow-none transition-all cursor-pointer whitespace-nowrap"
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
        </div>
      )}

      {/* Sleek Saved Lists Frosted Popover */}
      {savedOpen && !panelOpen && (
        <div className="pr-pop-in w-[304px] sm:w-[324px] max-w-[calc(100vw-28px)] bg-white/92 backdrop-blur-xl rounded-2xl ring-1 ring-slate-900/10 shadow-[0_24px_54px_-12px_rgba(15,23,42,0.26)] overflow-hidden text-xs">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-900/6">
            <span className="font-semibold text-slate-900 tracking-tight">Saved Lists</span>
            <button
              type="button"
              onClick={() => setSavedOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg cursor-pointer"
              aria-label="Close saved lists"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {savedClusters.length === 0 ? (
            <p className="px-5 py-7 text-center text-[11px] text-slate-500 leading-relaxed">
              Select pins, MRT stations, or bus stops on the map and tap Save to access them anytime.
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
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {cluster.items.length} item{cluster.items.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onLoadSavedCluster(cluster);
                        setSavedOpen(false);
                      }}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1 text-[11px] font-semibold text-[#b8462a] bg-[#e76f51]/12 hover:bg-[#e76f51]/22 rounded-lg transition-colors cursor-pointer"
                    >
                      Open
                      <ArrowUpRight className="w-3 h-3" />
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
