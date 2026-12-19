/**
 * Open Targets Associated Genes, Reactome Pathways & 6-Dimension Target Evidence Profiles.
 *
 * Displays all six independent target-level evidence dimensions
 * (geneticEvidence, molecularEvidence, pathwayRelevance, clinicalPrecedent,
 * tractability, evidenceDiversity) with discrete tinted status pills, a thin
 * semantic left accent border per card, and collapsible Reactome/tractability chips —
 * never collapsed into an arbitrary composite score.
 */

import { useMemo, useState } from 'react';
import { Box, ChevronDown, ChevronUp, ExternalLink, Sparkles, X } from 'lucide-react';
import type {
  AlphaFoldStructureMetadata,
  BiologicalTarget,
  DiseaseProfile,
  ReactomeEnrichmentSummary,
  TargetEvidenceDimension,
  TargetEvidenceDimensionState,
} from '../../shared/types.ts';
import { AlphaFoldCard } from './AlphaFoldCard.tsx';

interface TargetLandscapeSectionProps {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  reactomeEnrichment?: ReactomeEnrichmentSummary;
  highlightedTargetEnsg?: string | null;
  onClearHighlight?: () => void;
  onAlphaFoldAudit?: (meta: AlphaFoldStructureMetadata, durationMs: number) => void;
}

type DimensionKey = keyof BiologicalTarget['evidenceProfile'];

const DIMENSION_META: Array<{
  key: DimensionKey;
  title: string;
}> = [
  { key: 'geneticEvidence', title: 'Genetic Evidence' },
  { key: 'molecularEvidence', title: 'Molecular Evidence' },
  { key: 'pathwayRelevance', title: 'Pathway Relevance' },
  { key: 'clinicalPrecedent', title: 'Clinical Precedent' },
  { key: 'tractability', title: 'Tractability' },
  { key: 'evidenceDiversity', title: 'Evidence Diversity' },
];

const INITIAL_PATHWAY_CHIPS = 3;
const INITIAL_TRACTABILITY_CHIPS = 3;
const CHIP_TRUNCATE_THRESHOLD = 36;

/**
 * Maps each independent dimension's discrete state to a compact tinted pill:
 * - emerald/teal for strong evidence or clinical precedent
 * - amber for limited, literature-only, or review states
 * - slate for unknown / absent states
 */
function dimensionPillTone(
  dimensionKey: DimensionKey,
  dimension: TargetEvidenceDimension
): string {
  const normalizedLabel = dimension.label.toLowerCase();
  const isAmberLabel =
    normalizedLabel.includes('literature') ||
    normalizedLabel.includes('review') ||
    normalizedLabel.includes('limited') ||
    normalizedLabel.includes('weak');

  if (dimension.state === 'none') {
    return 'border-slate-200/90 bg-slate-100 text-slate-600';
  }

  if (dimension.state === 'limited' || isAmberLabel) {
    return 'border-amber-200/90 bg-amber-50 text-amber-800';
  }

  if (dimension.state === 'strong') {
    return dimensionKey === 'clinicalPrecedent'
      ? 'border-teal-200/90 bg-teal-50 text-teal-800'
      : 'border-emerald-200/90 bg-emerald-50 text-emerald-800';
  }

  // Moderate / established evidence
  return 'border-teal-200/90 bg-teal-50 text-teal-800';
}

function dimensionStateCode(state: TargetEvidenceDimensionState): string {
  switch (state) {
    case 'strong':
      return 'Strong';
    case 'moderate':
      return 'Moderate';
    case 'limited':
      return 'Limited';
    case 'none':
      return 'Absent';
  }
}

/**
 * Selects a thin 3px left border accent reflecting the target's strongest
 * retrieved evidence tier without collapsing the 6 dimensions into a score.
 */
function cardLeftAccentBorder(
  target: BiologicalTarget,
  isHighlighted: boolean
): string {
  if (isHighlighted) {
    return 'border-l-[#0EA5E9]';
  }

  const profile = target.evidenceProfile;
  if (
    profile.clinicalPrecedent.state === 'strong' ||
    profile.geneticEvidence.state === 'strong'
  ) {
    return 'border-l-emerald-500';
  }

  const states = DIMENSION_META.map(({ key }) => profile[key].state);
  if (states.includes('strong') || states.includes('moderate')) {
    return 'border-l-cyan-500';
  }
  if (states.includes('limited')) {
    return 'border-l-amber-500';
  }
  return 'border-l-slate-300';
}

function DimensionCell({
  dimensionKey,
  title,
  dimension,
}: {
  dimensionKey: DimensionKey;
  title: string;
  dimension: TargetEvidenceDimension;
}) {
  return (
    <div className="p-3.5 sm:p-4 space-y-1.5 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h5 className="text-[11px] font-medium text-slate-500">{title}</h5>
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight whitespace-nowrap ${dimensionPillTone(
            dimensionKey,
            dimension
          )}`}
        >
          {dimension.label}
        </span>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-600">
        <span className="sr-only">
          {dimensionStateCode(dimension.state)}:{' '}
        </span>
        {dimension.detail}
      </p>
    </div>
  );
}

function formatSciStat(val: number | null): string {
  if (val === null) return 'N/A';
  if (val === 0) return '0';
  if (val < 0.001) return val.toExponential(1);
  return val.toFixed(3);
}

function TargetProfileCard({
  target,
  enrichedStIds,
  isHighlighted,
  onClearHighlight,
  onAlphaFoldAudit,
}: {
  target: BiologicalTarget;
  enrichedStIds: Set<string>;
  isHighlighted: boolean;
  onClearHighlight?: () => void;
  onAlphaFoldAudit?: (meta: AlphaFoldStructureMetadata, durationMs: number) => void;
}) {
  const [pathwaysExpanded, setPathwaysExpanded] = useState(false);
  const [tractabilityExpanded, setTractabilityExpanded] = useState(false);
  const [showAlphaFold, setShowAlphaFold] = useState(false);

  const visiblePathways = pathwaysExpanded
    ? target.pathways
    : target.pathways.slice(0, INITIAL_PATHWAY_CHIPS);
  const hiddenPathwayCount = Math.max(
    0,
    target.pathways.length - INITIAL_PATHWAY_CHIPS
  );
  const hasLongPathwayText = target.pathways.some(
    (p) =>
      `${p.pathwayName} (${p.topLevelTerm})`.length > CHIP_TRUNCATE_THRESHOLD
  );
  const showPathwayToggle = hiddenPathwayCount > 0 || hasLongPathwayText;

  const visibleTractability = tractabilityExpanded
    ? target.tractabilitySummary
    : target.tractabilitySummary.slice(0, INITIAL_TRACTABILITY_CHIPS);
  const hiddenTractabilityCount = Math.max(
    0,
    target.tractabilitySummary.length - INITIAL_TRACTABILITY_CHIPS
  );
  const hasLongTractabilityText = target.tractabilitySummary.some(
    (flag) => flag.length > CHIP_TRUNCATE_THRESHOLD
  );
  const showTractabilityToggle =
    hiddenTractabilityCount > 0 || hasLongTractabilityText;

  return (
    <article
      id={`target-profile-${target.ensemblId}`}
      className={`overflow-hidden rounded-xl border border-l-[3px] bg-white transition-colors scroll-mt-24 ${cardLeftAccentBorder(
        target,
        isHighlighted
      )} ${
        isHighlighted
          ? 'border-y-sky-300 border-r-sky-300 ring-2 ring-cyan-500/20'
          : 'border-y-slate-200 border-r-slate-200'
      }`}
    >
      {/* Target Identity Header */}
      <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="font-mono text-xs font-medium text-slate-400 tabular-nums">
              #{String(target.associationRank).padStart(2, '0')}
            </span>
            <a
              href={target.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-base font-bold text-sky-800 hover:underline"
            >
              <span>{target.approvedSymbol}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <span className="text-sm text-slate-700">
              {target.approvedName}
            </span>
            {isHighlighted && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900">
                <span>Selected from candidate</span>
                {onClearHighlight && (
                  <button
                    type="button"
                    onClick={onClearHighlight}
                    aria-label="Clear target highlight"
                    className="ml-0.5 text-sky-700 hover:text-sky-950 cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-slate-500">
            <span>{target.ensemblId}</span>
            <span aria-hidden="true">·</span>
            <span>
              {target.uniprotId
                ? `UniProt ${target.uniprotId}`
                : 'No UniProt mapping'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{target.biotype.replace(/_/g, ' ')}</span>
            {target.evidenceDatasources.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-slate-600">
                  Sources: {target.evidenceDatasources.join(', ')}
                </span>
              </>
            )}
          </div>
        </div>

        {target.uniprotId && (
          <button
            type="button"
            onClick={() => setShowAlphaFold((prev) => !prev)}
            aria-expanded={showAlphaFold}
            className={`inline-flex items-center gap-1.5 self-start rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer print-hidden ${
              showAlphaFold
                ? 'border-cyan-300 bg-cyan-50 text-[#0E7490]'
                : 'border-slate-200 bg-white text-slate-700 hover:border-cyan-300 hover:text-[#0E7490]'
            }`}
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {showAlphaFold ? 'Hide AlphaFold (v6)' : 'AlphaFold Structure (v6)'}
            </span>
          </button>
        )}
      </div>

      {/* On-Demand AlphaFold DB v6 Structure Panel */}
      {showAlphaFold && target.uniprotId && (
        <div className="border-b border-slate-200 bg-slate-50/40 px-5 py-3.5 sm:px-6">
          <AlphaFoldCard
            uniprotId={target.uniprotId}
            targetSymbol={target.approvedSymbol}
            onAuditUpdate={onAlphaFoldAudit}
          />
        </div>
      )}

      {/* Six Independent Target Evidence Dimensions */}
      <div className="grid grid-cols-1 gap-px bg-slate-200/80 sm:grid-cols-2 lg:grid-cols-3">
        {DIMENSION_META.map(({ key, title }) => (
          <DimensionCell
            key={key}
            dimensionKey={key}
            title={title}
            dimension={target.evidenceProfile[key]}
          />
        ))}
      </div>

      {/* Collapsible Reactome Pathways & Tractability Chips Footer */}
      <div className="border-t border-slate-200 bg-slate-50/60 px-5 py-3.5 sm:px-6 space-y-2.5 text-[11px]">
        {/* Reactome Pathways chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-slate-700 mr-1 whitespace-nowrap">
            Reactome Pathways
            {target.pathways.length > 0 ? ` (${target.pathways.length})` : ''}:
          </span>

          {target.pathways.length > 0 ? (
            <>
              {visiblePathways.map((pathway) => {
                const fullLabel = `${pathway.pathwayName} (${pathway.topLevelTerm})`;
                const isEnriched = enrichedStIds.has(pathway.pathwayId);
                return (
                  <a
                    key={`${pathway.pathwayId}-${pathway.pathwayName}`}
                    href={`https://reactome.org/content/detail/${encodeURIComponent(
                      pathway.pathwayId
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={
                      isEnriched
                        ? `${fullLabel} — Enriched in Reactome AnalysisService`
                        : fullLabel
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                      isEnriched
                        ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950 font-medium hover:bg-emerald-100/70'
                        : 'border-cyan-200/80 bg-cyan-50/60 text-slate-700 hover:border-cyan-300'
                    } ${pathwaysExpanded ? '' : 'max-w-[260px] truncate'}`}
                  >
                    <span className={pathwaysExpanded ? '' : 'truncate'}>
                      {pathway.pathwayName}
                      {pathwaysExpanded && pathway.topLevelTerm ? (
                        <span className="text-slate-500">
                          {' '}
                          · {pathway.topLevelTerm}
                        </span>
                      ) : null}
                    </span>
                    {isEnriched && (
                      <span className="rounded bg-emerald-600/15 px-1 py-0.25 text-[9.5px] font-semibold text-emerald-800 shrink-0">
                        Enriched
                      </span>
                    )}
                  </a>
                );
              })}

              {showPathwayToggle && (
                <button
                  type="button"
                  onClick={() => setPathwaysExpanded((prev) => !prev)}
                  aria-expanded={pathwaysExpanded}
                  className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:border-cyan-300 hover:bg-cyan-50/50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {pathwaysExpanded ? (
                    <>
                      <span>Show fewer</span>
                      <ChevronUp className="h-3 w-3" aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      <span>
                        {hiddenPathwayCount > 0
                          ? `+${hiddenPathwayCount} more`
                          : 'Expand details'}
                      </span>
                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                    </>
                  )}
                </button>
              )}
            </>
          ) : (
            <span className="text-slate-500">
              No Reactome pathways listed in Open Targets.
            </span>
          )}
        </div>

        {/* Tractability chips */}
        {target.tractabilitySummary.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200/60 pt-2">
            <span className="font-semibold text-slate-700 mr-1 whitespace-nowrap">
              Tractability ({target.tractabilitySummary.length}):
            </span>
            {visibleTractability.map((flag, idx) => (
              <span
                key={`${flag}-${idx}`}
                title={flag}
                className={`inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 ${
                  tractabilityExpanded ? '' : 'max-w-[220px] truncate'
                }`}
              >
                <span className={tractabilityExpanded ? '' : 'truncate'}>
                  {flag}
                </span>
              </span>
            ))}

            {showTractabilityToggle && (
              <button
                type="button"
                onClick={() => setTractabilityExpanded((prev) => !prev)}
                aria-expanded={tractabilityExpanded}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:border-cyan-300 hover:bg-cyan-50/50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {tractabilityExpanded ? (
                  <>
                    <span>Show fewer</span>
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <span>
                      {hiddenTractabilityCount > 0
                        ? `+${hiddenTractabilityCount} more`
                        : 'Expand flags'}
                    </span>
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function TargetLandscapeSection({
  disease,
  targets,
  reactomeEnrichment,
  highlightedTargetEnsg,
  onClearHighlight,
  onAlphaFoldAudit,
}: TargetLandscapeSectionProps) {
  const enrichedStIds = useMemo(
    () =>
      new Set<string>(
        (reactomeEnrichment?.pathways ?? []).map((p) => p.stId)
      ),
    [reactomeEnrichment]
  );

  if (targets.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-medium text-slate-900">
          No biological targets returned from Open Targets.
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Try selecting a broader disease ontology term or verifying the EFO/MONDO identifier.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Section Header */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 sm:px-6 flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900">
            Open Targets Associated Genes, Pathways & 6-Dimension Evidence Profiles
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Top {targets.length} targets associated with {disease.resolvedName} (
            <span className="font-mono">{disease.primaryId}</span>). Six
            independent evidence dimensions per target — discrete states only,
            never collapsed into a composite score.
          </p>
        </div>
        <a
          href={disease.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 hover:underline whitespace-nowrap shrink-0"
        >
          <span>Open Targets full list</span>
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      {/* Compact Enriched Pathways (Reactome AnalysisService) */}
      {reactomeEnrichment && (
        <div className="rounded-xl border border-cyan-200/80 bg-white overflow-hidden">
          <div className="border-b border-cyan-100 bg-gradient-to-r from-cyan-50/80 via-sky-50/40 to-white px-5 py-3.5 sm:px-6 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles
                className="h-4 w-4 text-[#0E7490] shrink-0"
                aria-hidden="true"
              />
              <div>
                <h4 className="font-display text-sm font-semibold text-[#0F172A]">
                  Enriched Pathways (Reactome)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Over-representation projection across{' '}
                  <span className="font-mono font-medium text-slate-700">
                    {reactomeEnrichment.submittedIdentifiersCount}
                  </span>{' '}
                  top targets via Reactome AnalysisService
                </p>
              </div>
            </div>

            {reactomeEnrichment.status === 'unavailable' ? (
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                Unavailable
              </span>
            ) : (
              <span className="font-mono text-[11px] font-semibold text-[#0E7490] tabular-nums">
                Top {reactomeEnrichment.pathways.length} pathways
              </span>
            )}
          </div>

          <div className="px-5 py-3.5 sm:px-6">
            {reactomeEnrichment.status === 'unavailable' ? (
              <p className="text-xs text-slate-500">
                {reactomeEnrichment.note ||
                  'Reactome AnalysisService was temporarily unavailable for this run.'}
              </p>
            ) : reactomeEnrichment.pathways.length === 0 ? (
              <p className="text-xs text-slate-500">
                No statistically enriched Reactome pathways returned for the
                submitted target list.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {reactomeEnrichment.pathways.map((pathway) => {
                  const significantFdr =
                    pathway.fdr !== null && pathway.fdr <= 0.05;
                  return (
                    <a
                      key={pathway.stId}
                      href={pathway.reactomeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-start justify-between gap-3 rounded-lg border border-slate-200/90 bg-slate-50/40 px-3 py-2 text-xs transition-colors hover:border-cyan-300 hover:bg-cyan-50/30"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-slate-900 group-hover:text-[#0E7490] truncate">
                            {pathway.name}
                          </span>
                          <ExternalLink
                            className="h-3 w-3 text-slate-400 group-hover:text-[#0E7490] shrink-0"
                            aria-hidden="true"
                          />
                        </div>
                        <p className="font-mono text-[10.5px] text-slate-500 tabular-nums">
                          {pathway.stId} · Hits {pathway.found}/{pathway.total}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0 font-mono text-[10px] tabular-nums">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-semibold ${
                            significantFdr
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          FDR {formatSciStat(pathway.fdr)}
                        </span>
                        <span className="text-slate-500">
                          p={formatSciStat(pathway.pValue)}
                        </span>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Target Evidence Profile Cards */}
      <div className="space-y-4">
        {targets.map((target) => (
          <TargetProfileCard
            key={target.ensemblId}
            target={target}
            enrichedStIds={enrichedStIds}
            isHighlighted={highlightedTargetEnsg === target.ensemblId}
            onClearHighlight={onClearHighlight}
            onAlphaFoldAudit={onAlphaFoldAudit}
          />
        ))}
      </div>
    </div>
  );
}
