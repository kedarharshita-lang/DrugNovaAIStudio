/**
 * Disease query & workflow launch hero panel.
 *
 * Styled with a multi-stop capsule-nova gradient (#082F49 -> #0E7490 -> #0284C7)
 * and a subtle warm amber (#F59E0B) radial glow on the right, pairing crisp
 * light editorial copy on the left with a high-contrast white search/control card
 * on the right. Pre-filled with Sickle Cell Anemia (MONDO_0011382 / EFO_0700066).
 */

import { useEffect, useRef, useState } from 'react';
import { Loader2, Play, RotateCcw, Search, Square } from 'lucide-react';
import {
  searchDiseasesApi,
  type DiseasePresetOption,
} from '../services/apiClient.ts';
import type { DiseaseSearchOption } from '../../shared/types.ts';

interface DiseaseSearchPanelProps {
  diseaseName: string;
  primaryId: string;
  efoId: string;
  mondoId: string;
  maxTargets: number;
  maxCandidates: number;
  presets: DiseasePresetOption[];
  isRunning: boolean;
  onSelectDisease: (selection: {
    diseaseName: string;
    primaryId: string;
    efoId?: string;
    mondoId?: string;
  }) => void;
  onChangeDiseaseName: (name: string) => void;
  onChangeMaxTargets: (count: number) => void;
  onChangeMaxCandidates: (count: number) => void;
  onRunAnalysis: () => void;
  onStopAnalysis: () => void;
  onResetDefault: () => void;
}

export function DiseaseSearchPanel({
  diseaseName,
  primaryId,
  efoId,
  mondoId,
  maxTargets,
  maxCandidates,
  presets,
  isRunning,
  onSelectDisease,
  onChangeDiseaseName,
  onChangeMaxTargets,
  onChangeMaxCandidates,
  onRunAnalysis,
  onStopAnalysis,
  onResetDefault,
}: DiseaseSearchPanelProps) {
  const [suggestions, setSuggestions] = useState<DiseaseSearchOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return;
    const trimmed = diseaseName.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const hits = await searchDiseasesApi(trimmed, controller.signal);
        setSuggestions(hits);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setSearchError(
            err instanceof Error
              ? err.message
              : 'Unable to search Open Targets.'
          );
        }
      } finally {
        setIsSearching(false);
      }
    }, 320);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [diseaseName, dropdownOpen]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDropdownOpen(false);
    if (!isRunning && diseaseName.trim().length >= 2) {
      onRunAnalysis();
    }
  };

  return (
    <section
      id="analysis-workspace"
      className="relative overflow-hidden border-b border-sky-900/30 bg-gradient-to-br from-[#082F49] via-[#0E7490] to-[#0284C7]"
    >
      {/* Subtle warm amber radial glow echoing the capsule-nova spark on the right */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_52%_72%_at_86%_28%,rgba(245,158,11,0.28)_0%,rgba(245,158,11,0.10)_42%,transparent_75%)]"
      />
      {/* Deep slate vignette on bottom-left for consistent WCAG AAA contrast on hero prose */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_12%_85%,rgba(8,47,73,0.55)_0%,transparent_70%)]"
      />

      <div className="relative mx-auto max-w-[1360px] px-6 py-9 lg:py-11">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          {/* Left editorial introduction — crisp light typography */}
          <div className="lg:col-span-5 space-y-3.5">
            <p className="text-xs font-semibold tracking-wide text-amber-300">
              Evidence-Grounded Translational Repurposing
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl lg:text-[2rem] lg:leading-[1.18] [text-wrap:balance]">
              Traceable disease-to-target-to-drug analysis
            </h1>
            <p className="text-sm leading-relaxed text-sky-100/95 max-w-prose">
              DrugNova coordinates four sequential research stages across Open
              Targets, ChEMBL, and PubMed, then applies Gemini strictly to
              interpret retrieved records—clearly separating established
              drug-target mechanisms from unvalidated repurposing hypotheses.
            </p>
            <div className="pt-1 text-xs font-medium text-cyan-200/90 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>Open Targets GraphQL</span>
              <span aria-hidden="true" className="text-sky-300/60">
                ·
              </span>
              <span>ChEMBL REST API</span>
              <span aria-hidden="true" className="text-sky-300/60">
                ·
              </span>
              <span>PubMed E-utilities</span>
              <span aria-hidden="true" className="text-sky-300/60">
                ·
              </span>
              <span>Gemini Synthesis</span>
            </div>
          </div>

          {/* Right high-contrast white search & control card */}
          <form
            onSubmit={handleFormSubmit}
            className="lg:col-span-7 rounded-2xl border border-white/25 bg-white p-5 sm:p-6 shadow-xl shadow-slate-950/20 space-y-5"
          >
            <div ref={containerRef} className="relative space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label
                  htmlFor="disease-input"
                  className="text-sm font-semibold text-slate-900"
                >
                  Target Disease or Condition
                </label>
                <div className="text-xs font-mono text-slate-500 truncate">
                  {mondoId && <span>{mondoId}</span>}
                  {mondoId && efoId && efoId !== mondoId && (
                    <span className="mx-1.5 text-slate-300">/</span>
                  )}
                  {efoId && efoId !== mondoId && <span>{efoId}</span>}
                  {!mondoId && !efoId && primaryId && <span>{primaryId}</span>}
                  {!mondoId && !efoId && !primaryId && (
                    <span>Auto-resolve via Open Targets</span>
                  )}
                </div>
              </div>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="disease-input"
                  type="text"
                  value={diseaseName}
                  disabled={isRunning}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    onChangeDiseaseName(e.target.value);
                    setDropdownOpen(true);
                  }}
                  placeholder="Enter a disease name (e.g., Sickle Cell Anemia)..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-600 focus:outline-none focus:ring-2 focus:ring-cyan-600/20 disabled:bg-slate-100 disabled:text-slate-500"
                  autoComplete="off"
                />
                {isSearching && (
                  <Loader2
                    className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400"
                    aria-hidden="true"
                  />
                )}
              </div>

              {/* Open Targets autocomplete dropdown */}
              {dropdownOpen &&
                (suggestions.length > 0 || searchError) && (
                  <div
                    role="listbox"
                    aria-label="Open Targets disease matches"
                    className="absolute left-0 right-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg"
                  >
                    {searchError ? (
                      <div className="px-4 py-3 text-xs text-rose-700">
                        {searchError}
                      </div>
                    ) : (
                      suggestions.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            onSelectDisease({
                              diseaseName: option.name,
                              primaryId: option.id,
                              efoId: option.id.startsWith('EFO_')
                                ? option.id
                                : undefined,
                              mondoId: option.id.startsWith('MONDO_')
                                ? option.id
                                : undefined,
                            });
                            setDropdownOpen(false);
                          }}
                          className="flex w-full flex-col items-start gap-0.5 border-b border-slate-100 px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-slate-50 cursor-pointer"
                        >
                          <div className="flex w-full items-center justify-between gap-3">
                            <span className="text-sm font-medium text-slate-900">
                              {option.name}
                            </span>
                            <span className="font-mono text-xs text-slate-500 shrink-0">
                              {option.id}
                            </span>
                          </div>
                          {option.description && (
                            <p className="line-clamp-1 text-xs text-slate-500">
                              {option.description}
                            </p>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}

              {/* Curated preset quick-selectors */}
              {presets.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-500">
                  <span className="font-medium text-slate-600">
                    Reference studies:
                  </span>
                  {presets.map((preset) => {
                    const isActive =
                      preset.primaryId === primaryId ||
                      preset.name.toLowerCase() ===
                        diseaseName.trim().toLowerCase();
                    return (
                      <button
                        key={preset.primaryId}
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          onSelectDisease({
                            diseaseName: preset.name,
                            primaryId: preset.primaryId,
                            efoId: preset.efoId,
                            mondoId: preset.mondoId,
                          });
                          setDropdownOpen(false);
                        }}
                        className={`transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed ${
                          isActive
                            ? 'font-semibold text-sky-800 underline underline-offset-4'
                            : 'text-slate-600 hover:text-slate-900 hover:underline underline-offset-4'
                        }`}
                      >
                        {preset.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Scope controls + Primary CTA */}
            <div className="flex flex-col gap-4 border-t border-slate-200 pt-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-wrap items-center gap-5">
                <div className="space-y-1">
                  <label
                    htmlFor="max-targets"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Open Targets depth
                  </label>
                  <select
                    id="max-targets"
                    value={maxTargets}
                    disabled={isRunning}
                    onChange={(e) => onChangeMaxTargets(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-cyan-600 focus:outline-none disabled:bg-slate-100"
                  >
                    <option value={8}>Top 8 targets</option>
                    <option value={12}>Top 12 targets</option>
                    <option value={16}>Top 16 targets</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="max-candidates"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Candidate audit limit
                  </label>
                  <select
                    id="max-candidates"
                    value={maxCandidates}
                    disabled={isRunning}
                    onChange={(e) =>
                      onChangeMaxCandidates(Number(e.target.value))
                    }
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-cyan-600 focus:outline-none disabled:bg-slate-100"
                  >
                    <option value={6}>Up to 6 drugs</option>
                    <option value={8}>Up to 8 drugs</option>
                    <option value={12}>Up to 12 drugs</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={onResetDefault}
                  title="Reset to Sickle Cell Anemia demo"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset</span>
                </button>
                {isRunning ? (
                  <button
                    type="button"
                    onClick={onStopAnalysis}
                    className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Square
                      className="h-3.5 w-3.5 fill-current"
                      aria-hidden="true"
                    />
                    <span>Stop Analysis</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={diseaseName.trim().length < 2}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#082F49] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0E7490] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play
                      className="h-3.5 w-3.5 fill-current text-amber-400"
                      aria-hidden="true"
                    />
                    <span>Run Multi-Agent Analysis</span>
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
