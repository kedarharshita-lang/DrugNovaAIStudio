/**
 * Top navigation header following the 3-zone Top Bar Contract.
 * Features the capsule-nova DrugNova SVG mark (cyan/teal, amber spark, deep slate),
 * six dedicated Open Targets-style screen tabs with a soft cyan active pill indicator,
 * and a subtle 2px cyan-to-amber bottom accent line.
 */

import { Download, Play, Printer, Square } from 'lucide-react';

export type AppViewId =
  | 'workspace'
  | 'workflow'
  | 'candidates'
  | 'targets'
  | 'network'
  | 'provenance';

interface HeaderCounts {
  candidates?: number;
  targets?: number;
  audits?: number;
}

interface HeaderProps {
  isRunning: boolean;
  hasReport: boolean;
  activeView: AppViewId;
  counts?: HeaderCounts;
  onRunAnalysis: () => void;
  onStopAnalysis: () => void;
  onSelectView: (view: AppViewId) => void;
  onExportJson?: () => void;
  onPrintPdf?: () => void;
}

function DrugNovaMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient
          id="drugnova-capsule-cyan"
          x1="4"
          y1="23"
          x2="16"
          y2="12"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0EA5E9" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
        <linearGradient
          id="drugnova-spark-amber"
          x1="17"
          y1="3"
          x2="25"
          y2="11"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      {/* Angled two-tone capsule body rotated -42deg around center */}
      <g transform="rotate(-42 13 15)">
        {/* Left / lower half: cyan-to-teal */}
        <path
          d="M5.5 11.25H13V18.75H5.5C3.42893 18.75 1.75 17.0711 1.75 15C1.75 12.9289 3.42893 11.25 5.5 11.25Z"
          fill="url(#drugnova-capsule-cyan)"
        />
        {/* Right / upper half: deep slate */}
        <path
          d="M13 11.25H19.5C21.5711 11.25 23.25 12.9289 23.25 15C23.25 17.0711 21.5711 18.75 19.5 18.75H13V11.25Z"
          fill="#0F172A"
        />
        {/* Crisp seam divider */}
        <line
          x1="13"
          y1="11.25"
          x2="13"
          y2="18.75"
          stroke="#FFFFFF"
          strokeWidth="0.9"
          strokeOpacity="0.85"
        />
        {/* Subtle specular highlight on cyan capsule half */}
        <path
          d="M5.6 13.15H10.8"
          stroke="#FFFFFF"
          strokeWidth="1.15"
          strokeLinecap="round"
          strokeOpacity="0.65"
        />
      </g>

      {/* Amber/gold nova 4-point starburst spark accent */}
      <path
        d="M21.2 2.4L22.25 5.75L25.6 6.8L22.25 7.85L21.2 11.2L20.15 7.85L16.8 6.8L20.15 5.75L21.2 2.4Z"
        fill="url(#drugnova-spark-amber)"
      />
      {/* Secondary golden spark glint */}
      <circle cx="24.9" cy="11.4" r="1.15" fill="#F59E0B" />
    </svg>
  );
}

const NAV_ITEMS: Array<{
  id: AppViewId;
  label: string;
}> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'candidates', label: 'Candidates' },
  { id: 'targets', label: 'Targets & Pathways' },
  { id: 'network', label: 'Network' },
  { id: 'provenance', label: 'Provenance' },
];

export function Header({
  isRunning,
  hasReport,
  activeView,
  counts,
  onRunAnalysis,
  onStopAnalysis,
  onSelectView,
  onExportJson,
  onPrintPdf,
}: HeaderProps) {
  const getCount = (id: AppViewId): number | undefined => {
    if (!counts) return undefined;
    if (id === 'candidates') return counts.candidates;
    if (id === 'targets') return counts.targets;
    if (id === 'provenance') return counts.audits;
    return undefined;
  };

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs">
      <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-4 px-6 py-3">
        {/* Zone 1: Capsule-Nova SVG brand mark + dual-tone wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('workspace')}
          className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600"
        >
          <DrugNovaMark />
          <span className="inline-flex items-baseline">
            <span className="bg-gradient-to-r from-[#0EA5E9] to-[#06B6D4] bg-clip-text text-transparent">
              Drug
            </span>
            <span className="text-[#0F172A]">Nova</span>
          </span>
        </button>

        {/* Zone 2: 6 focused screen tabs with soft cyan active pill */}
        <nav
          aria-label="Primary views"
          className="hidden xl:flex items-center gap-1 text-[13px] font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            const count = getCount(item.id);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600 ${
                  isActive
                    ? 'bg-cyan-50 text-sky-900 ring-1 ring-cyan-200/90 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span>{item.label}</span>
                {count !== undefined && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isActive ? 'text-cyan-700' : 'text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Report export actions (when available) + Primary Run Analysis action */}
        <div className="flex items-center gap-2 shrink-0">
          {hasReport && onExportJson && (
            <button
              type="button"
              onClick={onExportJson}
              title="Export full reproducible JSON bundle (drugnova.run.v2)"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:border-cyan-300 hover:text-[#0E7490] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
          )}

          {hasReport && onPrintPdf && (
            <button
              type="button"
              onClick={onPrintPdf}
              title="Print or save research report as PDF"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:border-cyan-300 hover:text-[#0E7490] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print / PDF</span>
            </button>
          )}

          {isRunning ? (
            <button
              type="button"
              onClick={onStopAnalysis}
              title="Stop the active multi-agent analysis"
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3.5 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square
                className="h-3.5 w-3.5 fill-current"
                aria-hidden="true"
              />
              <span>Stop Analysis</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunAnalysis}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-[#0E7490] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play
                className="h-3.5 w-3.5 fill-current text-amber-400"
                aria-hidden="true"
              />
              <span>Run Analysis</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact scrollable nav strip on mobile/tablet (< xl) */}
      <nav
        aria-label="Compact view navigation"
        className="flex xl:hidden items-center gap-1.5 overflow-x-auto border-t border-slate-100 px-6 py-2 text-xs font-medium"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          const count = getCount(item.id);

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-cyan-50 text-sky-900 ring-1 ring-cyan-200/90 font-semibold'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span>{item.label}</span>
              {count !== undefined && (
                <span className="font-mono text-[10px] tabular-nums opacity-75">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Subtle 2px cyan-to-amber bottom accent line */}
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-[#0EA5E9] via-[#06B6D4] to-[#F59E0B] opacity-85"
      />
    </header>
  );
}
