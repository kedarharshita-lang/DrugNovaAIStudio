/**
 * Side-by-Side Candidate Comparison Modal (P2.2).
 *
 * Compares 2 to 4 selected drug repurposing candidates strictly on retrieved
 * P0/P1 evidence fields without introducing composite scores:
 *   - Deterministic Priority Tier & Clinical Phase
 *   - Safety Flags (Black Box, Withdrawn, Critic Risk Flags)
 *   - Edge / Target / Mechanism Counts
 *   - 6-Dimension Target Evidence Profile Summary of linked targets
 *   - MoA / Action Type & verified interaction terminology (formatInteractionLabel)
 *   - Direct Disease-Relevant PMIDs vs. Raw PubMed Hits
 *   - 5-Row Evidence Availability Checklist
 */

import { useEffect } from 'react';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';
import { formatInteractionLabel } from '../../shared/interactionLabels.ts';
import type {
  BiologicalTarget,
  CandidatePriorityTier,
  EvidenceAvailabilityStatus,
  RepurposingCandidate,
  TargetEvidenceDimension,
  TargetEvidenceDimensionState,
} from '../../shared/types.ts';

interface CandidateComparisonModalProps {
  isOpen: boolean;
  diseaseName: string;
  candidates: RepurposingCandidate[];
  targetsByEnsembl: Map<string, BiologicalTarget>;
  onRemoveCandidate: (chemblId: string) => void;
  onClose: () => void;
}

const DIMENSION_META: Array<{
  key: keyof BiologicalTarget['evidenceProfile'];
  title: string;
}> = [
  { key: 'geneticEvidence', title: 'Genetic' },
  { key: 'molecularEvidence', title: 'Molecular' },
  { key: 'pathwayRelevance', title: 'Pathway' },
  { key: 'clinicalPrecedent', title: 'Clinical' },
  { key: 'tractability', title: 'Tractability' },
  { key: 'evidenceDiversity', title: 'Diversity' },
];

const STATE_PRIORITY: Record<TargetEvidenceDimensionState, number> = {
  strong: 3,
  moderate: 2,
  limited: 1,
  none: 0,
};

function tierBadgeClass(tier: CandidatePriorityTier): string {
  switch (tier) {
    case 'existing_treatment':
      return 'border-teal-200 bg-teal-50 text-teal-900';
    case 'previously_investigated':
      return 'border-amber-200 bg-amber-50 text-amber-900';
    case 'mechanistic_repurposing_hypothesis':
      return 'border-cyan-200 bg-cyan-50 text-sky-900';
    case 'exploratory_preclinical':
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

function dimensionPillClass(
  dim: TargetEvidenceDimension,
  isClinical: boolean
): string {
  const lower = dim.label.toLowerCase();
  if (dim.state === 'none') {
    return 'border-slate-200 bg-slate-100 text-slate-600';
  }
  if (
    dim.state === 'limited' ||
    lower.includes('limited') ||
    lower.includes('literature') ||
    lower.includes('review')
  ) {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  if (dim.state === 'strong' && !isClinical) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  return 'border-teal-200 bg-teal-50 text-teal-800';
}

function checklistTone(status: EvidenceAvailabilityStatus): string {
  switch (status) {
    case 'Retrieved':
      return 'text-emerald-800 font-semibold';
    case 'Limited':
      return 'text-amber-800 font-semibold';
    case 'Requires review':
      return 'text-rose-700 font-semibold';
    case 'Not established':
      return 'text-slate-700';
    case 'None found':
      return 'text-slate-400';
  }
}

function formatMaxPhase(maxPhase: number | null): string {
  if (maxPhase === null) return 'Preclinical / Unphased';
  if (maxPhase >= 4) return 'Approved (Phase 4)';
  return `Phase ${maxPhase}`;
}

function formatTrialPhase(phase: string | null): string {
  if (!phase) return 'Phase N/A';
  const upper = phase.toUpperCase();
  if (upper === 'EARLY_PHASE1') return 'Early Phase 1';
  if (upper === 'NA') return 'Phase N/A';
  const m = upper.match(/^PHASE(\d)$/);
  return m ? `Phase ${m[1]}` : upper;
}

/**
 * Summarizes each of the 6 independent dimensions across all targets linked to
 * a candidate by selecting the strongest retrieved discrete state per dimension
 * (never collapsing across dimensions into a composite score).
 */
function summarizeLinkedTargetDimensions(
  candidate: RepurposingCandidate,
  targetsByEnsembl: Map<string, BiologicalTarget>
): Array<{
  key: keyof BiologicalTarget['evidenceProfile'];
  title: string;
  dimension: TargetEvidenceDimension | null;
  targetSymbol?: string;
}> {
  const linkedTargets: BiologicalTarget[] = [];
  const seen = new Set<string>();
  for (const edge of candidate.edges) {
    if (seen.has(edge.targetEnsg)) continue;
    seen.add(edge.targetEnsg);
    const target = targetsByEnsembl.get(edge.targetEnsg);
    if (target) linkedTargets.push(target);
  }

  return DIMENSION_META.map(({ key, title }) => {
    if (linkedTargets.length === 0) {
      return { key, title, dimension: null };
    }
    let bestTarget = linkedTargets[0];
    let bestDim = bestTarget.evidenceProfile[key];
    for (let i = 1; i < linkedTargets.length; i += 1) {
      const candidateTarget = linkedTargets[i];
      const candidateDim = candidateTarget.evidenceProfile[key];
      if (STATE_PRIORITY[candidateDim.state] > STATE_PRIORITY[bestDim.state]) {
        bestTarget = candidateTarget;
        bestDim = candidateDim;
      }
    }
    return {
      key,
      title,
      dimension: bestDim,
      targetSymbol: bestTarget.approvedSymbol,
    };
  });
}

export function CandidateComparisonModal({
  isOpen,
  diseaseName,
  candidates,
  targetsByEnsembl,
  onRemoveCandidate,
  onClose,
}: CandidateComparisonModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || candidates.length < 2) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Side-by-side candidate comparison"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 sm:p-6 backdrop-blur-[2px] print-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 border-b border-cyan-200/70 bg-gradient-to-r from-[#082F49] via-[#0E7490] to-[#0284C7] px-6 py-4 text-white">
          <div>
            <h2 className="font-display text-base font-bold tracking-tight">
              Candidate Comparison Matrix ({candidates.length})
            </h2>
            <p className="mt-0.5 text-xs text-cyan-100">
              Side-by-side retrieved evidence for {diseaseName} — discrete
              states only, no composite scores.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Comparison Table */}
        <div className="overflow-auto flex-1">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="w-44 px-5 py-3.5 font-semibold text-slate-500 align-top">
                  Evidence Dimension
                </th>
                {candidates.map((candidate) => (
                  <th
                    key={candidate.moleculeChemblId}
                    className="min-w-[230px] px-4 py-3.5 align-top border-l border-slate-200/80"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-[#0F172A] truncate">
                          {candidate.drugName}
                        </p>
                        <a
                          href={candidate.chemblUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#0E7490] hover:underline"
                        >
                          <span>{candidate.moleculeChemblId}</span>
                          <ExternalLink
                            className="h-2.5 w-2.5"
                            aria-hidden="true"
                          />
                        </a>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onRemoveCandidate(candidate.moleculeChemblId)
                        }
                        title={`Remove ${candidate.drugName} from comparison`}
                        className="rounded p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/80">
              {/* Row 1: Tier & Phase */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  Priority Tier & Phase
                </th>
                {candidates.map((c) => (
                  <td
                    key={c.moleculeChemblId}
                    className="px-4 py-3.5 border-l border-slate-100 space-y-1.5"
                  >
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tierBadgeClass(
                        c.candidateAssessment.tier
                      )}`}
                    >
                      {c.candidateAssessment.tierLabel}
                    </span>
                    <p className="font-mono text-[11px] text-slate-600">
                      {formatMaxPhase(c.maxPhase)}
                    </p>
                    <p className="text-[11px] leading-relaxed text-slate-500">
                      {c.candidateAssessment.tierRationale}
                    </p>
                  </td>
                ))}
              </tr>

              {/* Row 2: Safety Flags */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  Safety Flags
                </th>
                {candidates.map((c) => {
                  const hasHardFlag = c.blackBoxWarning || c.withdrawnFlag;
                  const hasRiskFlags = c.assessment.riskFlags.length > 0;
                  return (
                    <td
                      key={c.moleculeChemblId}
                      className="px-4 py-3.5 border-l border-slate-100 space-y-1.5"
                    >
                      {hasHardFlag || hasRiskFlags ? (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1">
                            {c.blackBoxWarning && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-800">
                                <AlertTriangle
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                <span>Black Box Warning</span>
                              </span>
                            )}
                            {c.withdrawnFlag && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-800">
                                <AlertTriangle
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                <span>Withdrawn</span>
                              </span>
                            )}
                          </div>
                          {c.assessment.riskFlags.length > 0 && (
                            <ul className="space-y-1 text-[11px] text-amber-900">
                              {c.assessment.riskFlags
                                .slice(0, 3)
                                .map((flag, idx) => (
                                  <li key={idx} className="leading-snug">
                                    · {flag}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          No black-box, withdrawal, or critic safety flags
                          retrieved.
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              {/* Row 3: Edge & Target Counts */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  Edge & Target Counts
                </th>
                {candidates.map((c) => {
                  const uniqueSymbols = Array.from(
                    new Set(c.edges.map((e) => e.targetSymbol))
                  );
                  return (
                    <td
                      key={c.moleculeChemblId}
                      className="px-4 py-3.5 border-l border-slate-100 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
                        <span className="font-semibold text-[#0F172A]">
                          {c.edges.length} edge
                          {c.edges.length === 1 ? '' : 's'}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-[#0E7490] font-semibold">
                          {c.targetCount} target
                          {c.targetCount === 1 ? '' : 's'}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-600">
                          {c.mechanismCount} MoA
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {uniqueSymbols.map((sym) => (
                          <span
                            key={sym}
                            className="rounded-md border border-cyan-200/80 bg-cyan-50/70 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#0E7490]"
                          >
                            {sym}
                          </span>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>

              {/* Row 4: 6-Dimension Target Evidence Profile Summary */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  6-Dimension Target Profile
                  <span className="mt-0.5 block text-[10.5px] font-normal text-slate-400">
                    Strongest state across linked targets
                  </span>
                </th>
                {candidates.map((c) => {
                  const dims = summarizeLinkedTargetDimensions(
                    c,
                    targetsByEnsembl
                  );
                  return (
                    <td
                      key={c.moleculeChemblId}
                      className="px-4 py-3.5 border-l border-slate-100"
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        {dims.map(({ key, title, dimension, targetSymbol }) => (
                          <div
                            key={key}
                            title={
                              dimension
                                ? `${targetSymbol}: ${dimension.detail}`
                                : 'No target profile retrieved'
                            }
                            className="rounded-md border border-slate-100 bg-slate-50/60 px-2 py-1 space-y-0.5"
                          >
                            <p className="text-[10px] text-slate-500">
                              {title}
                            </p>
                            {dimension ? (
                              <span
                                className={`inline-flex max-w-full truncate rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${dimensionPillClass(
                                  dimension,
                                  key === 'clinicalPrecedent'
                                )}`}
                              >
                                {dimension.label}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400">
                                Unmapped
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>

              {/* Row 5: MoA / Action Type */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  MoA / Action Type
                </th>
                {candidates.map((c) => (
                  <td
                    key={c.moleculeChemblId}
                    className="px-4 py-3.5 border-l border-slate-100"
                  >
                    <ul className="space-y-2">
                      {c.edges.map((edge) => (
                        <li
                          key={edge.edgeId}
                          className="rounded-lg border border-slate-100 bg-slate-50/60 p-2 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-[#0E7490]">
                              {edge.targetSymbol}
                            </span>
                            {edge.actionType && (
                              <span className="font-mono text-[10px] text-slate-500">
                                {edge.actionType}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-medium text-slate-800">
                            {edge.mechanismOfAction}
                          </p>
                          <p className="text-[10.5px] text-slate-500">
                            {formatInteractionLabel(edge)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </td>
                ))}
              </tr>

              {/* Row 6: Direct Disease-Relevant PMIDs vs Raw Hits */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  PubMed Evidence
                  <span className="mt-0.5 block text-[10.5px] font-normal text-slate-400">
                    Direct relevant vs. raw hits
                  </span>
                </th>
                {candidates.map((c) => {
                  const directRecords = c.literature.classifiedRecords.filter(
                    (r) =>
                      r.diseaseMatch === 'direct' &&
                      r.evidenceClass !== 'off_disease_or_unrelated'
                  );
                  return (
                    <td
                      key={c.moleculeChemblId}
                      className="px-4 py-3.5 border-l border-slate-100 space-y-2"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
                        <span className="text-sm font-bold text-[#0F172A]">
                          {c.literature.directDiseaseRelevantCount}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          direct / {c.literature.classifiedRecords.length}{' '}
                          classified
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {c.literature.totalDrugDiseaseHits.toLocaleString()} raw
                        hits
                        {c.literature.offDiseaseCount > 0
                          ? ` · ${c.literature.offDiseaseCount} off-disease`
                          : ''}
                      </p>
                      {directRecords.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {directRecords.slice(0, 3).map((rec) => (
                            <a
                              key={rec.pmid}
                              href={rec.pubmedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 rounded-full border border-cyan-200/80 bg-cyan-50/70 px-2 py-0.5 font-mono text-[10px] font-medium text-[#0E7490] hover:underline"
                            >
                              <span>PMID:{rec.pmid}</span>
                              <ExternalLink
                                className="h-2.5 w-2.5"
                                aria-hidden="true"
                              />
                            </a>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>

              {/* Row 7: Clinical Trials (ClinicalTrials.gov v2) */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  Clinical Trials
                  <span className="mt-0.5 block text-[10.5px] font-normal text-slate-400">
                    ClinicalTrials.gov v2
                  </span>
                </th>
                {candidates.map((c) => {
                  const ct = c.clinicalTrials;
                  if (!ct || ct.status === 'unavailable') {
                    return (
                      <td
                        key={c.moleculeChemblId}
                        className="px-4 py-3.5 border-l border-slate-100"
                      >
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                          Unavailable
                        </span>
                      </td>
                    );
                  }
                  if (ct.studies.length === 0) {
                    return (
                      <td
                        key={c.moleculeChemblId}
                        className="px-4 py-3.5 border-l border-slate-100 text-[11px] text-slate-500"
                      >
                        0 trials retrieved for this drug–disease pair.
                      </td>
                    );
                  }
                  return (
                    <td
                      key={c.moleculeChemblId}
                      className="px-4 py-3.5 border-l border-slate-100 space-y-2"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
                        <span className="text-sm font-bold text-[#0F172A]">
                          {ct.studies.length}
                        </span>
                        <span className="text-[11px] font-semibold text-[#0E7490]">
                          {formatTrialPhase(ct.highestPhase)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10.5px] tabular-nums">
                        {ct.activeCount > 0 && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800">
                            {ct.activeCount} active
                          </span>
                        )}
                        {ct.completedCount > 0 && (
                          <span className="rounded-full border border-cyan-200 bg-cyan-50 px-1.5 py-0.5 font-semibold text-[#0E7490]">
                            {ct.completedCount} completed
                          </span>
                        )}
                        {ct.terminatedOrWithdrawnCount > 0 && (
                          <span className="rounded-full border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-800">
                            {ct.terminatedOrWithdrawnCount} term/withdrawn
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {ct.studies.slice(0, 3).map((study) => (
                          <a
                            key={study.nctId}
                            href={study.studyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`${study.overallStatus} — ${study.briefTitle}`}
                            className="inline-flex items-center gap-0.5 rounded-full border border-cyan-200/80 bg-cyan-50/70 px-2 py-0.5 font-mono text-[10px] font-medium text-[#0E7490] hover:underline"
                          >
                            <span>{study.nctId}</span>
                            <ExternalLink
                              className="h-2.5 w-2.5"
                              aria-hidden="true"
                            />
                          </a>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>

              {/* Row 8: 5-Row Evidence Availability Checklist */}
              <tr className="align-top">
                <th className="bg-slate-50/50 px-5 py-3.5 font-semibold text-slate-700">
                  Evidence Checklist
                </th>
                {candidates.map((c) => (
                  <td
                    key={c.moleculeChemblId}
                    className="px-4 py-3.5 border-l border-slate-100"
                  >
                    <ul className="space-y-1 text-[11px]">
                      {c.candidateAssessment.evidenceChecklist.map((row) => (
                        <li
                          key={row.key}
                          className="flex items-baseline justify-between gap-2"
                        >
                          <span className="text-slate-500 truncate">
                            {row.label}
                          </span>
                          <span
                            className={`whitespace-nowrap ${checklistTone(
                              row.status
                            )}`}
                          >
                            {row.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/80 px-6 py-3 text-xs text-slate-500">
          <span>
            Comparing {candidates.length} candidates side by side · All fields
            sourced directly from Open Targets, ChEMBL, PubMed, and
            ClinicalTrials.gov v2.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#0F172A] px-4 py-1.5 font-semibold text-white hover:bg-[#0E7490] transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
