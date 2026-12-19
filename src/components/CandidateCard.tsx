/**
 * Repurposing Candidate Card.
 *
 * Explicitly separates:
 *   1. Established Drug-Target Relationship (ChEMBL)
 *   2. Target-Disease Biological Association (Open Targets)
 *   3. Published Repurposing & Clinical Literature (PubMed)
 *   4. Transparent Evidence Category, Limitations & Risk Flags
 *   5. Gemini Grounded Interpretation (strictly labeled as AI synthesis)
 *
 * Adheres to Zero-Pill discipline and single-elevation clean typography.
 */

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from 'lucide-react';
import { formatInteractionLabel } from '../../shared/interactionLabels.ts';
import {
  formatDiseaseMatchLabel,
  formatEvidenceClassLabel,
  isClassifiedOffDisease,
} from '../../shared/evidenceLabels.ts';
import type {
  BiologicalTarget,
  CandidatePriorityTier,
  ClassifiedPubMedRecord,
  DrugTargetEdge,
  EvidenceAvailabilityStatus,
  EvidenceCategory,
  RepurposingCandidate,
} from '../../shared/types.ts';
import { Chembl2DStructureToggle } from './Chembl2DStructureToggle.tsx';

interface CandidateCardProps {
  candidate: RepurposingCandidate;
  diseaseName: string;
  targetsByEnsembl?: Map<string, BiologicalTarget>;
  onInspectTargetProfile?: (ensemblId: string) => void;
  isSelectedForCompare?: boolean;
  compareDisabled?: boolean;
  onToggleCompare?: (chemblId: string) => void;
}

function tierTextTone(tier: CandidatePriorityTier): string {
  switch (tier) {
    case 'existing_treatment':
      return 'text-emerald-800';
    case 'previously_investigated':
      return 'text-amber-800';
    case 'mechanistic_repurposing_hypothesis':
      return 'text-sky-800';
    case 'exploratory_preclinical':
      return 'text-slate-700';
  }
}

function checklistStatusTone(status: EvidenceAvailabilityStatus): string {
  switch (status) {
    case 'Retrieved':
      return 'text-emerald-800 font-semibold';
    case 'Limited':
      return 'text-amber-800 font-semibold';
    case 'Not established':
      return 'text-slate-700 font-medium';
    case 'None found':
      return 'text-slate-500 font-medium';
    case 'Requires review':
      return 'text-rose-700 font-semibold';
  }
}

function categoryTextTone(category: EvidenceCategory): string {
  switch (category) {
    case 'Established Clinical Precedent in Disease':
      return 'text-emerald-800';
    case 'Literature-Supported Repurposing Hypothesis':
      return 'text-sky-800';
    case 'Mechanistic Target-Linked Hypothesis':
      return 'text-amber-800';
    case 'Exploratory Preclinical Link':
      return 'text-slate-700';
  }
}

function formatPhase(maxPhase: number | null, firstApprovalYear: number | null): string {
  if (maxPhase === null) return 'Phase unrecorded';
  if (maxPhase >= 4) {
    return firstApprovalYear
      ? `Approved (Phase 4, first approved ${firstApprovalYear})`
      : 'Approved (Phase 4)';
  }
  return `Clinical Phase ${maxPhase}`;
}

function formatTrialStatusLabel(status: string): string {
  return status
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatTrialPhaseLabel(phase: string): string {
  const upper = phase.toUpperCase();
  if (upper === 'EARLY_PHASE1') return 'Early Phase 1';
  if (upper === 'NA') return 'Phase N/A';
  const match = upper.match(/^PHASE(\d)$/);
  if (match) return `Phase ${match[1]}`;
  return formatTrialStatusLabel(phase);
}

function trialStatusBadgeClass(status: string): string {
  const upper = status.toUpperCase();
  if (
    upper === 'RECRUITING' ||
    upper === 'ACTIVE_NOT_RECRUITING' ||
    upper === 'ENROLLING_BY_INVITATION' ||
    upper === 'NOT_YET_RECRUITING'
  ) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (upper === 'COMPLETED' || upper === 'APPROVED_FOR_MARKETING') {
    return 'border-cyan-200 bg-cyan-50 text-[#0E7490]';
  }
  if (upper === 'TERMINATED' || upper === 'WITHDRAWN' || upper === 'SUSPENDED') {
    return 'border-rose-200 bg-rose-50 text-rose-800';
  }
  return 'border-slate-200 bg-slate-100 text-slate-600';
}

export function CandidateCard({
  candidate,
  diseaseName,
  targetsByEnsembl,
  onInspectTargetProfile,
  isSelectedForCompare = false,
  compareDisabled = false,
  onToggleCompare,
}: CandidateCardProps) {
  const [expanded, setExpanded] = useState(true);
  const [showAllEdges, setShowAllEdges] = useState(false);

  const routes: string[] = [];
  if (candidate.oral) routes.push('Oral');
  if (candidate.parenteral) routes.push('Parenteral');

  const uniqueTargets: DrugTargetEdge[] = [];
  const seenEnsg = new Set<string>();
  for (const edge of candidate.edges) {
    if (!seenEnsg.has(edge.targetEnsg)) {
      seenEnsg.add(edge.targetEnsg);
      uniqueTargets.push(edge);
    }
  }

  const targetSymbolsList = uniqueTargets.map((t) => t.targetSymbol);
  const hasExtraEdges = candidate.edges.length > 2;
  const visibleEdges =
    showAllEdges || !hasExtraEdges
      ? candidate.edges
      : candidate.edges.slice(0, 2);

  const hasExtraTargets = uniqueTargets.length > 2;
  const visibleTargets =
    showAllEdges || !hasExtraTargets
      ? uniqueTargets
      : uniqueTargets.slice(0, 2);

  const directDrugRefs = candidate.literature.classifiedRecords.filter(
    (r) => r.queryScope === 'drug_and_disease'
  );
  const targetOnlyRefs = candidate.literature.classifiedRecords.filter(
    (r) => r.queryScope === 'target_and_disease'
  );

  const renderClassifiedRecord = (ref: ClassifiedPubMedRecord) => {
    const offDisease = isClassifiedOffDisease(ref);
    const isSafety = ref.evidenceClass === 'safety_or_adverse_event';

    return (
      <li
        key={ref.pmid}
        className="py-2.5 first:pt-0 last:pb-0 text-xs leading-snug space-y-1"
      >
        <a
          href={ref.pubmedUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`font-medium hover:text-sky-800 hover:underline underline-offset-2 ${
            offDisease ? 'text-slate-500' : 'text-slate-900'
          }`}
        >
          {ref.title}
        </a>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
          <span className="font-mono text-sky-800">PMID:{ref.pmid}</span>
          <span aria-hidden="true">·</span>
          <span>{ref.journal}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{ref.year}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          <span
            className={`font-medium ${
              offDisease
                ? 'text-rose-700'
                : isSafety
                  ? 'text-amber-800'
                  : 'text-slate-700'
            }`}
          >
            {formatEvidenceClassLabel(ref.evidenceClass)}
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span
            className={
              ref.diseaseMatch === 'direct'
                ? 'font-medium text-emerald-800'
                : offDisease
                  ? 'font-medium text-rose-700'
                  : 'text-slate-600'
            }
          >
            {formatDiseaseMatchLabel(ref.diseaseMatch)}
          </span>
          {ref.classificationMethod === 'deterministic_fallback' && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-500">Metadata fallback</span>
            </>
          )}
        </div>
        {offDisease && (
          <p className="text-[11px] font-medium text-rose-700">
            Off-disease / unrelated — excluded from direct efficacy support
          </p>
        )}
        <p className="text-[11px] leading-relaxed text-slate-600">
          {ref.rationale}
        </p>
      </li>
    );
  };

  return (
    <article
      className={`rounded-xl border bg-white transition-colors ${
        isSelectedForCompare
          ? 'border-[#06B6D4] ring-2 ring-cyan-500/20'
          : 'border-slate-200'
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span
              className={`font-semibold ${tierTextTone(candidate.candidateAssessment.tier)}`}
            >
              {candidate.candidateAssessment.tierLabel}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span
              className={`font-medium ${categoryTextTone(candidate.assessment.category)}`}
            >
              {candidate.assessment.category}
            </span>
            {candidate.withdrawnFlag && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-semibold text-rose-700">
                  Withdrawn Flag
                </span>
              </>
            )}
            {candidate.blackBoxWarning && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-semibold text-amber-800">
                  Black Box Warning
                </span>
              </>
            )}
            {candidate.clinicalTrials && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                {candidate.clinicalTrials.status === 'unavailable' ? (
                  <span
                    title={
                      candidate.clinicalTrials.note ||
                      'ClinicalTrials.gov API v2 unavailable'
                    }
                    className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-500"
                  >
                    Trials: Unavailable
                  </span>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                      candidate.clinicalTrials.terminatedOrWithdrawnCount > 0 &&
                      candidate.clinicalTrials.activeCount === 0
                        ? 'border-rose-200 bg-rose-50 text-rose-800'
                        : candidate.clinicalTrials.activeCount > 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : candidate.clinicalTrials.studies.length > 0
                            ? 'border-cyan-200 bg-cyan-50 text-[#0E7490]'
                            : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <span>
                      Trials: {candidate.clinicalTrials.studies.length}
                    </span>
                    {candidate.clinicalTrials.activeCount > 0 && (
                      <span className="text-emerald-700">
                        ({candidate.clinicalTrials.activeCount} active)
                      </span>
                    )}
                    {candidate.clinicalTrials.terminatedOrWithdrawnCount > 0 && (
                      <span className="text-rose-700">
                        ({candidate.clinicalTrials.terminatedOrWithdrawnCount}{' '}
                        term/withdrawn)
                      </span>
                    )}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="font-display text-lg font-bold text-slate-900">
              {candidate.drugName}
            </h3>
            <a
              href={candidate.chemblUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-xs text-sky-800 hover:underline underline-offset-2"
            >
              <span>{candidate.moleculeChemblId}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
            <span>{candidate.moleculeType}</span>
            <span aria-hidden="true">·</span>
            <span>
              {formatPhase(candidate.maxPhase, candidate.firstApprovalYear)}
            </span>
            {routes.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{routes.join(' / ')}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700 tabular-nums">
              {candidate.targetCount}{' '}
              {candidate.targetCount === 1 ? 'target' : 'targets'} /{' '}
              {candidate.mechanismCount}{' '}
              {candidate.mechanismCount === 1 ? 'mechanism' : 'mechanisms'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700">
              {targetSymbolsList.join(', ')}
            </span>
          </div>

          <div className="pt-1">
            <Chembl2DStructureToggle
              chemblId={candidate.moleculeChemblId}
              drugName={candidate.drugName}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 self-start shrink-0 print-hidden">
          {onToggleCompare && (
            <label
              title={
                compareDisabled && !isSelectedForCompare
                  ? 'Maximum 4 candidates can be compared at once'
                  : 'Select to compare side by side (2–4 candidates)'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors select-none whitespace-nowrap ${
                isSelectedForCompare
                  ? 'border-cyan-300 bg-cyan-50 text-[#0E7490]'
                  : compareDisabled
                    ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-cyan-300 hover:text-slate-900 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={isSelectedForCompare}
                disabled={compareDisabled && !isSelectedForCompare}
                onChange={() => onToggleCompare(candidate.moleculeChemblId)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#0E7490] cursor-pointer disabled:cursor-not-allowed"
              />
              <span>Compare</span>
            </label>
          )}

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{expanded ? 'Collapse details' : 'Expand details'}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-200 px-5 py-5 sm:px-6 space-y-6">
          {/* Deterministic 5-Row Evidence Availability Checklist (Evaluated Pre-Gemini) */}
          <div className="rounded-lg border border-slate-200 overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
              <h4 className="text-xs font-semibold text-slate-900">
                Evidence Availability Checklist
              </h4>
              <span className="text-[11px] text-slate-500">
                Deterministic pre-Gemini audit · Tier:{' '}
                <span
                  className={`font-semibold ${tierTextTone(candidate.candidateAssessment.tier)}`}
                >
                  {candidate.candidateAssessment.tierLabel}
                </span>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <tbody className="divide-y divide-slate-100">
                  {candidate.candidateAssessment.evidenceChecklist.map(
                    (row) => (
                      <tr key={row.key} className="align-top">
                        <td className="py-2 pl-4 pr-3 font-medium text-slate-800 whitespace-nowrap w-[190px]">
                          {row.label}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap w-[135px]">
                          <span className={checklistStatusTone(row.status)}>
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2 pl-3 pr-4 text-slate-600 leading-relaxed">
                          {row.detail}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Three-Layer Evidence Breakdown Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:divide-x lg:divide-slate-200">
            {/* Layer 1: Established Drug-Target Relationships (ChEMBL) */}
            <div className="space-y-3 lg:pr-5">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  1. Established Drug–Target Relationships
                </h4>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  ChEMBL · {candidate.edges.length}{' '}
                  {candidate.edges.length === 1 ? 'edge' : 'edges'}
                </span>
              </div>

              <ul className="divide-y divide-slate-100 text-xs">
                {visibleEdges.map((edge) => (
                  <li
                    key={edge.edgeId}
                    className="py-2.5 first:pt-0 last:pb-0 space-y-1"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="font-mono font-semibold text-slate-900">
                        {edge.targetSymbol}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {edge.targetEnsg} · {edge.targetChemblId}
                      </span>
                    </div>
                    <p className="font-medium text-slate-800">
                      {edge.mechanismOfAction}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      {edge.actionType && (
                        <>
                          <span className="font-mono text-slate-700">
                            {edge.actionType}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>{formatInteractionLabel(edge)}</span>
                      {edge.directInteraction === false && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-800">
                            Indirect MoA flag
                          </span>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              {hasExtraEdges && (
                <button
                  type="button"
                  onClick={() => setShowAllEdges((prev) => !prev)}
                  aria-expanded={showAllEdges}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 hover:underline underline-offset-2 cursor-pointer"
                >
                  {showAllEdges ? (
                    <>
                      <span>Show fewer relationships</span>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      <span>
                        Show all {candidate.edges.length} drug–target
                        relationships
                      </span>
                      <ChevronDown
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </>
                  )}
                </button>
              )}

              <dl className="border-t border-slate-100 pt-2.5 text-xs">
                <dt className="text-slate-500">
                  Recorded Indications (ChEMBL)
                </dt>
                <dd className="mt-0.5 text-slate-700 leading-relaxed">
                  {candidate.knownIndications.length > 0
                    ? candidate.knownIndications
                        .slice(0, 5)
                        .map((i) => i.efoTerm || i.meshHeading)
                        .filter(Boolean)
                        .join(' · ')
                    : 'No structured clinical indications recorded in ChEMBL.'}
                </dd>
              </dl>

              <p className="text-[11px] leading-relaxed text-slate-500">
                Confirms pharmacological activity on{' '}
                <span className="font-mono">{targetSymbolsList.join(', ')}</span>;
                does not independently prove therapeutic efficacy in{' '}
                {diseaseName}.
              </p>
            </div>

            {/* Layer 2: Target-Disease Biological Associations (Open Targets) */}
            <div className="space-y-3 border-t border-slate-100 pt-4 lg:border-t-0 lg:pt-0 lg:px-5">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  2. Target–Disease Associations
                </h4>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  Open Targets · {candidate.targetCount}{' '}
                  {candidate.targetCount === 1 ? 'target' : 'targets'}
                </span>
              </div>

              <ul className="divide-y divide-slate-100 text-xs">
                {visibleTargets.map((targetEdge) => {
                  const targetRecord = targetsByEnsembl?.get(
                    targetEdge.targetEnsg
                  );
                  const profile = targetRecord?.evidenceProfile;

                  return (
                    <li
                      key={targetEdge.targetEnsg}
                      className="py-2.5 first:pt-0 last:pb-0 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <a
                          href={targetEdge.openTargetsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-semibold text-sky-800 hover:underline"
                        >
                          <span>{targetEdge.targetSymbol}</span>
                          <ExternalLink
                            className="h-2.5 w-2.5"
                            aria-hidden="true"
                          />
                        </a>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Rank #
                            {String(targetEdge.targetAssociationRank).padStart(
                              2,
                              '0'
                            )}
                          </span>
                          {onInspectTargetProfile && (
                            <>
                              <span
                                className="text-slate-300"
                                aria-hidden="true"
                              >
                                ·
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onInspectTargetProfile(targetEdge.targetEnsg)
                                }
                                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-800 hover:underline underline-offset-2 cursor-pointer"
                              >
                                <span>6D profile</span>
                                <ArrowUpRight
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <p className="text-slate-800">{targetEdge.targetName}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {targetEdge.targetEnsg}
                        {targetEdge.uniprotId
                          ? ` · UniProt ${targetEdge.uniprotId}`
                          : ''}
                      </p>

                      {profile ? (
                        <div className="text-[11px] leading-relaxed text-slate-600">
                          <span className="text-slate-500">
                            6D Profile:{' '}
                          </span>
                          Genetic:{' '}
                          <span className="font-medium text-slate-800">
                            {profile.geneticEvidence.label}
                          </span>
                          {' · '}Molecular:{' '}
                          <span className="font-medium text-slate-800">
                            {profile.molecularEvidence.label}
                          </span>
                          {' · '}Tractability:{' '}
                          <span className="font-medium text-slate-800">
                            {profile.tractability.label}
                          </span>
                          {' · '}Diversity:{' '}
                          <span className="font-medium text-slate-800">
                            {profile.evidenceDiversity.label}
                          </span>
                        </div>
                      ) : (
                        <div className="text-slate-700">
                          <span className="text-slate-500">Evidence: </span>
                          {targetEdge.evidenceDatatypes.length > 0
                            ? targetEdge.evidenceDatatypes.join(' · ')
                            : 'General disease association'}
                        </div>
                      )}

                      {targetEdge.pathways.length > 0 && (
                        <div className="text-slate-600 leading-relaxed">
                          <span className="text-slate-500">Pathways: </span>
                          {targetEdge.pathways.slice(0, 3).join(' · ')}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {hasExtraTargets && !hasExtraEdges && (
                <button
                  type="button"
                  onClick={() => setShowAllEdges((prev) => !prev)}
                  aria-expanded={showAllEdges}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 hover:underline underline-offset-2 cursor-pointer"
                >
                  {showAllEdges
                    ? 'Show fewer targets'
                    : `Show all ${uniqueTargets.length} linked targets`}
                </button>
              )}
            </div>

            {/* Layer 3: Published Literature Evidence (PubMed) */}
            <div className="space-y-3 border-t border-slate-100 pt-4 lg:border-t-0 lg:pt-0 lg:pl-5">
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">
                    3. Published Literature
                  </h4>
                  <a
                    href={candidate.literature.pubmedSearchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-800 hover:underline tabular-nums"
                  >
                    <span>
                      {candidate.literature.totalDrugDiseaseHits.toLocaleString()}{' '}
                      raw hits
                    </span>
                    <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                  </a>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                  <span className="font-mono font-medium text-slate-800">
                    {candidate.literature.directDiseaseRelevantCount} direct
                    disease-relevant
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono">
                    {candidate.literature.classifiedRecords.length} classified
                  </span>
                  {candidate.literature.offDiseaseCount > 0 && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono font-medium text-rose-700">
                        {candidate.literature.offDiseaseCount} off-disease
                        flagged
                      </span>
                    </>
                  )}
                </div>
              </div>

              {directDrugRefs.length > 0 ? (
                <ul className="divide-y divide-slate-100">
                  {directDrugRefs.map((ref) => renderClassifiedRecord(ref))}
                </ul>
              ) : (
                <div className="space-y-2.5 text-xs">
                  <p className="text-slate-600">
                    No direct PubMed publications found matching both{' '}
                    <span className="font-medium text-slate-800">
                      {candidate.drugName}
                    </span>{' '}
                    and{' '}
                    <span className="font-medium text-slate-800">
                      {diseaseName}
                    </span>{' '}
                    in title or abstract.
                  </p>

                  {targetOnlyRefs.length > 0 && (
                    <div className="border-t border-slate-100 pt-2.5 space-y-2.5">
                      <p className="text-[11px] font-medium text-slate-500">
                        Target–Disease Biology Context Only (
                        {targetSymbolsList[0] || 'linked target'}, not drug
                        efficacy):
                      </p>
                      <ul className="divide-y divide-slate-100">
                        {targetOnlyRefs.map((ref) =>
                          renderClassifiedRecord(ref)
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ClinicalTrials.gov API v2 Reality Check */}
          {candidate.clinicalTrials && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">
                    ClinicalTrials.gov v2 Reality Check
                  </h4>
                  {candidate.clinicalTrials.status === 'ok' ? (
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {candidate.clinicalTrials.studies.length}{' '}
                      {candidate.clinicalTrials.studies.length === 1
                        ? 'study'
                        : 'studies'}
                      {candidate.clinicalTrials.activeCount > 0
                        ? ` · ${candidate.clinicalTrials.activeCount} active`
                        : ''}
                      {candidate.clinicalTrials.completedCount > 0
                        ? ` · ${candidate.clinicalTrials.completedCount} completed`
                        : ''}
                      {candidate.clinicalTrials.terminatedOrWithdrawnCount > 0
                        ? ` · ${candidate.clinicalTrials.terminatedOrWithdrawnCount} terminated/withdrawn`
                        : ''}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                      Unavailable
                    </span>
                  )}
                </div>

                <a
                  href={candidate.clinicalTrials.searchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0E7490] hover:underline"
                >
                  <span>Search ClinicalTrials.gov</span>
                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                </a>
              </div>

              {candidate.clinicalTrials.status === 'unavailable' ? (
                <p className="text-xs text-slate-500">
                  {candidate.clinicalTrials.note ||
                    'ClinicalTrials.gov API v2 lookup was unavailable for this candidate.'}
                </p>
              ) : candidate.clinicalTrials.studies.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No registered ClinicalTrials.gov studies returned for{' '}
                  <span className="font-medium text-slate-700">
                    {candidate.drugName}
                  </span>{' '}
                  in{' '}
                  <span className="font-medium text-slate-700">
                    {diseaseName}
                  </span>
                  .
                </p>
              ) : (
                <ul className="divide-y divide-slate-200/70">
                  {candidate.clinicalTrials.studies.map((study) => (
                    <li
                      key={study.nctId}
                      className="py-2 first:pt-0 last:pb-0 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <a
                            href={study.studyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0E7490] hover:underline"
                          >
                            <span>{study.nctId}</span>
                            <ExternalLink
                              className="h-2.5 w-2.5"
                              aria-hidden="true"
                            />
                          </a>
                          <span
                            className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${trialStatusBadgeClass(
                              study.overallStatus
                            )}`}
                          >
                            {formatTrialStatusLabel(study.overallStatus)}
                          </span>
                          {study.phases.length > 0 && (
                            <span className="font-mono text-[10.5px] text-slate-600">
                              {study.phases
                                .map(formatTrialPhaseLabel)
                                .join(' / ')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-snug text-slate-700">
                          {study.briefTitle}
                        </p>
                      </div>
                      {study.startDate && (
                        <span className="font-mono text-[10.5px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                          Started {study.startDate}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Evidence Assessment, Limitations & Risk Flags */}
          <div className="border-t border-slate-200 pt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-900">
                  Deterministic Tier Rationale ({candidate.candidateAssessment.tierLabel})
                </h4>
                <p className="text-xs leading-relaxed text-slate-700">
                  {candidate.candidateAssessment.tierRationale}
                </p>
              </div>
              <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                <h4 className="text-xs font-semibold text-slate-900">
                  Evidence Assessment Basis
                </h4>
                <p className="text-xs leading-relaxed text-slate-600">
                  {candidate.assessment.categoryBasis}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {candidate.assessment.riskFlags.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Safety & Translational Risk Flags</span>
                  </h4>
                  <ul className="space-y-1 text-xs leading-relaxed text-rose-900/90">
                    {candidate.assessment.riskFlags.map((flag, i) => (
                      <li key={i} className="flex gap-2">
                        <span aria-hidden="true">—</span>
                        <span>{flag}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-900">
                  Methodological Limitations
                </h4>
                <ul className="space-y-1 text-xs leading-relaxed text-slate-600">
                  {candidate.assessment.limitations.map((lim, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-slate-400" aria-hidden="true">
                        —
                      </span>
                      <span>{lim}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Clearly Separated Gemini Interpretation */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/75 p-4">
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-900">
                Gemini Grounded Interpretation
              </h4>
              <span className="text-[11px] font-medium text-sky-800">
                Synthesized from Retrieved Evidence Only
              </span>
            </div>

            {candidate.geminiInterpretation ? (
              <div className="grid grid-cols-1 gap-4 text-xs leading-relaxed text-slate-700 md:grid-cols-3">
                <div>
                  <p className="font-medium text-slate-900 mb-1">
                    Mechanistic Link
                  </p>
                  <p>{candidate.geminiInterpretation.mechanisticRationale}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-900 mb-1">
                    Evidence Appraisal
                  </p>
                  <p>{candidate.geminiInterpretation.evidenceSynthesis}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-900 mb-1">
                    Key Uncertainties
                  </p>
                  <p>{candidate.geminiInterpretation.keyUncertainties}</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Gemini interpretation was not generated for this candidate. All
                retrieved Open Targets, ChEMBL, and PubMed records above remain
                available for direct review.
              </p>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
