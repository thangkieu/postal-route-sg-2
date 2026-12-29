import { useState } from 'react';
import { ArrowUpRight, BookmarkPlus, Trash2 } from 'lucide-react';
import { SavedRouteBatch, TRAVEL_MODE_OPTIONS } from '../types';

interface SavedBatchesViewProps {
  batches: SavedRouteBatch[];
  currentPostalCodes: string[];
  onSaveCurrent: (name: string) => void;
  onLoadBatch: (batch: SavedRouteBatch) => void;
  onDeleteBatch: (id: string) => void;
}

export function SavedBatchesView({
  batches,
  currentPostalCodes,
  onSaveCurrent,
  onLoadBatch,
  onDeleteBatch,
}: SavedBatchesViewProps) {
  const [name, setName] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentPostalCodes.length === 0) return;
    const trimmed =
      name.trim() ||
      `Route · ${currentPostalCodes.length} stops (${currentPostalCodes[0]})`;
    onSaveCurrent(trimmed);
    setName('');
  };

  return (
    <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8">
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-slate-900 tracking-tight">Saved Routes</h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Keep frequent postal code lists in this browser.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Route name (e.g. East Morning Run)"
            className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
          />
          <button
            type="submit"
            disabled={currentPostalCodes.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            Save Current
          </button>
        </form>
      </div>

      {batches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-16 text-center">
          <p className="text-sm font-medium text-slate-900">No saved routes yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Save your current postal codes above to reopen them anytime.
          </p>
        </div>
      ) : (
        <ul className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {batches.map((batch) => {
            const modeLabel =
              TRAVEL_MODE_OPTIONS.find((m) => m.key === batch.travelMode)?.label ??
              batch.travelMode;
            const previewCodes =
              batch.postalCodes.length > 4
                ? `${batch.postalCodes.slice(0, 4).join(', ')} +${batch.postalCodes.length - 4} more`
                : batch.postalCodes.join(', ');

            return (
              <li
                key={batch.id}
                className="group flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {batch.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    {batch.postalCodes.length} stops
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    {modeLabel}
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span className="font-mono">{previewCodes}</span>
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLoadBatch(batch)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Open
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteBatch(batch.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer opacity-70 group-hover:opacity-100"
                    aria-label={`Delete saved route ${batch.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
