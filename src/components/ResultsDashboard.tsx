/**
 * Results Dashboard aggregating Executive Summary, Candidate Drug Repurposing
 * cards with interactive filters, Open Targets Target Landscape, and Data
 * Provenance / Audit trail.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { AnalysisReport, EvidenceCategory } from '../../shared/types.ts';
import { CandidateCard } from './CandidateCard.tsx';
import { ExecutiveSummaryPanel } from './ExecutiveSummaryPanel.tsx';
import { TargetLandscapeSection } from './TargetLandscapeSection.tsx';

interface ResultsDashboardProps {
  report: AnalysisReport;
}

type ActiveTab = 'candidates' | 'targets' | 'provenance';
type CategoryFilter = 'all' | 'repurposing_only' | EvidenceCategory;

export function ResultsDashboard({ report }: ResultsDashboardProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('candidates');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');

  const filteredCandidates = useMemo(() => {
    if (categoryFilter === 'all') return report.candidates;
    if (categoryFilter === 'repurposing_only') {
      return report.candidates.filter(
        (c) => c.assessment.repurposingStatus === 'Repurposing Candidate'
      );
    }
    return report.candidates.filter(
      (c) => c.assessment.category === categoryFilter
    );
  }, [report.candidates, categoryFilter]);

  const categoryCounts = useMemo(() => {
    const counts = {
      all: report.candidates.length,
      repurposing_only: 0,
      'Literature-Supported Repurposing Hypothesis': 0,
      'Mechanistic Target-Linked Hypothesis': 0,
      'Established Clinical Precedent in Disease': 0,
      'Exploratory Preclinical Link': 0,
    };

    for (const c of report.candidates) {
      if (c.assessment.repurposingStatus === 'Repurposing Candidate') {
        counts.repurposing_only += 1;
      }
      counts[c.assessment.category] += 1;
    }
    return counts;
  }, [report.candidates]);

  return (
    <section
      id="results-section"
      aria-label="Analysis results dashboard"
      className="mx-auto max-w-[1360px] px-6 py-8 space-y-8"
    >
      {/* Non-fatal warnings / API partial limitation banner */}
      {report.warnings.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-1.5"
        >
          <div className="flex items-center gap-2 font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Data Retrieval Notices ({report.warnings.length})</span>
          </div>
          <ul className="space-y-1 pl-6 list-disc text-amber-900/90">
            {report.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Disease Verification + Retrieved Facts vs Gemini Interpretation */}
      <ExecutiveSummaryPanel report={report} />

      {/* Workspace Section Tabs */}
      <div className="space-y-5">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label="Report views"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'candidates'}
              onClick={() => setActiveTab('candidates')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'candidates'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Drug Candidates ({report.candidates.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'targets'}
              onClick={() => setActiveTab('targets')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'targets'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Targets & Pathways ({report.targets.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'provenance'}
              onClick={() => setActiveTab('provenance')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'provenance'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Provenance ({report.audits.length})
            </button>
          </div>

          {/* Interactive evidence category filter when viewing candidates */}
          {activeTab === 'candidates' && report.candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${categoryCounts.all})` },
                  {
                    id: 'repurposing_only',
                    label: `Repurposing Only (${categoryCounts.repurposing_only})`,
                  },
                  {
                    id: 'Literature-Supported Repurposing Hypothesis',
                    label: `Literature-Supported (${categoryCounts['Literature-Supported Repurposing Hypothesis']})`,
                  },
                  {
                    id: 'Mechanistic Target-Linked Hypothesis',
                    label: `Mechanistic Only (${categoryCounts['Mechanistic Target-Linked Hypothesis']})`,
                  },
                  {
                    id: 'Established Clinical Precedent in Disease',
                    label: `Clinical Precedent (${categoryCounts['Established Clinical Precedent in Disease']})`,
                  },
                ] as Array<{ id: CategoryFilter; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCategoryFilter(item.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === item.id
                      ? 'border-sky-800 bg-sky-800 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Tab 1: Candidate Drugs */}
        {activeTab === 'candidates' && (
          <div className="space-y-4">
            {filteredCandidates.length > 0 ? (
              filteredCandidates.map((candidate) => (
                <CandidateCard
                  key={`${candidate.moleculeChemblId}-${candidate.mechanism.targetEnsemblId}`}
                  candidate={candidate}
                  diseaseName={report.disease.requestedName}
                />
              ))
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
                <p className="font-display text-sm font-semibold text-slate-900">
                  {report.candidates.length === 0
                    ? 'No ChEMBL drug candidates found for the retrieved top targets'
                    : 'No candidates match the selected evidence category filter'}
                </p>
                <p className="mx-auto max-w-lg text-xs leading-relaxed text-slate-500">
                  {report.candidates.length === 0
                    ? 'DrugNova does not substitute simulated drugs when ChEMBL has no curated mechanism records for the top Open Targets genes. Try increasing the Open Targets depth or selecting a related disease ontology term.'
                    : 'Reset the filter to "All" to inspect every retrieved candidate and its evidence category.'}
                </p>
                {categoryFilter !== 'all' && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setCategoryFilter('all')}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Show all candidates
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Open Targets Associated Genes & Pathways */}
        {activeTab === 'targets' && (
          <TargetLandscapeSection
            disease={report.disease}
            targets={report.targets}
          />
        )}

        {/* Tab 3: Data Provenance & Audit Trail */}
        {activeTab === 'provenance' && (
          <div
            id="provenance-section"
            className="overflow-hidden rounded-xl border border-slate-200 bg-white"
          >
            <div className="border-b border-slate-200 px-5 py-4 sm:px-6 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Data Source Audit & Execution Provenance
                </h3>
                <p className="text-xs text-slate-500">
                  Run ID <span className="font-mono">{report.runId}</span> ·
                  Generated{' '}
                  <span className="font-mono">
                    {new Date(report.generatedAt).toLocaleString()}
                  </span>
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                    <th className="py-3 pl-5 pr-3 font-semibold sm:pl-6">
                      Data Source
                    </th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-3 py-3 font-semibold">Records</th>
                    <th className="px-3 py-3 font-semibold">Duration</th>
                    <th className="px-3 py-3 font-semibold">Endpoint</th>
                    <th className="py-3 pl-3 pr-5 font-semibold sm:pr-6">
                      Audit Note
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.audits.map((audit, idx) => (
                    <tr key={`${audit.source}-${idx}`} className="align-top">
                      <td className="py-3.5 pl-5 pr-3 font-semibold text-slate-900 whitespace-nowrap sm:pl-6">
                        {audit.source}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            audit.status === 'ok'
                              ? 'text-emerald-700'
                              : audit.status === 'partial'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {audit.status === 'ok'
                            ? 'Verified'
                            : audit.status === 'partial'
                              ? 'Partial'
                              : 'Unavailable'}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 font-mono text-slate-700 tabular-nums">
                        {audit.recordsRetrieved}
                      </td>
                      <td className="px-3 py-3.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {audit.durationMs < 1000
                          ? `${audit.durationMs} ms`
                          : `${(audit.durationMs / 1000).toFixed(2)} s`}
                      </td>
                      <td className="px-3 py-3.5 font-mono text-[11px] text-slate-500 max-w-[220px] truncate">
                        {audit.endpoint}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-slate-600 leading-relaxed sm:pr-6">
                        {audit.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
