/**
 * Top navigation header following the 3-zone Top Bar Contract.
 */

import { Loader2, Play } from 'lucide-react';

interface HeaderProps {
  isRunning: boolean;
  hasReport: boolean;
  onRunAnalysis: () => void;
  onNavigateSection: (sectionId: string) => void;
}

export function Header({
  isRunning,
  hasReport,
  onRunAnalysis,
  onNavigateSection,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
      <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-6 py-3.5">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#analysis-workspace"
          onClick={(e) => {
            e.preventDefault();
            onNavigateSection('analysis-workspace');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-700"
        >
          DrugNova
        </a>

        {/* Zone 2: 4 concise single-line text navigation links */}
        <nav
          aria-label="Primary sections"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          <button
            type="button"
            onClick={() => onNavigateSection('analysis-workspace')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Workspace
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('workflow-stages')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Workflow
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('results-section')}
            disabled={!hasReport}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
          >
            Candidates
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('provenance-section')}
            disabled={!hasReport}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
          >
            Provenance
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onRunAnalysis}
            disabled={isRunning}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Analyzing...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Run Analysis</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
