/**
 * Executive Summary Panel compiled by the Program Lead Agent.
 *
 * Strictly separates Retrieved Biological Facts (Open Targets, ChEMBL, PubMed)
 * from Gemini-generated interpretation so users always know what is empirical
 * database output versus AI synthesis.
 */

import { AlertTriangle, ExternalLink } from 'lucide-react';
import type { AnalysisReport } from '../../shared/types.ts';

interface ExecutiveSummaryPanelProps {
  report: AnalysisReport;
}

export function ExecutiveSummaryPanel({ report }: ExecutiveSummaryPanelProps) {
  const { disease, targets, candidates, executiveSummary } = report;

  const repurposingCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Repurposing Candidate'
  ).length;
  const precedentCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Existing Clinical Precedent'
  ).length;
  const totalPmids = candidates.reduce(
    (sum, c) => sum + c.literature.retrievedReferences.length,
    0
  );

  return (
    <div className="space-y-6">
      {/* Disease Verification Header + Factual KPI Strip */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-slate-500">
                <span>{disease.primaryId}</span>
                {disease.efoId && disease.efoId !== disease.primaryId && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span>{disease.efoId}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <a
                  href={disease.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-sans font-medium text-sky-800 hover:underline underline-offset-2"
                >
                  <span>Open Targets Disease Profile</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
              <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                {disease.requestedName}
                {disease.resolvedName.toLowerCase() !==
                  disease.requestedName.toLowerCase() && (
                  <span className="ml-2 text-base font-normal text-slate-500">
                    ({disease.resolvedName})
                  </span>
                )}
              </h2>
              <p className="max-w-4xl text-sm leading-relaxed text-slate-600">
                {disease.description}
              </p>
            </div>
          </div>

          <p className="mt-3 text-xs text-slate-500">
            {disease.verificationNote}
          </p>
        </div>

        {/* 4-column Factual Metrics Row (Tabular numerals, no arbitrary scores) */}
        <div className="grid grid-cols-2 divide-y divide-slate-200 sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
          <div className="p-4 sm:px-6">
            <p className="text-xs font-medium text-slate-500">
              Open Targets Associations
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {disease.totalAssociatedTargets.toLocaleString()}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Top {targets.length} evaluated
            </p>
          </div>

          <div className="p-4 sm:px-6">
            <p className="text-xs font-medium text-slate-500">
              Repurposing Candidates
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {repurposingCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              ChEMBL target-linked drugs
            </p>
          </div>

          <div className="p-4 sm:px-6">
            <p className="text-xs font-medium text-slate-500">
              Clinical Precedent Benchmarks
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {precedentCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Prior indication in disease
            </p>
          </div>

          <div className="p-4 sm:px-6">
            <p className="text-xs font-medium text-slate-500">
              Traceable PubMed PMIDs
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {totalPmids}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Verified NCBI E-utilities links
            </p>
          </div>
        </div>
      </div>

      {/* Explicit 2-Column Separation: Retrieved Facts vs. Gemini Interpretation */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-stretch">
        {/* Column 1: Strictly Factual Retrieved Data Summary */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="mb-3 flex items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Retrieved Biological Evidence
            </h3>
            <span className="text-xs text-slate-500">
              Open Targets · ChEMBL · PubMed
            </span>
          </div>

          <ul className="space-y-3 text-sm leading-relaxed text-slate-700">
            {executiveSummary.retrievedFactsSummary.map((fact, idx) => (
              <li key={idx} className="flex gap-2.5">
                <span className="font-mono text-xs text-slate-400 pt-1 shrink-0 tabular-nums">
                  0{idx + 1}.
                </span>
                <span>{fact}</span>
              </li>
            ))}
          </ul>

          <p className="mt-auto pt-4 text-xs text-slate-500 border-t border-slate-100">
            Every gene symbol, ChEMBL compound ID, mechanism of action, and
            PMID below was retrieved directly from public biomedical APIs during
            this run.
          </p>
        </div>

        {/* Column 2: Clearly Labeled Gemini Interpretation */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/80 p-5 sm:p-6">
          <div className="mb-3 flex items-baseline justify-between gap-2 border-b border-slate-200/80 pb-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Gemini Evidence Interpretation
            </h3>
            <span className="text-xs text-sky-800 font-medium">
              AI Synthesis · Non-Empirical
            </span>
          </div>

          {executiveSummary.geminiStatus === 'completed' &&
          executiveSummary.geminiOverview ? (
            <div className="space-y-4 text-sm leading-relaxed text-slate-700">
              <p>{executiveSummary.geminiOverview}</p>

              {executiveSummary.geminiScientificCaveats.length > 0 && (
                <div className="space-y-2 border-t border-slate-200/80 pt-3">
                  <h4 className="text-xs font-semibold text-slate-800">
                    Key Translational Caveats Identified
                  </h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-slate-600">
                    {executiveSummary.geminiScientificCaveats.map(
                      (caveat, idx) => (
                        <li key={idx} className="flex gap-2">
                          <span className="text-slate-400" aria-hidden="true">
                            —
                          </span>
                          <span>{caveat}</span>
                        </li>
                      )
                    )}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-2.5 text-sm text-amber-800">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-medium">
                  Gemini interpretation is unavailable for this run.
                </p>
                <p className="text-xs leading-relaxed text-slate-600">
                  {executiveSummary.geminiError ||
                    'Retrieved Open Targets, ChEMBL, and PubMed evidence is shown directly without AI synthesis.'}
                </p>
              </div>
            </div>
          )}

          <p className="mt-auto pt-4 text-xs text-slate-500 border-t border-slate-200/80">
            Interpretation generated by Gemini solely from retrieved records. It
            is intended for hypothesis generation and does not constitute
            clinical or therapeutic validation.
          </p>
        </div>
      </div>
    </div>
  );
}
