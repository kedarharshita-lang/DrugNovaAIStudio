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
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from 'lucide-react';
import type {
  EvidenceCategory,
  RepurposingCandidate,
} from '../../shared/types.ts';

interface CandidateCardProps {
  candidate: RepurposingCandidate;
  diseaseName: string;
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

export function CandidateCard({ candidate, diseaseName }: CandidateCardProps) {
  const [expanded, setExpanded] = useState(true);

  const routes: string[] = [];
  if (candidate.oral) routes.push('Oral');
  if (candidate.parenteral) routes.push('Parenteral');

  const directDrugRefs = candidate.literature.retrievedReferences.filter(
    (r) => r.queryScope === 'drug_and_disease'
  );
  const targetOnlyRefs = candidate.literature.retrievedReferences.filter(
    (r) => r.queryScope === 'target_and_disease'
  );

  return (
    <article className="rounded-xl border border-slate-200 bg-white">
      {/* Header Row */}
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span
              className={`font-semibold ${categoryTextTone(candidate.assessment.category)}`}
            >
              {candidate.assessment.category}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-medium text-slate-600">
              {candidate.assessment.repurposingStatus}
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
            <span className="font-mono text-slate-700">
              Target: {candidate.mechanism.targetSymbol}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>{expanded ? 'Collapse details' : 'Expand details'}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-slate-200 px-5 py-5 sm:px-6 space-y-6">
          {/* Three-Layer Evidence Breakdown Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:divide-x lg:divide-slate-200">
            {/* Layer 1: Established Drug-Target Relationship (ChEMBL) */}
            <div className="space-y-2.5 lg:pr-5">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  1. Established Drug–Target Relationship
                </h4>
                <span className="font-mono text-[11px] text-slate-500">
                  ChEMBL
                </span>
              </div>

              <dl className="space-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Mechanism of Action</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {candidate.mechanism.mechanismOfAction}
                  </dd>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {candidate.mechanism.actionType && (
                    <div>
                      <dt className="text-slate-500">Action Type</dt>
                      <dd className="font-mono text-slate-800">
                        {candidate.mechanism.actionType}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-slate-500">Interaction</dt>
                    <dd className="text-slate-800">
                      {candidate.mechanism.directInteraction === true
                        ? 'Direct binding'
                        : candidate.mechanism.directInteraction === false
                          ? 'Indirect mechanism'
                          : 'Unspecified'}
                    </dd>
                  </div>
                </div>

                <div>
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
                </div>
              </dl>

              <p className="text-[11px] leading-relaxed text-slate-500 pt-1">
                Confirms pharmacological activity on{' '}
                <span className="font-mono">{candidate.mechanism.targetSymbol}</span>;
                does not independently prove therapeutic efficacy in {diseaseName}.
              </p>
            </div>

            {/* Layer 2: Target-Disease Biological Association (Open Targets) */}
            <div className="space-y-2.5 border-t border-slate-100 pt-4 lg:border-t-0 lg:pt-0 lg:px-5">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  2. Target–Disease Association
                </h4>
                <a
                  href={candidate.targetDiseaseContext.openTargetsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-800 hover:underline"
                >
                  <span>Open Targets</span>
                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                </a>
              </div>

              <dl className="space-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Molecular Target</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    <span className="font-mono">
                      {candidate.targetDiseaseContext.approvedSymbol}
                    </span>{' '}
                    — {candidate.targetDiseaseContext.approvedName}
                  </dd>
                  <dd className="font-mono text-[11px] text-slate-500">
                    {candidate.targetDiseaseContext.ensemblId}
                    {candidate.mechanism.uniprotId
                      ? ` · UniProt ${candidate.mechanism.uniprotId}`
                      : ''}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">
                    Open Targets Evidence Modalities
                  </dt>
                  <dd className="mt-0.5 text-slate-800">
                    {candidate.targetDiseaseContext.evidenceDatatypes.length > 0
                      ? candidate.targetDiseaseContext.evidenceDatatypes.join(' · ')
                      : 'General disease association'}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Associated Reactome Pathways</dt>
                  <dd className="mt-0.5 text-slate-700 leading-relaxed">
                    {candidate.targetDiseaseContext.pathways.length > 0
                      ? candidate.targetDiseaseContext.pathways
                          .slice(0, 4)
                          .join(' · ')
                      : 'No Reactome pathways annotated in Open Targets.'}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Layer 3: Published Literature Evidence (PubMed) */}
            <div className="space-y-2.5 border-t border-slate-100 pt-4 lg:border-t-0 lg:pt-0 lg:pl-5">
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
                    PubMed hits
                  </span>
                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                </a>
              </div>

              {directDrugRefs.length > 0 ? (
                <ul className="space-y-2.5">
                  {directDrugRefs.map((ref) => (
                    <li key={ref.pmid} className="text-xs leading-snug">
                      <a
                        href={ref.pubmedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-slate-900 hover:text-sky-800 hover:underline underline-offset-2"
                      >
                        {ref.title}
                      </a>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                        <span className="font-mono text-sky-800">
                          PMID:{ref.pmid}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ref.journal}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{ref.pubDate}</span>
                      </div>
                    </li>
                  ))}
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
                    <div className="border-t border-slate-100 pt-2 space-y-2">
                      <p className="text-[11px] font-medium text-slate-500">
                        Target–Disease Biology Context Only (
                        {candidate.mechanism.targetSymbol}, not drug efficacy):
                      </p>
                      <ul className="space-y-2">
                        {targetOnlyRefs.map((ref) => (
                          <li key={ref.pmid} className="text-xs leading-snug">
                            <a
                              href={ref.pubmedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-slate-700 hover:text-sky-800 hover:underline underline-offset-2"
                            >
                              {ref.title}
                            </a>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              PMID:{ref.pmid} · {ref.journal} ({ref.pubDate})
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Evidence Assessment, Limitations & Risk Flags */}
          <div className="border-t border-slate-200 pt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-900">
                Evidence Assessment Basis
              </h4>
              <p className="text-xs leading-relaxed text-slate-700">
                {candidate.assessment.categoryBasis}
              </p>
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
