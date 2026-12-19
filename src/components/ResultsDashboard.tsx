/**
 * Focused Results Screen Views (Candidates with P2.2 Comparison Matrix &
 * Data Provenance with P2.3 Export JSON / Print PDF / Analysis History).
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  GitCompareArrows,
  Printer,
  X,
} from 'lucide-react';
import { formatOntologyRelationLabel } from '../../shared/evidenceLabels.ts';
import type {
  AnalysisReport,
  BiologicalTarget,
  CandidatePriorityTier,
  RepurposingCandidate,
} from '../../shared/types.ts';
import type {
  ExportFeedbackState,
  SavedRunSummary,
} from '../services/reportPersistence.ts';
import { CandidateCard } from './CandidateCard.tsx';
import { CandidateComparisonModal } from './CandidateComparisonModal.tsx';
import { ExportFeedbackBanner } from './ExportFeedbackBanner.tsx';
import { RunHistoryMenu } from './RunHistoryMenu.tsx';

export type TierFilter = 'all' | CandidatePriorityTier;

const AUDIT_NOTE_PREVIEW_LENGTH = 110;
const MAX_COMPARE_CANDIDATES = 4;

function auditStatusBadgeClass(
  status: 'ok' | 'partial' | 'skipped' | 'unavailable'
): string {
  switch (status) {
    case 'ok':
      return 'border-emerald-200/90 bg-emerald-50 text-emerald-800';
    case 'partial':
      return 'border-amber-200/90 bg-amber-50 text-amber-800';
    case 'skipped':
      return 'border-slate-200 bg-slate-100 text-slate-600';
    case 'unavailable':
      return 'border-rose-200/90 bg-rose-50 text-rose-800';
  }
}

interface CandidatesScreenViewProps {
  report: AnalysisReport;
  initialTierFilter?: TierFilter;
  onInspectTargetProfile: (ensemblId: string) => void;
}

export function CandidatesScreenView({
  report,
  initialTierFilter = 'all',
  onInspectTargetProfile,
}: CandidatesScreenViewProps) {
  const [tierFilter, setTierFilter] = useState<TierFilter>(initialTierFilter);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);

  useEffect(() => {
    setTierFilter(initialTierFilter);
  }, [initialTierFilter, report.runId]);

  // Reset compare selection whenever switching to a different run
  useEffect(() => {
    setSelectedCompareIds([]);
    setCompareModalOpen(false);
  }, [report.runId]);

  const targetsByEnsembl = useMemo(
    () =>
      new Map<string, BiologicalTarget>(
        report.targets.map((target) => [target.ensemblId, target])
      ),
    [report.targets]
  );

  const candidatesById = useMemo(
    () =>
      new Map<string, RepurposingCandidate>(
        report.candidates.map((c) => [c.moleculeChemblId, c])
      ),
    [report.candidates]
  );

  const selectedCandidates = useMemo(
    () =>
      selectedCompareIds
        .map((id) => candidatesById.get(id))
        .filter((c): c is RepurposingCandidate => Boolean(c)),
    [selectedCompareIds, candidatesById]
  );

  const handleToggleCompare = (chemblId: string) => {
    setSelectedCompareIds((prev) => {
      if (prev.includes(chemblId)) {
        const next = prev.filter((id) => id !== chemblId);
        if (next.length < 2) setCompareModalOpen(false);
        return next;
      }
      if (prev.length >= MAX_COMPARE_CANDIDATES) {
        return prev;
      }
      return [...prev, chemblId];
    });
  };

  const filteredCandidates = useMemo(() => {
    if (tierFilter === 'all') return report.candidates;
    return report.candidates.filter(
      (c) => c.candidateAssessment.tier === tierFilter
    );
  }, [report.candidates, tierFilter]);

  const tierCounts = useMemo(() => {
    const counts: Record<TierFilter, number> = {
      all: report.candidates.length,
      mechanistic_repurposing_hypothesis: 0,
      previously_investigated: 0,
      existing_treatment: 0,
      exploratory_preclinical: 0,
    };

    for (const c of report.candidates) {
      counts[c.candidateAssessment.tier] += 1;
    }
    return counts;
  }, [report.candidates]);

  const canCompare = selectedCandidates.length >= 2;

  return (
    <div
      className={`space-y-5 ${selectedCompareIds.length > 0 ? 'pb-20' : ''}`}
    >
      {/* Screen Header + Deterministic 4-Tier Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 sm:px-6 space-y-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Audited Drug Repurposing Candidates ({report.candidates.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Deterministic pre-Gemini 4-tier classification preserving all
              ChEMBL drug–target edges, accurate interaction labels, classified
              PubMed records, and safety flags. Select 2–4 candidates to compare
              side by side.
            </p>
          </div>
          {selectedCompareIds.length > 0 && (
            <span className="font-mono text-xs font-semibold text-[#0E7490] whitespace-nowrap shrink-0 tabular-nums">
              {selectedCompareIds.length} / {MAX_COMPARE_CANDIDATES} selected
            </span>
          )}
        </div>

        {report.candidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 print-hidden">
            {(
              [
                { id: 'all', label: `All (${tierCounts.all})` },
                {
                  id: 'mechanistic_repurposing_hypothesis',
                  label: `Mechanistic Repurposing (${tierCounts.mechanistic_repurposing_hypothesis})`,
                },
                {
                  id: 'previously_investigated',
                  label: `Previously Investigated (${tierCounts.previously_investigated})`,
                },
                {
                  id: 'existing_treatment',
                  label: `Existing Treatment (${tierCounts.existing_treatment})`,
                },
                {
                  id: 'exploratory_preclinical',
                  label: `Exploratory Preclinical (${tierCounts.exploratory_preclinical})`,
                },
              ] as Array<{ id: TierFilter; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTierFilter(item.id)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tierFilter === item.id
                    ? 'border-[#082F49] bg-[#082F49] text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-cyan-300 hover:text-sky-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Candidate Cards */}
      <div className="space-y-4">
        {filteredCandidates.length > 0 ? (
          filteredCandidates.map((candidate) => (
            <CandidateCard
              key={candidate.moleculeChemblId}
              candidate={candidate}
              diseaseName={report.disease.requestedName}
              targetsByEnsembl={targetsByEnsembl}
              onInspectTargetProfile={onInspectTargetProfile}
              isSelectedForCompare={selectedCompareIds.includes(
                candidate.moleculeChemblId
              )}
              compareDisabled={
                selectedCompareIds.length >= MAX_COMPARE_CANDIDATES
              }
              onToggleCompare={handleToggleCompare}
            />
          ))
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-slate-900">
              {report.candidates.length === 0
                ? 'No ChEMBL drug candidates found for the retrieved top targets'
                : 'No candidates match the selected prioritization tier'}
            </p>
            <p className="mx-auto max-w-lg text-xs leading-relaxed text-slate-500">
              {report.candidates.length === 0
                ? 'DrugNova does not substitute simulated drugs when ChEMBL has no curated mechanism records for the top Open Targets genes. Try increasing the Open Targets depth or selecting a related disease ontology term.'
                : 'Reset the filter to "All" to inspect every retrieved candidate across all four prioritization tiers.'}
            </p>
            {tierFilter !== 'all' && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setTierFilter('all')}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Show all candidates
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* P2.2 Sticky Bottom Compare Bar */}
      {selectedCandidates.length > 0 && (
        <div
          role="region"
          aria-label="Selected candidates for comparison"
          className="fixed bottom-4 left-1/2 z-40 w-[calc(100%-2rem)] max-w-[960px] -translate-x-1/2 rounded-xl border border-[#0E7490]/30 bg-[#0F172A] px-4 py-3 text-white shadow-2xl print-hidden"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="text-xs font-medium text-cyan-200 mr-1 whitespace-nowrap">
                Selected ({selectedCandidates.length}/{MAX_COMPARE_CANDIDATES}):
              </span>
              {selectedCandidates.map((c) => (
                <span
                  key={c.moleculeChemblId}
                  className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-white/10 px-2.5 py-0.5 text-xs text-white"
                >
                  <span className="max-w-[130px] truncate">{c.drugName}</span>
                  <button
                    type="button"
                    onClick={() => handleToggleCompare(c.moleculeChemblId)}
                    aria-label={`Remove ${c.drugName} from comparison`}
                    className="text-cyan-200 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
              {!canCompare && (
                <span className="text-[11px] text-slate-300">
                  Select 1 more candidate to compare
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedCompareIds([]);
                  setCompareModalOpen(false);
                }}
                className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={!canCompare}
                onClick={() => setCompareModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-4 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-cyan-300 transition-colors disabled:bg-slate-600 disabled:text-slate-300 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
              >
                <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Compare Selected ({selectedCandidates.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* P2.2 Side-by-Side Comparison Matrix Modal */}
      <CandidateComparisonModal
        isOpen={compareModalOpen}
        diseaseName={report.disease.resolvedName}
        candidates={selectedCandidates}
        targetsByEnsembl={targetsByEnsembl}
        onRemoveCandidate={handleToggleCompare}
        onClose={() => setCompareModalOpen(false)}
      />
    </div>
  );
}

interface ProvenanceScreenViewProps {
  report: AnalysisReport;
  history: SavedRunSummary[];
  exportFeedback?: ExportFeedbackState | null;
  onExportJson: () => void;
  onPrintPdf: () => void;
  onCopyExportJson?: () => void;
  onDismissExportFeedback?: () => void;
  onSelectHistoryRun: (summary: SavedRunSummary) => void;
  onDeleteHistoryRun: (storageKey: string) => void;
  onClearHistory: () => void;
}

export function ProvenanceScreenView({
  report,
  history,
  exportFeedback,
  onExportJson,
  onPrintPdf,
  onCopyExportJson,
  onDismissExportFeedback,
  onSelectHistoryRun,
  onDeleteHistoryRun,
  onClearHistory,
}: ProvenanceScreenViewProps) {
  const [expandedAuditNotes, setExpandedAuditNotes] = useState<
    Record<number, boolean>
  >({});

  useEffect(() => {
    setExpandedAuditNotes({});
  }, [report.runId]);

  const longAuditIndices = useMemo(
    () =>
      report.audits
        .map((audit, idx) =>
          audit.note.length > AUDIT_NOTE_PREVIEW_LENGTH ? idx : -1
        )
        .filter((idx) => idx >= 0),
    [report.audits]
  );

  const allAuditNotesExpanded =
    longAuditIndices.length > 0 &&
    longAuditIndices.every((idx) => Boolean(expandedAuditNotes[idx]));

  const toggleAuditNote = (idx: number) => {
    setExpandedAuditNotes((prev) => ({
      ...prev,
      [idx]: !prev[idx],
    }));
  };

  const toggleAllAuditNotes = () => {
    if (allAuditNotesExpanded) {
      setExpandedAuditNotes({});
      return;
    }
    const next: Record<number, boolean> = {};
    for (const idx of longAuditIndices) {
      next[idx] = true;
    }
    setExpandedAuditNotes(next);
  };

  return (
    <div id="provenance-section" className="space-y-6">
      {/* P2.3 Reproducible Export & Local Analysis History Bar */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 sm:px-6 space-y-3 print-hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Reproducible Research Report & Saved Run History
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Export the complete <span className="font-mono">drugnova.run.v2</span>{' '}
              JSON bundle (<span className="font-mono">drugnova-run-v2.json</span>)
              or print a formatted PDF summary.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <RunHistoryMenu
              history={history}
              activeRunId={report.runId}
              onSelectRun={onSelectHistoryRun}
              onDeleteRun={onDeleteHistoryRun}
              onClearHistory={onClearHistory}
              align="right"
            />

            <button
              type="button"
              onClick={onExportJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-[#0E7490] hover:bg-cyan-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>

            <button
              type="button"
              onClick={onPrintPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print / Save PDF</span>
            </button>
          </div>
        </div>

        {exportFeedback && onCopyExportJson && onDismissExportFeedback && (
          <ExportFeedbackBanner
            feedback={exportFeedback}
            onCopyJson={onCopyExportJson}
            onDismiss={onDismissExportFeedback}
            compact
          />
        )}
      </div>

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

      {/* Disease Ontology Resolution Provenance with subtle tinted header strip */}
      <div className="overflow-hidden rounded-xl border border-cyan-200/80 bg-white">
        <div className="border-b border-cyan-200/70 bg-gradient-to-r from-cyan-50/90 via-sky-50/55 to-white px-5 py-4 sm:px-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Disease Ontology Resolution
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Open Targets Platform GraphQL resolution preferring MONDO disease
              scope when broader coverage is available while preserving
              cross-referenced EFO/trait terms.
            </p>
          </div>
          <span className="inline-flex items-center self-start sm:self-center rounded-full border border-cyan-200 bg-white/90 px-3 py-1 font-mono text-xs font-semibold text-sky-900 whitespace-nowrap shrink-0">
            Primary · {report.disease.ontologyResolution.primaryId}
          </span>
        </div>

        <div className="p-5 sm:p-6 space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-b border-slate-100 pb-4">
            <div>
              <p className="text-slate-500">Primary Ontology ID</p>
              <p className="mt-1.5">
                <span className="inline-flex items-center rounded-md border border-cyan-200/80 bg-cyan-50/70 px-2 py-0.5 font-mono text-sm font-semibold text-sky-900">
                  {report.disease.ontologyResolution.primaryId}
                </span>
              </p>
            </div>
            <div>
              <p className="text-slate-500">Primary Ontology Label</p>
              <p className="mt-1.5 text-sm font-semibold text-slate-900">
                {report.disease.ontologyResolution.primaryLabel}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Primary Target Associations</p>
              <p className="mt-1.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {report.disease.ontologyResolution.primaryAssociationCount.toLocaleString()}
              </p>
            </div>
          </div>

          <div>
            <p className="font-semibold text-slate-800">Selection Reason</p>
            <p className="mt-1 leading-relaxed text-slate-600">
              {report.disease.ontologyResolution.selectionReason}
            </p>
          </div>

          {report.disease.ontologyResolution.crossRefs.length > 0 ? (
            <div className="overflow-x-auto border-t border-slate-100 pt-4">
              <p className="mb-2 font-semibold text-slate-800">
                Cross-Referenced Ontology Terms (
                {report.disease.ontologyResolution.crossRefs.length})
              </p>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-semibold">Ontology ID</th>
                    <th className="px-3 py-2 font-semibold">Label</th>
                    <th className="px-3 py-2 font-semibold">Associations</th>
                    <th className="py-2 pl-3 font-semibold">Relation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.disease.ontologyResolution.crossRefs.map((ref) => (
                    <tr key={ref.id} className="align-top">
                      <td className="py-2.5 pr-4 font-mono font-medium text-slate-800 whitespace-nowrap">
                        {ref.id}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {ref.label}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {ref.associationCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 pl-3 text-slate-600">
                        {formatOntologyRelationLabel(ref.relation)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="border-t border-slate-100 pt-3 text-slate-500">
              No alternate cross-referenced ontology IDs were indexed for this
              query in Open Targets.
            </p>
          )}
        </div>
      </div>

      {/* External API & Stage Execution Audit Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3">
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

          {longAuditIndices.length > 0 && (
            <button
              type="button"
              onClick={toggleAllAuditNotes}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-cyan-300 hover:text-sky-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer print-hidden"
            >
              {allAuditNotesExpanded ? (
                <>
                  <span>Collapse notes</span>
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span>Expand all notes</span>
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              )}
            </button>
          )}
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
              {report.audits.map((audit, idx) => {
                const isLongNote =
                  audit.note.length > AUDIT_NOTE_PREVIEW_LENGTH;
                const isExpanded = Boolean(expandedAuditNotes[idx]);
                const displayNote =
                  isLongNote && !isExpanded
                    ? `${audit.note
                        .slice(0, AUDIT_NOTE_PREVIEW_LENGTH)
                        .trimEnd()}…`
                    : audit.note;

                return (
                  <tr key={`${audit.source}-${idx}`} className="align-top">
                    <td className="py-3.5 pl-5 pr-3 font-semibold text-slate-900 whitespace-nowrap sm:pl-6">
                      {audit.source}
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${auditStatusBadgeClass(
                          audit.status
                        )}`}
                      >
                        {audit.status === 'ok'
                          ? 'Verified'
                          : audit.status === 'partial'
                            ? 'Partial'
                            : audit.status === 'skipped'
                              ? 'On-demand'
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
                    <td
                      title={audit.endpoint}
                      className="px-3 py-3.5 font-mono text-[11px] text-slate-500 max-w-[220px] truncate"
                    >
                      {audit.endpoint}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-slate-600 leading-relaxed max-w-[380px] sm:pr-6">
                      <p className="inline">{displayNote}</p>
                      {isLongNote && (
                        <button
                          type="button"
                          onClick={() => toggleAuditNote(idx)}
                          aria-expanded={isExpanded}
                          className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-800 hover:text-sky-950 hover:underline whitespace-nowrap cursor-pointer print-hidden"
                        >
                          {isExpanded ? (
                            <>
                              <span>Show less</span>
                              <ChevronUp
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                            </>
                          ) : (
                            <>
                              <span>Expand</span>
                              <ChevronDown
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
