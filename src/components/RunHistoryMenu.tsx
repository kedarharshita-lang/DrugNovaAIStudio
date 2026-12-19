/**
 * Compact Analysis History dropdown popover (P2.3).
 *
 * Lists previously completed DrugNova runs persisted in localStorage so
 * switching between diseases (e.g., Sickle Cell Anemia, Breast Carcinoma)
 * is instant with zero external API calls.
 */

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock, Trash2 } from 'lucide-react';
import type { SavedRunSummary } from '../services/reportPersistence.ts';

interface RunHistoryMenuProps {
  history: SavedRunSummary[];
  activeRunId?: string | null;
  onSelectRun: (summary: SavedRunSummary) => void;
  onDeleteRun: (storageKey: string) => void;
  onClearHistory: () => void;
  align?: 'left' | 'right';
}

function formatShortTimestamp(iso: string): string {
  try {
    const date = new Date(iso);
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function RunHistoryMenu({
  history,
  activeRunId,
  onSelectRun,
  onDeleteRun,
  onClearHistory,
  align = 'right',
}: RunHistoryMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block print-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-cyan-300 hover:text-sky-900 transition-colors whitespace-nowrap cursor-pointer"
      >
        <Clock className="h-3.5 w-3.5 text-[#0E7490]" aria-hidden="true" />
        <span>History</span>
        <span className="rounded-full bg-slate-100 px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-slate-600 tabular-nums">
          {history.length}
        </span>
        <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Saved analysis history"
          className={`absolute z-40 mt-2 w-[340px] max-w-[calc(100vw-2.5rem)] rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
            <span className="text-xs font-semibold text-slate-800">
              Saved Runs (Local Cache)
            </span>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearHistory();
                  setOpen(false);
                }}
                className="text-[11px] font-medium text-slate-500 hover:text-rose-700 cursor-pointer"
              >
                Clear all
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No saved runs yet. Completed analyses are cached automatically for
              instant switching.
            </div>
          ) : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {history.map((item) => {
                const isActive = item.runId === activeRunId;
                return (
                  <li
                    key={item.storageKey}
                    className={`flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                      isActive ? 'bg-cyan-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectRun(item);
                        setOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-xs font-semibold text-slate-900 truncate">
                          {item.diseaseName}
                        </span>
                        {isActive && (
                          <span className="rounded-full bg-cyan-100 px-1.5 py-0.2 text-[9.5px] font-semibold text-[#0E7490] shrink-0">
                            Loaded
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-slate-500 tabular-nums">
                        <span className="text-[#0E7490] font-medium">
                          {item.diseaseId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShortTimestamp(item.generatedAt)}</span>
                      </div>
                      <p className="font-mono text-[10.5px] text-slate-500 tabular-nums">
                        {item.targetCount} targets · {item.candidateCount} drugs
                        · {item.edgeCount} edges
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteRun(item.storageKey);
                      }}
                      aria-label={`Remove ${item.diseaseName} run from history`}
                      className="mt-0.5 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700 cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
