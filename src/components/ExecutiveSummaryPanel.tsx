/**
 * Executive Summary Panel compiled by the Program Lead Agent.
 *
 * UI hierarchy & readability design:
 *  - Primary MONDO/EFO badge paired with a compact Ontology Resolution popover
 *    for cross-references and selectionReason.
 *  - 4 KPI cards with subtle top accent rules (tabular numerals, no composite score).
 *  - Strict separation of Retrieved Biological Evidence vs. Gemini Interpretation.
 *  - 4-tab Evidence-Linked Gemini Synthesis (Summary, Contradictions, Gaps, Next Steps)
 *    with short claim rows, clickable verified ID pills, and expandable rationales.
 */

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  ShieldCheck,
} from 'lucide-react';
import { formatOntologyRelationLabel } from '../../shared/evidenceLabels.ts';
import type { AnalysisReport } from '../../shared/types.ts';

interface ExecutiveSummaryPanelProps {
  report: AnalysisReport;
}

export function ExecutiveSummaryPanel({ report }: ExecutiveSummaryPanelProps) {
  const { disease, targets, candidates, executiveSummary } = report;
  const { ontologyResolution } = disease;
  const [ontologyOpen, setOntologyOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ontologyOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setOntologyOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOntologyOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [ontologyOpen]);

  const repurposingCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Repurposing Candidate'
  ).length;
  const precedentCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Existing Clinical Precedent'
  ).length;
  const totalClassifiedPmids = candidates.reduce(
    (sum, c) => sum + c.literature.classifiedRecords.length,
    0
  );
  const totalDirectRelevantPmids = candidates.reduce(
    (sum, c) => sum + c.literature.directDiseaseRelevantCount,
    0
  );
  const totalOffDiseasePmids = candidates.reduce(
    (sum, c) => sum + c.literature.offDiseaseCount,
    0
  );

  return (
    <div className="space-y-6">
      {/* Disease Profile Header with Compact Primary Ontology Badge + Cross-Ref Popover */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {/* Primary MONDO/EFO Badge */}
              <a
                href={disease.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-900 hover:bg-sky-100 transition-colors"
              >
                <span>{ontologyResolution.primaryId}</span>
                <ExternalLink className="h-3 w-3 text-sky-700" aria-hidden="true" />
              </a>

              {/* Compact Ontology Resolution & Cross-References Popover Toggle */}
              <div ref={popoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setOntologyOpen((prev) => !prev)}
                  aria-expanded={ontologyOpen}
                  aria-haspopup="dialog"
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <Info className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  <span>
                    {ontologyResolution.crossRefs.length > 0
                      ? `Ontology · +${ontologyResolution.crossRefs.length} cross-ref${
                          ontologyResolution.crossRefs.length === 1 ? '' : 's'
                        }`
                      : 'Ontology rationale'}
                  </span>
                  {ontologyOpen ? (
                    <ChevronUp className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  )}
                </button>

                {ontologyOpen && (
                  <div
                    role="dialog"
                    aria-label="Ontology resolution details"
                    className="absolute left-0 z-30 mt-2 w-[340px] max-w-[calc(100vw-3rem)] rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:w-[440px] space-y-3 text-xs"
                  >
                    <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-2">
                      <span className="font-semibold text-slate-900">
                        Ontology Resolution
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {ontologyResolution.primaryId} ·{' '}
                        {ontologyResolution.primaryAssociationCount.toLocaleString()}{' '}
                        targets
                      </span>
                    </div>

                    <p className="leading-relaxed text-slate-600">
                      {ontologyResolution.selectionReason}
                    </p>

                    {ontologyResolution.crossRefs.length > 0 && (
                      <div className="border-t border-slate-100 pt-2.5 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Cross-Referenced IDs (
                          {ontologyResolution.crossRefs.length})
                        </p>
                        <ul className="divide-y divide-slate-100">
                          {ontologyResolution.crossRefs.map((ref) => (
                            <li
                              key={ref.id}
                              className="py-1.5 first:pt-0 last:pb-0 flex items-baseline justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-slate-800">
                                  {ref.id}
                                </span>
                                <span className="ml-1.5 text-slate-600">
                                  {ref.label}
                                </span>
                                <p className="text-[11px] text-slate-400">
                                  {formatOntologyRelationLabel(ref.relation)}
                                </p>
                              </div>
                              <span className="font-mono text-[11px] text-slate-600 tabular-nums shrink-0">
                                {ref.associationCount.toLocaleString()}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {ontologyResolution.primaryAssociationCount.toLocaleString()}{' '}
                Open Targets associations
              </span>
            </div>

            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {disease.requestedName}
              {ontologyResolution.primaryLabel.toLowerCase() !==
                disease.requestedName.toLowerCase() && (
                <span className="ml-2 text-base font-normal text-slate-500">
                  ({ontologyResolution.primaryLabel})
                </span>
              )}
            </h2>

            <p className="max-w-4xl text-sm leading-relaxed text-slate-600">
              {disease.description}
            </p>
          </div>
        </div>
      </div>

      {/* 4 Factual KPI Cards with Subtle Top Accent Rules */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 border-t-2 border-t-sky-600/80 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">
            Open Targets Associations
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {ontologyResolution.primaryAssociationCount.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Top {targets.length} evaluated ({ontologyResolution.primaryId})
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-indigo-600/75 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">
            Repurposing Candidates
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {repurposingCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            ChEMBL target-linked drugs
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-600/75 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">
            Clinical Precedent Benchmarks
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {precedentCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Prior indication in disease
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-slate-600/75 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">
            Direct Disease-Relevant PMIDs
          </p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {totalDirectRelevantPmids}
            <span className="ml-1 text-sm font-normal text-slate-400">
              / {totalClassifiedPmids}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Classified PMIDs
            {totalOffDiseasePmids > 0
              ? ` · ${totalOffDiseasePmids} off-disease flagged`
              : ' · 0 off-disease flagged'}
          </p>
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

      {/* 4-Tab Evidence-Linked Gemini Synthesis (Summary, Contradictions, Gaps, Next Steps) */}
      {executiveSummary.geminiStatus === 'completed' &&
        executiveSummary.evidenceLinkedSynthesis && (
          <EvidenceLinkedSynthesisPanel
            synthesis={executiveSummary.evidenceLinkedSynthesis}
          />
        )}
    </div>
  );
}

function getCitationExternalUrl(citation: string): string | null {
  const clean = citation.trim();
  if (/^ENSG\d+$/i.test(clean)) {
    return `https://platform.opentargets.org/target/${encodeURIComponent(clean)}`;
  }
  if (/^CHEMBL\d+$/i.test(clean)) {
    return `https://www.ebi.ac.uk/chembl/explore/compound/${encodeURIComponent(clean)}`;
  }
  const pmidMatch = clean.match(/^PMID:(\d+)$/i);
  if (pmidMatch) {
    return `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmidMatch[1])}/`;
  }
  if (/^NCT\d{8}$/i.test(clean)) {
    return `https://clinicaltrials.gov/study/${encodeURIComponent(clean.toUpperCase())}`;
  }
  if (/^(MONDO|EFO|Orphanet|HP|DOID)[:_]\d+$/i.test(clean)) {
    return `https://platform.opentargets.org/disease/${encodeURIComponent(
      clean.replace(':', '_')
    )}`;
  }
  return null;
}

function CitationPills({ citations }: { citations: string[] }) {
  if (citations.length === 0) {
    return (
      <span className="font-mono text-[11px] text-slate-400">
        No verified IDs
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {citations.map((cite, idx) => {
        const href = getCitationExternalUrl(cite);
        if (href) {
          return (
            <a
              key={`${cite}-${idx}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-sky-200/90 bg-sky-50/75 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-900 transition-colors hover:border-sky-300 hover:bg-sky-100"
            >
              <span>{cite}</span>
              <ExternalLink
                className="h-2.5 w-2.5 text-sky-700/80"
                aria-hidden="true"
              />
            </a>
          );
        }
        return (
          <span
            key={`${cite}-${idx}`}
            className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700"
          >
            {cite}
          </span>
        );
      })}
    </div>
  );
}

type SynthesisTabId = 'summary' | 'contradictions' | 'gaps' | 'next_steps';

interface NormalizedSynthesisRow {
  id: string;
  headline: string;
  rationale?: string;
  citations: string[];
  tone?: 'default' | 'warning';
}

function splitLongText(text: string): { headline: string; rationale?: string } {
  const trimmed = text.trim();
  if (trimmed.length <= 135) {
    return { headline: trimmed };
  }
  const sentenceBreak = trimmed.indexOf('. ');
  if (sentenceBreak > 30 && sentenceBreak <= 135) {
    return {
      headline: trimmed.slice(0, sentenceBreak + 1),
      rationale: trimmed.slice(sentenceBreak + 2).trim() || undefined,
    };
  }
  const cut = trimmed.lastIndexOf(' ', 125);
  const splitIdx = cut > 60 ? cut : 125;
  return {
    headline: `${trimmed.slice(0, splitIdx).trim()}…`,
    rationale: trimmed,
  };
}

function EvidenceLinkedSynthesisPanel({
  synthesis,
}: {
  synthesis: NonNullable<
    AnalysisReport['executiveSummary']['evidenceLinkedSynthesis']
  >;
}) {
  const [activeTab, setActiveTab] = useState<SynthesisTabId>('summary');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const { validation } = synthesis;

  const tabs: Array<{
    id: SynthesisTabId;
    label: string;
    count: number;
    rows: NormalizedSynthesisRow[];
    emptyText: string;
  }> = [
    {
      id: 'summary',
      label: 'Summary',
      count: synthesis.summaryClaims.length,
      rows: synthesis.summaryClaims.map((item, idx) => {
        const parts = splitLongText(item.claim);
        return {
          id: `summary-${idx}`,
          headline: parts.headline,
          rationale: parts.rationale,
          citations: item.citations,
        };
      }),
      emptyText: 'No summary claims emitted for this run.',
    },
    {
      id: 'contradictions',
      label: 'Contradictions',
      count: synthesis.contradictoryEvidence.length,
      rows: synthesis.contradictoryEvidence.map((item, idx) => ({
        id: `contradictions-${idx}`,
        headline: item.topic,
        rationale: item.conflict,
        citations: item.citations,
        tone: 'warning',
      })),
      emptyText: 'No contradictory evidence flagged across retrieved records.',
    },
    {
      id: 'gaps',
      label: 'Gaps',
      count: synthesis.missingEvidence.length,
      rows: synthesis.missingEvidence.map((item, idx) => {
        const parts = splitLongText(item.gap);
        return {
          id: `gaps-${idx}`,
          headline: parts.headline,
          rationale: parts.rationale,
          citations: item.citations,
        };
      }),
      emptyText: 'No missing evidence gaps listed for this run.',
    },
    {
      id: 'next_steps',
      label: 'Next Steps',
      count: synthesis.researchRecommendations.length,
      rows: synthesis.researchRecommendations.map((item, idx) => ({
        id: `next-${idx}`,
        headline: item.action,
        rationale: item.rationale,
        citations: item.citations,
      })),
      emptyText: 'No follow-up research recommendations listed.',
    },
  ];

  const currentTab = tabs.find((t) => t.id === activeTab) ?? tabs[0];
  const expandableRows = currentTab.rows.filter((r) => Boolean(r.rationale));
  const allExpanded =
    expandableRows.length > 0 &&
    expandableRows.every((r) => Boolean(expandedRows[r.id]));

  const toggleRow = (rowId: string) => {
    setExpandedRows((prev) => ({ ...prev, [rowId]: !prev[rowId] }));
  };

  const toggleAllCurrentTab = () => {
    const nextState = !allExpanded;
    setExpandedRows((prev) => {
      const updated = { ...prev };
      for (const row of expandableRows) {
        updated[row.id] = nextState;
      }
      return updated;
    });
  };

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {/* Header + Citation Guard Audit */}
      <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Evidence-Linked Gemini Synthesis
            </h3>
            <p className="text-xs text-slate-500">
              Citation-validated claims grounded strictly in this run&apos;s
              retrieved identifiers.
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0">
            <ShieldCheck
              className="h-3.5 w-3.5 text-emerald-700"
              aria-hidden="true"
            />
            <span className="font-semibold text-emerald-800">
              {validation.verifiedCitationCount} verified
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span
              className={
                validation.strippedUngroundedCitations.length > 0
                  ? 'font-semibold text-amber-800'
                  : 'text-slate-500'
              }
            >
              {validation.strippedUngroundedCitations.length} stripped
            </span>
          </div>
        </div>

        {/* 4 Switchable Synthesis Tabs + Optional Expand-All Control */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Evidence-linked synthesis sections"
            className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1"
          >
            {tabs.map((tab) => {
              const isSelected = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`ml-1.5 font-mono text-[11px] tabular-nums ${
                      isSelected ? 'text-sky-800' : 'text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {expandableRows.length > 0 && (
            <button
              type="button"
              onClick={toggleAllCurrentTab}
              className="text-xs font-medium text-sky-800 hover:underline underline-offset-2 whitespace-nowrap cursor-pointer"
            >
              {allExpanded ? 'Collapse rationales' : 'Expand all rationales'}
            </button>
          )}
        </div>
      </div>

      {/* Active Tab Short Claim Rows */}
      <div role="tabpanel" className="px-5 py-2 sm:px-6">
        {currentTab.rows.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {currentTab.rows.map((row, idx) => {
              const isExpanded = Boolean(expandedRows[row.id]);
              return (
                <li key={row.id} className="py-3.5 space-y-2">
                  <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="font-mono text-[11px] text-slate-400 pt-0.5 tabular-nums shrink-0">
                        0{idx + 1}
                      </span>
                      <p
                        className={`text-xs leading-relaxed ${
                          row.tone === 'warning'
                            ? 'font-semibold text-amber-900'
                            : 'font-medium text-slate-900'
                        }`}
                      >
                        {row.headline}
                      </p>
                    </div>

                    {row.rationale && (
                      <button
                        type="button"
                        onClick={() => toggleRow(row.id)}
                        aria-expanded={isExpanded}
                        className="inline-flex items-center gap-1 self-start pl-6 lg:pl-0 text-[11px] font-medium text-sky-800 hover:underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>
                          {isExpanded ? 'Hide rationale' : 'View rationale'}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3 w-3" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>

                  {row.rationale && isExpanded && (
                    <p className="pl-6 text-xs leading-relaxed text-slate-600">
                      {row.rationale}
                    </p>
                  )}

                  <div className="pl-6">
                    <CitationPills citations={row.citations} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-6 text-xs text-slate-500">{currentTab.emptyText}</p>
        )}
      </div>
    </div>
  );
}
