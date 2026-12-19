/**
 * P2.1 Interactive Target–Drug Network backed by the deterministic in-memory
 * Session Knowledge Graph (buildSessionKG).
 *
 * Palette: Deep Teal (#0E7490), Cyan (#06B6D4), Amber (#F59E0B), Slate (#0F172A).
 * Features:
 *  - Top KG summary strip (nodeCount, edgeCount, counts by all 6 predicates).
 *  - Interactive SVG Disease -> Target -> Drug graph with toggle pills to show/hide
 *    Pathway and SafetyFlag nodes.
 *  - Edge styling by sourceType (solid for curated MoA / assay, dashed for
 *    clinical precedence / literature).
 *  - Amber/red tinted SafetyFlag nodes.
 *  - Click any node to highlight its immediate 1-hop connections and populate a
 *    compact right-side inspector drawer with linked KG edges, 6-dimension target
 *    profile badges, ChEMBL mechanisms, safety flags, and clickable PMIDs.
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  GitBranch,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  formatDiseaseMatchLabel,
  formatEvidenceClassLabel,
} from '../../shared/evidenceLabels.ts';
import { buildSessionKG } from '../../shared/sessionKgBuilder.ts';
import type {
  AlphaFoldStructureMetadata,
  AnalysisReport,
  BiologicalTarget,
  CandidatePriorityTier,
  DrugTargetEdgeSourceType,
  RepurposingCandidate,
  SessionKGEdge,
  SessionKGNode,
  SessionKGPredicate,
  TargetEvidenceDimension,
} from '../../shared/types.ts';
import { AlphaFoldCard } from './AlphaFoldCard.tsx';
import { Chembl2DStructureToggle } from './Chembl2DStructureToggle.tsx';

interface EvidenceNetworkViewProps {
  report: AnalysisReport;
  onInspectTarget: (ensemblId: string) => void;
  onInspectCandidate: (tier?: CandidatePriorityTier) => void;
  onAlphaFoldAudit?: (meta: AlphaFoldStructureMetadata, durationMs: number) => void;
}

type TierFilter = 'all' | CandidatePriorityTier;

const PREDICATE_ORDER: SessionKGPredicate[] = [
  'ASSOCIATED_WITH',
  'PARTICIPATES_IN',
  'TARGETS_WITH_MOA',
  'INDICATED_FOR',
  'IN_TRIAL_FOR',
  'SUPPORTED_BY',
  'HAS_SAFETY_FLAG',
];

const PREDICATE_SHORT_LABELS: Record<SessionKGPredicate, string> = {
  ASSOCIATED_WITH: 'ASSOCIATED_WITH',
  PARTICIPATES_IN: 'PARTICIPATES_IN',
  TARGETS_WITH_MOA: 'TARGETS_WITH_MOA',
  INDICATED_FOR: 'INDICATED_FOR',
  IN_TRIAL_FOR: 'IN_TRIAL_FOR',
  SUPPORTED_BY: 'SUPPORTED_BY',
  HAS_SAFETY_FLAG: 'HAS_SAFETY_FLAG',
};

const TIER_COLORS: Record<
  CandidatePriorityTier,
  { stroke: string; fill: string; badgeClass: string; label: string }
> = {
  mechanistic_repurposing_hypothesis: {
    stroke: '#06B6D4',
    fill: '#ECFEFF',
    badgeClass: 'border-cyan-200 bg-cyan-50 text-sky-900',
    label: 'Mechanistic Repurposing',
  },
  previously_investigated: {
    stroke: '#F59E0B',
    fill: '#FFFBEB',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-900',
    label: 'Previously Investigated',
  },
  existing_treatment: {
    stroke: '#0E7490',
    fill: '#F0FDFA',
    badgeClass: 'border-teal-200 bg-teal-50 text-teal-900',
    label: 'Existing Treatment',
  },
  exploratory_preclinical: {
    stroke: '#64748B',
    fill: '#F8FAFC',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
    label: 'Exploratory Preclinical',
  },
};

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

function dimensionBadgeClass(
  dimension: TargetEvidenceDimension,
  isClinical: boolean
): string {
  const lower = dimension.label.toLowerCase();
  if (dimension.state === 'none') {
    return 'border-slate-200 bg-slate-100 text-slate-600';
  }
  if (
    dimension.state === 'limited' ||
    lower.includes('limited') ||
    lower.includes('literature') ||
    lower.includes('review')
  ) {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  if (dimension.state === 'strong' && !isClinical) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  return 'border-teal-200 bg-teal-50 text-teal-800';
}

function isDashedEdge(
  predicate: SessionKGPredicate,
  sourceType?: DrugTargetEdgeSourceType
): boolean {
  if (
    predicate === 'INDICATED_FOR' ||
    predicate === 'IN_TRIAL_FOR' ||
    predicate === 'SUPPORTED_BY'
  ) {
    return true;
  }
  if (
    sourceType === 'clinical_precedence' ||
    sourceType === 'literature_co_occurrence' ||
    sourceType === 'inferred_fallback'
  ) {
    return true;
  }
  return false;
}

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function maxPhaseLabel(maxPhase: number | null): string {
  if (maxPhase === 4) return 'Phase 4 (Approved)';
  if (maxPhase !== null) return `Phase ${maxPhase}`;
  return 'Preclinical';
}

export function EvidenceNetworkView({
  report,
  onInspectTarget,
  onInspectCandidate,
  onAlphaFoldAudit,
}: EvidenceNetworkViewProps) {
  // Deterministic in-memory Session Knowledge Graph (zero external DBs)
  const kg = useMemo(() => buildSessionKG(report), [report]);

  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [linkedTargetsOnly, setLinkedTargetsOnly] = useState(true);
  const [showPathways, setShowPathways] = useState(false);
  const [showSafetyFlags, setShowSafetyFlags] = useState(
    () => kg.stats.nodeCountsByType.SafetyFlag > 0
  );

  const diseaseNodeId = `disease:${report.disease.ontologyResolution.primaryId}`;
  const [selectedNodeId, setSelectedNodeId] = useState<string>(diseaseNodeId);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const nodesById = useMemo(
    () => new Map<string, SessionKGNode>(kg.nodes.map((n) => [n.id, n])),
    [kg.nodes]
  );

  const targetsByNodeId = useMemo(
    () =>
      new Map<string, BiologicalTarget>(
        report.targets.map((t) => [`target:${t.ensemblId}`, t])
      ),
    [report.targets]
  );

  const candidatesByNodeId = useMemo(
    () =>
      new Map<string, RepurposingCandidate>(
        report.candidates.map((c) => [`drug:${c.moleculeChemblId}`, c])
      ),
    [report.candidates]
  );

  // Filter visible Drug nodes by deterministic tier
  const visibleDrugNodes = useMemo(() => {
    const drugNodes = kg.nodes.filter((n) => n.type === 'Drug');
    if (tierFilter === 'all') return drugNodes;
    return drugNodes.filter((n) => n.metadata.tier === tierFilter);
  }, [kg.nodes, tierFilter]);

  const visibleDrugIdSet = useMemo(
    () => new Set(visibleDrugNodes.map((n) => n.id)),
    [visibleDrugNodes]
  );

  // Target nodes linked via TARGETS_WITH_MOA to visible Drug nodes
  const linkedTargetIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const edge of kg.edges) {
      if (
        edge.predicate === 'TARGETS_WITH_MOA' &&
        visibleDrugIdSet.has(edge.source)
      ) {
        set.add(edge.target);
      }
    }
    return set;
  }, [kg.edges, visibleDrugIdSet]);

  const visibleTargetNodes = useMemo(() => {
    const allTargets = kg.nodes.filter((n) => n.type === 'Target');
    if (!linkedTargetsOnly || linkedTargetIdSet.size === 0) {
      return allTargets;
    }
    return allTargets.filter((n) => linkedTargetIdSet.has(n.id));
  }, [kg.nodes, linkedTargetsOnly, linkedTargetIdSet]);

  const visibleTargetIdSet = useMemo(
    () => new Set(visibleTargetNodes.map((n) => n.id)),
    [visibleTargetNodes]
  );

  // Optional Pathway nodes connected to visible Targets (top 10 by degree to stay crisp)
  const visiblePathwayNodes = useMemo(() => {
    if (!showPathways) return [];
    const degreeCount = new Map<string, number>();
    for (const edge of kg.edges) {
      if (
        edge.predicate === 'PARTICIPATES_IN' &&
        visibleTargetIdSet.has(edge.source)
      ) {
        degreeCount.set(edge.target, (degreeCount.get(edge.target) ?? 0) + 1);
      }
    }
    return kg.nodes
      .filter((n) => n.type === 'Pathway' && degreeCount.has(n.id))
      .sort(
        (a, b) => (degreeCount.get(b.id) ?? 0) - (degreeCount.get(a.id) ?? 0)
      )
      .slice(0, 10);
  }, [kg.nodes, kg.edges, showPathways, visibleTargetIdSet]);

  const visiblePathwayIdSet = useMemo(
    () => new Set(visiblePathwayNodes.map((n) => n.id)),
    [visiblePathwayNodes]
  );

  // Optional SafetyFlag nodes connected to visible Drugs
  const visibleSafetyNodes = useMemo(() => {
    if (!showSafetyFlags) return [];
    const linked = new Set<string>();
    for (const edge of kg.edges) {
      if (
        edge.predicate === 'HAS_SAFETY_FLAG' &&
        visibleDrugIdSet.has(edge.source)
      ) {
        linked.add(edge.target);
      }
    }
    return kg.nodes.filter((n) => n.type === 'SafetyFlag' && linked.has(n.id));
  }, [kg.nodes, kg.edges, showSafetyFlags, visibleDrugIdSet]);

  const visibleSafetyIdSet = useMemo(
    () => new Set(visibleSafetyNodes.map((n) => n.id)),
    [visibleSafetyNodes]
  );

  // Active visible KG edges across currently shown columns
  const visibleGraphEdges = useMemo(() => {
    return kg.edges.filter((edge) => {
      if (edge.predicate === 'ASSOCIATED_WITH') {
        return edge.source === diseaseNodeId && visibleTargetIdSet.has(edge.target);
      }
      if (edge.predicate === 'PARTICIPATES_IN') {
        return (
          showPathways &&
          visibleTargetIdSet.has(edge.source) &&
          visiblePathwayIdSet.has(edge.target)
        );
      }
      if (edge.predicate === 'TARGETS_WITH_MOA') {
        return (
          visibleDrugIdSet.has(edge.source) &&
          visibleTargetIdSet.has(edge.target)
        );
      }
      if (edge.predicate === 'INDICATED_FOR' || edge.predicate === 'IN_TRIAL_FOR') {
        return (
          visibleDrugIdSet.has(edge.source) && edge.target === diseaseNodeId
        );
      }
      if (edge.predicate === 'HAS_SAFETY_FLAG') {
        return (
          showSafetyFlags &&
          visibleDrugIdSet.has(edge.source) &&
          visibleSafetyIdSet.has(edge.target)
        );
      }
      return false;
    });
  }, [
    kg.edges,
    diseaseNodeId,
    visibleTargetIdSet,
    visibleDrugIdSet,
    showPathways,
    visiblePathwayIdSet,
    showSafetyFlags,
    visibleSafetyIdSet,
  ]);

  // Bundle parallel TARGETS_WITH_MOA edges between the same (drug, target) pair for clean SVG strokes
  // while preserving every underlying SessionKGEdge for counts & inspector details
  const moaBundles = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        drugId: string;
        targetId: string;
        edges: SessionKGEdge[];
        hasSolid: boolean;
      }
    >();
    for (const edge of visibleGraphEdges) {
      if (edge.predicate !== 'TARGETS_WITH_MOA') continue;
      const key = `${edge.source}::${edge.target}`;
      const solid = !isDashedEdge(edge.predicate, edge.sourceType);
      const existing = map.get(key);
      if (existing) {
        existing.edges.push(edge);
        if (solid) existing.hasSolid = true;
      } else {
        map.set(key, {
          key,
          drugId: edge.source,
          targetId: edge.target,
          edges: [edge],
          hasSolid: solid,
        });
      }
    }
    return Array.from(map.values());
  }, [visibleGraphEdges]);

  // Compute dynamic column geometry based on active toggles (Pathways / SafetyFlags)
  const columns = useMemo(() => {
    const active: Array<{
      id: 'disease' | 'pathway' | 'target' | 'drug' | 'safety';
      label: string;
      width: number;
    }> = [
      { id: 'disease', label: 'DISEASE', width: 172 },
      ...(showPathways && visiblePathwayNodes.length > 0
        ? [
            {
              id: 'pathway' as const,
              label: `PATHWAYS (${visiblePathwayNodes.length})`,
              width: 172,
            },
          ]
        : []),
      {
        id: 'target',
        label: `TARGETS (${visibleTargetNodes.length})`,
        width: 158,
      },
      {
        id: 'drug',
        label: `DRUGS (${visibleDrugNodes.length})`,
        width: 186,
      },
      ...(showSafetyFlags && visibleSafetyNodes.length > 0
        ? [
            {
              id: 'safety' as const,
              label: `SAFETY FLAGS (${visibleSafetyNodes.length})`,
              width: 158,
            },
          ]
        : []),
    ];

    const colGap = active.length >= 5 ? 62 : active.length === 4 ? 76 : 96;
    const padX = 20;
    let cursorX = padX;
    const placed = active.map((col) => {
      const x = cursorX;
      cursorX += col.width + colGap;
      return { ...col, x };
    });
    const totalWidth = cursorX - colGap + padX;
    return { list: placed, totalWidth };
  }, [
    showPathways,
    showSafetyFlags,
    visiblePathwayNodes.length,
    visibleTargetNodes.length,
    visibleDrugNodes.length,
    visibleSafetyNodes.length,
  ]);

  const colMap = useMemo(
    () => new Map(columns.list.map((c) => [c.id, c])),
    [columns.list]
  );

  const maxRows = Math.max(
    visibleTargetNodes.length,
    visibleDrugNodes.length,
    showPathways ? visiblePathwayNodes.length : 0,
    showSafetyFlags ? visibleSafetyNodes.length : 0,
    3
  );
  const topPadding = 52;
  const bottomPadding = 46;
  const svgHeight = Math.max(390, topPadding + bottomPadding + maxRows * 56);
  const usableHeight = svgHeight - topPadding - bottomPadding;

  const nodeRects = useMemo(() => {
    const rects = new Map<
      string,
      { x: number; y: number; width: number; height: number; cx: number; cy: number }
    >();

    const placeColumn = (
      colId: 'disease' | 'pathway' | 'target' | 'drug' | 'safety',
      nodes: SessionKGNode[],
      height: number
    ) => {
      const col = colMap.get(colId);
      if (!col || nodes.length === 0) return;
      const step = nodes.length > 1 ? usableHeight / nodes.length : usableHeight;
      nodes.forEach((node, idx) => {
        const cy =
          nodes.length === 1
            ? topPadding + usableHeight / 2
            : topPadding + step * idx + step / 2;
        rects.set(node.id, {
          x: col.x,
          y: cy - height / 2,
          width: col.width,
          height,
          cx: col.x + col.width / 2,
          cy,
        });
      });
    };

    const diseaseNode = nodesById.get(diseaseNodeId);
    if (diseaseNode) {
      placeColumn('disease', [diseaseNode], 68);
    }
    placeColumn('pathway', visiblePathwayNodes, 40);
    placeColumn('target', visibleTargetNodes, 42);
    placeColumn('drug', visibleDrugNodes, 42);
    placeColumn('safety', visibleSafetyNodes, 40);

    return rects;
  }, [
    colMap,
    diseaseNodeId,
    nodesById,
    usableHeight,
    visiblePathwayNodes,
    visibleTargetNodes,
    visibleDrugNodes,
    visibleSafetyNodes,
  ]);

  // 1-hop immediate neighborhood for hover/click highlighting
  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const focusNeighbors = useMemo(() => {
    const set = new Set<string>([activeFocusId]);
    for (const edge of visibleGraphEdges) {
      if (edge.source === activeFocusId) set.add(edge.target);
      if (edge.target === activeFocusId) set.add(edge.source);
    }
    return set;
  }, [activeFocusId, visibleGraphEdges]);

  const isNodeHighlighted = (id: string) => {
    if (activeFocusId === diseaseNodeId && !hoveredNodeId) return true;
    return focusNeighbors.has(id);
  };

  const isEdgeHighlighted = (source: string, target: string) => {
    if (activeFocusId === diseaseNodeId && !hoveredNodeId) return true;
    return source === activeFocusId || target === activeFocusId;
  };

  // Selected node & full 1-hop KG edges (including Publication/SUPPORTED_BY edges!)
  const resolvedSelectedId = nodesById.has(selectedNodeId)
    ? selectedNodeId
    : diseaseNodeId;
  const selectedNode = nodesById.get(resolvedSelectedId) ?? null;

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return [];
    return kg.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [kg.edges, selectedNode]);

  const selectedTargetRecord = selectedNode
    ? targetsByNodeId.get(selectedNode.id) ?? null
    : null;
  const selectedCandidateRecord = selectedNode
    ? candidatesByNodeId.get(selectedNode.id) ?? null
    : null;

  const selectedSafetyEdges = useMemo(
    () => selectedNodeEdges.filter((e) => e.predicate === 'HAS_SAFETY_FLAG'),
    [selectedNodeEdges]
  );

  const selectedPublicationEdges = useMemo(
    () => selectedNodeEdges.filter((e) => e.predicate === 'SUPPORTED_BY'),
    [selectedNodeEdges]
  );

  const selectedMoaEdges = useMemo(
    () => selectedNodeEdges.filter((e) => e.predicate === 'TARGETS_WITH_MOA'),
    [selectedNodeEdges]
  );

  const selectedPathwayEdges = useMemo(
    () => selectedNodeEdges.filter((e) => e.predicate === 'PARTICIPATES_IN'),
    [selectedNodeEdges]
  );

  const selectedTrialEdges = useMemo(
    () => selectedNodeEdges.filter((e) => e.predicate === 'IN_TRIAL_FOR'),
    [selectedNodeEdges]
  );

  const curveBetween = (
    a: { x: number; width: number; cy: number },
    b: { x: number; width: number; cy: number }
  ) => {
    const leftToRight = a.x <= b.x;
    const startX = leftToRight ? a.x + a.width : a.x;
    const endX = leftToRight ? b.x : b.x + b.width;
    const midX = (startX + endX) / 2;
    return `M ${startX} ${a.cy} C ${midX} ${a.cy}, ${midX} ${b.cy}, ${endX} ${b.cy}`;
  };

  return (
    <div className="space-y-4">
      {/* Compact Session KG Summary Strip (nodeCount, edgeCount, counts by predicate) */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 sm:px-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div className="inline-flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Session KG</span>
            <span className="font-mono font-bold text-[#0F172A] tabular-nums">
              {kg.stats.nodeCount} nodes
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono font-bold text-[#0E7490] tabular-nums">
              {kg.stats.edgeCount} edges
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 font-mono text-[11px] tabular-nums">
          {PREDICATE_ORDER.map((pred) => {
            const count = kg.stats.edgeCountsByPredicate[pred];
            return (
              <span
                key={pred}
                className="inline-flex items-center gap-1 text-slate-600"
              >
                <span className="text-slate-400">
                  {PREDICATE_SHORT_LABELS[pred]}
                </span>
                <span
                  className={`font-semibold ${
                    pred === 'HAS_SAFETY_FLAG' && count > 0
                      ? 'text-amber-700'
                      : count > 0
                        ? 'text-slate-900'
                        : 'text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Interactive Controls Bar: Optional Pathway & SafetyFlag Toggle Pills + Filters */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 sm:px-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Interactive Target–Drug Network
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            In-memory Session Knowledge Graph grounded strictly in this
            run&apos;s Open Targets, ChEMBL, and PubMed records. Click any node
            to inspect edges and evidence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Optional Pathway node toggle pill */}
          <button
            type="button"
            onClick={() => setShowPathways((prev) => !prev)}
            aria-pressed={showPathways}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              showPathways
                ? 'border-cyan-300 bg-cyan-50 text-[#0E7490]'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <GitBranch className="h-3 w-3" aria-hidden="true" />
            <span>
              Pathways ({kg.stats.nodeCountsByType.Pathway})
            </span>
          </button>

          {/* Optional SafetyFlag node toggle pill */}
          <button
            type="button"
            onClick={() => setShowSafetyFlags((prev) => !prev)}
            aria-pressed={showSafetyFlags}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              showSafetyFlags
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
            <span>
              Safety Flags ({kg.stats.nodeCountsByType.SafetyFlag})
            </span>
          </button>

          <span className="hidden sm:inline text-slate-200" aria-hidden="true">
            |
          </span>

          {/* Drugged vs All targets scope */}
          <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setLinkedTargetsOnly(true)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap cursor-pointer ${
                linkedTargetsOnly
                  ? 'bg-cyan-50 text-[#0E7490] ring-1 ring-cyan-200/90'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Drugged ({linkedTargetIdSet.size})
            </button>
            <button
              type="button"
              onClick={() => setLinkedTargetsOnly(false)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap cursor-pointer ${
                !linkedTargetsOnly
                  ? 'bg-cyan-50 text-[#0E7490] ring-1 ring-cyan-200/90'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All targets ({report.targets.length})
            </button>
          </div>

          <select
            aria-label="Filter network by drug priority tier"
            value={tierFilter}
            onChange={(e) => {
              setTierFilter(e.target.value as TierFilter);
              setSelectedNodeId(diseaseNodeId);
            }}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-[#06B6D4] focus:outline-none"
          >
            <option value="all">All tiers ({report.candidates.length})</option>
            <option value="mechanistic_repurposing_hypothesis">
              Mechanistic Repurposing
            </option>
            <option value="previously_investigated">
              Previously Investigated
            </option>
            <option value="existing_treatment">Existing Treatment</option>
            <option value="exploratory_preclinical">
              Exploratory Preclinical
            </option>
          </select>

          {resolvedSelectedId !== diseaseNodeId && (
            <button
              type="button"
              onClick={() => setSelectedNodeId(diseaseNodeId)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Workspace: Interactive SVG Graph + Compact Right-Side Inspector Drawer */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-start">
        <div className="xl:col-span-8 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${columns.totalWidth} ${svgHeight}`}
              role="img"
              aria-label={`Session Knowledge Graph network for ${report.disease.resolvedName}`}
              className="w-full min-w-[720px] h-auto select-none"
            >
              {/* Column Labels */}
              {columns.list.map((col) => (
                <text
                  key={col.id}
                  x={col.x}
                  y={26}
                  className="fill-slate-400 text-[10.5px] font-semibold tracking-wide"
                >
                  {col.label}
                </text>
              ))}

              {/* Edge Layer 1: Disease --[ASSOCIATED_WITH]--> Target (solid deep teal) */}
              <g>
                {visibleGraphEdges
                  .filter((e) => e.predicate === 'ASSOCIATED_WITH')
                  .map((edge) => {
                    const s = nodeRects.get(edge.source);
                    const t = nodeRects.get(edge.target);
                    if (!s || !t) return null;
                    const highlighted = isEdgeHighlighted(
                      edge.source,
                      edge.target
                    );
                    return (
                      <path
                        key={edge.id}
                        d={curveBetween(s, t)}
                        fill="none"
                        stroke={highlighted ? '#0E7490' : '#CBD5E1'}
                        strokeWidth={highlighted ? 1.6 : 1}
                        strokeOpacity={highlighted ? 0.55 : 0.25}
                      />
                    );
                  })}
              </g>

              {/* Edge Layer 2: Target --[PARTICIPATES_IN]--> Pathway (solid light cyan) */}
              {showPathways && (
                <g>
                  {visibleGraphEdges
                    .filter((e) => e.predicate === 'PARTICIPATES_IN')
                    .map((edge) => {
                      const s = nodeRects.get(edge.source);
                      const t = nodeRects.get(edge.target);
                      if (!s || !t) return null;
                      const highlighted = isEdgeHighlighted(
                        edge.source,
                        edge.target
                      );
                      return (
                        <path
                          key={edge.id}
                          d={curveBetween(s, t)}
                          fill="none"
                          stroke={highlighted ? '#06B6D4' : '#CBD5E1'}
                          strokeWidth={highlighted ? 1.4 : 0.9}
                          strokeOpacity={highlighted ? 0.65 : 0.22}
                        />
                      );
                    })}
                </g>
              )}

              {/* Edge Layer 3: Drug --[INDICATED_FOR / IN_TRIAL_FOR]--> Disease (dashed arc below graph) */}
              <g>
                {(() => {
                  const drugArcs = new Map<string, SessionKGEdge>();
                  for (const edge of visibleGraphEdges) {
                    if (
                      edge.predicate !== 'INDICATED_FOR' &&
                      edge.predicate !== 'IN_TRIAL_FOR'
                    ) {
                      continue;
                    }
                    const key = `${edge.source}::${edge.predicate}`;
                    if (!drugArcs.has(key)) {
                      drugArcs.set(key, edge);
                    }
                  }
                  return Array.from(drugArcs.values()).map((edge, idx) => {
                    const s = nodeRects.get(edge.source);
                    const t = nodeRects.get(edge.target);
                    if (!s || !t) return null;
                    const highlighted = isEdgeHighlighted(
                      edge.source,
                      edge.target
                    );
                    const arcY = svgHeight - 14 - (idx % 3) * 8;
                    const strokeColor =
                      edge.predicate === 'IN_TRIAL_FOR' ? '#10B981' : '#0E7490';
                    return (
                      <path
                        key={edge.id}
                        d={`M ${s.cx} ${s.y + s.height} Q ${(s.cx + t.cx) / 2} ${arcY}, ${t.cx} ${t.y + t.height}`}
                        fill="none"
                        stroke={highlighted ? strokeColor : '#94A3B8'}
                        strokeWidth={highlighted ? 1.5 : 1}
                        strokeDasharray="5 4"
                        strokeOpacity={highlighted ? 0.75 : 0.25}
                      />
                    );
                  });
                })()}
              </g>

              {/* Edge Layer 4: Drug --[TARGETS_WITH_MOA]--> Target (solid for curated MoA/assay, dashed for clinical precedence/literature) */}
              <g>
                {moaBundles.map((bundle) => {
                  const t = nodeRects.get(bundle.targetId);
                  const d = nodeRects.get(bundle.drugId);
                  if (!t || !d) return null;
                  const drugNode = nodesById.get(bundle.drugId);
                  const tier = drugNode?.metadata.tier as
                    | CandidatePriorityTier
                    | undefined;
                  const strokeColor = tier
                    ? TIER_COLORS[tier].stroke
                    : '#06B6D4';
                  const highlighted = isEdgeHighlighted(
                    bundle.drugId,
                    bundle.targetId
                  );
                  const dashed = !bundle.hasSolid;

                  return (
                    <g key={bundle.key}>
                      <path
                        d={curveBetween(t, d)}
                        fill="none"
                        stroke={highlighted ? strokeColor : '#CBD5E1'}
                        strokeWidth={
                          highlighted
                            ? Math.min(3, 1.65 + bundle.edges.length * 0.45)
                            : 1
                        }
                        strokeDasharray={dashed ? '5 4' : undefined}
                        strokeOpacity={highlighted ? 0.88 : 0.22}
                      />
                      {bundle.edges.length > 1 && highlighted && (
                        <g
                          transform={`translate(${(t.x + t.width + d.x) / 2}, ${(t.cy + d.cy) / 2})`}
                        >
                          <circle
                            r="9"
                            fill="#FFFFFF"
                            stroke={strokeColor}
                            strokeWidth="1.25"
                          />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="fill-[#0F172A] font-mono text-[9px] font-bold"
                          >
                            ×{bundle.edges.length}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Edge Layer 5: Drug --[HAS_SAFETY_FLAG]--> SafetyFlag (amber/rose dashed) */}
              {showSafetyFlags && (
                <g>
                  {visibleGraphEdges
                    .filter((e) => e.predicate === 'HAS_SAFETY_FLAG')
                    .map((edge) => {
                      const s = nodeRects.get(edge.source);
                      const t = nodeRects.get(edge.target);
                      if (!s || !t) return null;
                      const isHigh = edge.metadata?.severity === 'high';
                      const highlighted = isEdgeHighlighted(
                        edge.source,
                        edge.target
                      );
                      return (
                        <path
                          key={edge.id}
                          d={curveBetween(s, t)}
                          fill="none"
                          stroke={
                            highlighted
                              ? isHigh
                                ? '#E11D48'
                                : '#F59E0B'
                              : '#CBD5E1'
                          }
                          strokeWidth={highlighted ? 1.6 : 1}
                          strokeDasharray="4 3"
                          strokeOpacity={highlighted ? 0.85 : 0.25}
                        />
                      );
                    })}
                </g>
              )}

              {/* Node Layer 1: Disease */}
              {(() => {
                const node = nodesById.get(diseaseNodeId);
                const rect = nodeRects.get(diseaseNodeId);
                if (!node || !rect) return null;
                const isSelected = resolvedSelectedId === node.id;

                return (
                  <g
                    role="button"
                    tabIndex={0}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setSelectedNodeId(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedNodeId(node.id);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <rect
                      x={rect.x}
                      y={rect.y}
                      width={rect.width}
                      height={rect.height}
                      rx="11"
                      fill="#0F172A"
                      stroke={isSelected ? '#F59E0B' : '#0E7490'}
                      strokeWidth={isSelected ? 2.5 : 1.5}
                    />
                    <text
                      x={rect.x + 12}
                      y={rect.y + 22}
                      className="fill-cyan-300 font-mono text-[9.5px] font-semibold"
                    >
                      {node.subtitle}
                    </text>
                    <text
                      x={rect.x + 12}
                      y={rect.y + 40}
                      className="fill-white text-[11.5px] font-semibold"
                    >
                      {truncateLabel(node.label, 20)}
                    </text>
                    <text
                      x={rect.x + 12}
                      y={rect.y + 56}
                      className="fill-sky-200 font-mono text-[9px]"
                    >
                      {report.disease.ontologyResolution.primaryAssociationCount.toLocaleString()}{' '}
                      targets
                    </text>
                  </g>
                );
              })()}

              {/* Node Layer 2: Optional Pathway Nodes */}
              {showPathways &&
                visiblePathwayNodes.map((node) => {
                  const rect = nodeRects.get(node.id);
                  if (!rect) return null;
                  const isSelected = resolvedSelectedId === node.id;
                  const highlighted = isNodeHighlighted(node.id);
                  const isEnriched = Boolean(node.metadata.isEnriched);

                  return (
                    <g
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                      onClick={() => setSelectedNodeId(node.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedNodeId(node.id);
                        }
                      }}
                      opacity={highlighted ? 1 : 0.3}
                      className="cursor-pointer transition-opacity"
                    >
                      <rect
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.height}
                        rx="8"
                        fill={isEnriched ? '#ECFDF5' : '#F0F9FF'}
                        stroke={
                          isSelected
                            ? '#0F172A'
                            : isEnriched
                              ? '#10B981'
                              : '#06B6D4'
                        }
                        strokeWidth={isSelected ? 2.2 : isEnriched ? 1.5 : 1.2}
                      />
                      <text
                        x={rect.x + 10}
                        y={rect.y + 17}
                        className="fill-[#0F172A] text-[10.5px] font-semibold"
                      >
                        {truncateLabel(node.label, isEnriched ? 15 : 21)}
                      </text>
                      {isEnriched && (
                        <text
                          x={rect.x + rect.width - 8}
                          y={rect.y + 16}
                          textAnchor="end"
                          className="fill-emerald-700 text-[8.5px] font-bold"
                        >
                          Enriched
                        </text>
                      )}
                      <text
                        x={rect.x + 10}
                        y={rect.y + 31}
                        className="fill-slate-500 text-[9px]"
                      >
                        {truncateLabel(node.subtitle ?? 'Reactome', 23)}
                      </text>
                    </g>
                  );
                })}

              {/* Node Layer 3: Target Nodes */}
              {visibleTargetNodes.map((node) => {
                const rect = nodeRects.get(node.id);
                if (!rect) return null;
                const isSelected = resolvedSelectedId === node.id;
                const highlighted = isNodeHighlighted(node.id);
                const rank = Number(node.metadata.associationRank ?? 0);

                return (
                  <g
                    key={node.id}
                    role="button"
                    tabIndex={0}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setSelectedNodeId(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedNodeId(node.id);
                      }
                    }}
                    opacity={highlighted ? 1 : 0.3}
                    className="cursor-pointer transition-opacity"
                  >
                    <rect
                      x={rect.x}
                      y={rect.y}
                      width={rect.width}
                      height={rect.height}
                      rx="9"
                      fill="#ECFEFF"
                      stroke={isSelected ? '#0F172A' : '#0E7490'}
                      strokeWidth={isSelected ? 2.25 : 1.3}
                    />
                    <text
                      x={rect.x + 10}
                      y={rect.y + 18}
                      className="fill-[#0F172A] font-mono text-[11.5px] font-bold"
                    >
                      {node.label}
                    </text>
                    {rank > 0 && (
                      <text
                        x={rect.x + rect.width - 9}
                        y={rect.y + 17}
                        textAnchor="end"
                        className="fill-[#0E7490] font-mono text-[9px] font-medium"
                      >
                        #{String(rank).padStart(2, '0')}
                      </text>
                    )}
                    <text
                      x={rect.x + 10}
                      y={rect.y + 33}
                      className="fill-slate-500 font-mono text-[9px]"
                    >
                      {node.subtitle}
                    </text>
                  </g>
                );
              })}

              {/* Node Layer 4: Drug Nodes */}
              {visibleDrugNodes.map((node) => {
                const rect = nodeRects.get(node.id);
                if (!rect) return null;
                const tier =
                  (node.metadata.tier as CandidatePriorityTier) ??
                  'mechanistic_repurposing_hypothesis';
                const tierStyle = TIER_COLORS[tier];
                const isSelected = resolvedSelectedId === node.id;
                const highlighted = isNodeHighlighted(node.id);
                const hasHighFlag =
                  Boolean(node.metadata.blackBoxWarning) ||
                  Boolean(node.metadata.withdrawnFlag);

                return (
                  <g
                    key={node.id}
                    role="button"
                    tabIndex={0}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setSelectedNodeId(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedNodeId(node.id);
                      }
                    }}
                    opacity={highlighted ? 1 : 0.3}
                    className="cursor-pointer transition-opacity"
                  >
                    <rect
                      x={rect.x}
                      y={rect.y}
                      width={rect.width}
                      height={rect.height}
                      rx="9"
                      fill={tierStyle.fill}
                      stroke={isSelected ? '#0F172A' : tierStyle.stroke}
                      strokeWidth={isSelected ? 2.25 : 1.3}
                    />
                    <text
                      x={rect.x + 10}
                      y={rect.y + 18}
                      className="fill-[#0F172A] text-[11px] font-semibold"
                    >
                      {truncateLabel(node.label, hasHighFlag ? 17 : 21)}
                    </text>
                    {hasHighFlag && (
                      <text
                        x={rect.x + rect.width - 9}
                        y={rect.y + 17}
                        textAnchor="end"
                        className="fill-rose-700 text-[9px] font-bold"
                      >
                        Alert
                      </text>
                    )}
                    <text
                      x={rect.x + 10}
                      y={rect.y + 33}
                      className="fill-slate-500 font-mono text-[9px]"
                    >
                      {node.subtitle}
                    </text>
                  </g>
                );
              })}

              {/* Node Layer 5: Optional SafetyFlag Nodes (tinted amber / red) */}
              {showSafetyFlags &&
                visibleSafetyNodes.map((node) => {
                  const rect = nodeRects.get(node.id);
                  if (!rect) return null;
                  const isHigh = node.metadata.severity === 'high';
                  const isSelected = resolvedSelectedId === node.id;
                  const highlighted = isNodeHighlighted(node.id);

                  return (
                    <g
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                      onClick={() => setSelectedNodeId(node.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedNodeId(node.id);
                        }
                      }}
                      opacity={highlighted ? 1 : 0.3}
                      className="cursor-pointer transition-opacity"
                    >
                      <rect
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.height}
                        rx="8"
                        fill={isHigh ? '#FFE4E6' : '#FEF3C7'}
                        stroke={
                          isSelected
                            ? '#0F172A'
                            : isHigh
                              ? '#E11D48'
                              : '#F59E0B'
                        }
                        strokeWidth={isSelected ? 2.2 : 1.35}
                      />
                      <text
                        x={rect.x + 10}
                        y={rect.y + 17}
                        className={
                          isHigh
                            ? 'fill-rose-900 text-[10.5px] font-semibold'
                            : 'fill-amber-950 text-[10.5px] font-semibold'
                        }
                      >
                        {truncateLabel(node.label, 19)}
                      </text>
                      <text
                        x={rect.x + 10}
                        y={rect.y + 31}
                        className={
                          isHigh
                            ? 'fill-rose-700 text-[9px]'
                            : 'fill-amber-800 text-[9px]'
                        }
                      >
                        {node.sourceDb}
                      </text>
                    </g>
                  );
                })}
            </svg>
          </div>

          {/* Visual Encoding Legend */}
          <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <svg width="22" height="8" aria-hidden="true">
                  <line
                    x1="0"
                    y1="4"
                    x2="22"
                    y2="4"
                    stroke="#0E7490"
                    strokeWidth="2"
                  />
                </svg>
                <span>Curated MoA / Assay / Open Targets</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <svg width="22" height="8" aria-hidden="true">
                  <line
                    x1="0"
                    y1="4"
                    x2="22"
                    y2="4"
                    stroke="#F59E0B"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                  />
                </svg>
                <span>Clinical Precedence / Literature / Safety Flag</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-[#0E7490] bg-[#ECFEFF]" />
                <span>Target</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-[#F59E0B] bg-[#FEF3C7]" />
                <span>Caution Flag</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs border border-rose-600 bg-rose-100" />
                <span>High-Risk Flag</span>
              </span>
            </div>
          </div>
        </div>

        {/* Compact Right-Side Inspector Drawer */}
        <aside
          aria-label="Knowledge graph node inspector"
          className="xl:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          {selectedNode && (
            <div className="divide-y divide-slate-100">
              {/* Inspector Header */}
              <div
                className={`px-5 py-4 space-y-1.5 ${
                  selectedNode.type === 'SafetyFlag'
                    ? selectedNode.metadata.severity === 'high'
                      ? 'bg-rose-50/80'
                      : 'bg-amber-50/80'
                    : 'bg-gradient-to-r from-cyan-50/80 via-sky-50/40 to-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-full border border-slate-200/80 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {selectedNode.type} · {selectedNode.sourceDb}
                  </span>
                  {selectedNode.externalUrl && (
                    <a
                      href={selectedNode.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0E7490] hover:underline"
                    >
                      <span>Source</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                <h3 className="font-display text-base font-bold text-[#0F172A] leading-snug">
                  {selectedNode.label}
                </h3>

                {selectedNode.subtitle && (
                  <p className="font-mono text-[11px] text-slate-500">
                    {selectedNode.subtitle}
                  </p>
                )}
              </div>

              {/* Pathway-specific: Reactome Over-Representation Enrichment Badge */}
              {selectedNode.type === 'Pathway' &&
                Boolean(selectedNode.metadata.isEnriched) && (
                  <div className="px-5 py-3.5 bg-emerald-50/50 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-100/80 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-900">
                        Reactome Enriched Pathway
                      </span>
                      {typeof selectedNode.metadata.enrichedFound === 'number' &&
                        typeof selectedNode.metadata.enrichedTotal === 'number' && (
                          <span className="font-mono text-[11px] font-semibold text-emerald-900 tabular-nums">
                            {selectedNode.metadata.enrichedFound}/
                            {selectedNode.metadata.enrichedTotal} targets
                          </span>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-3 font-mono text-[10.5px] text-slate-600 tabular-nums">
                      {typeof selectedNode.metadata.enrichedFdr === 'number' && (
                        <span>
                          FDR:{' '}
                          {selectedNode.metadata.enrichedFdr < 0.001
                            ? selectedNode.metadata.enrichedFdr.toExponential(1)
                            : selectedNode.metadata.enrichedFdr.toFixed(3)}
                        </span>
                      )}
                      {typeof selectedNode.metadata.enrichedPValue === 'number' && (
                        <span>
                          p-value:{' '}
                          {selectedNode.metadata.enrichedPValue < 0.001
                            ? selectedNode.metadata.enrichedPValue.toExponential(1)
                            : selectedNode.metadata.enrichedPValue.toFixed(3)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

              {/* Target-specific: 6-Dimension Target Evidence Profile Badges */}
              {selectedTargetRecord && (
                <div className="px-5 py-3.5 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-700">
                    6-Dimension Target Profile
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {DIMENSION_META.map(({ key, title }) => {
                      const dim = selectedTargetRecord.evidenceProfile[key];
                      return (
                        <div
                          key={key}
                          title={dim.detail}
                          className="rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1.5 space-y-1"
                        >
                          <p className="text-[10px] text-slate-500">{title}</p>
                          <span
                            className={`inline-flex max-w-full truncate rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${dimensionBadgeClass(
                              dim,
                              key === 'clinicalPrecedent'
                            )}`}
                          >
                            {dim.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Target-specific: On-Demand AlphaFold DB v6 Structure Metadata */}
              {selectedTargetRecord?.uniprotId && (
                <div className="px-5 py-3.5">
                  <AlphaFoldCard
                    uniprotId={selectedTargetRecord.uniprotId}
                    targetSymbol={selectedTargetRecord.approvedSymbol}
                    compact
                    onAuditUpdate={onAlphaFoldAudit}
                  />
                </div>
              )}

              {/* Drug-specific: Deterministic Tier + Safety Flags */}
              {selectedCandidateRecord && (
                <div className="px-5 py-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        TIER_COLORS[
                          selectedCandidateRecord.candidateAssessment.tier
                        ].badgeClass
                      }`}
                    >
                      {selectedCandidateRecord.candidateAssessment.tierLabel}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {maxPhaseLabel(selectedCandidateRecord.maxPhase)}
                    </span>
                  </div>

                  <Chembl2DStructureToggle
                    chemblId={selectedCandidateRecord.moleculeChemblId}
                    drugName={selectedCandidateRecord.drugName}
                    compact
                  />

                  {selectedSafetyEdges.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-700">
                        Safety Flags ({selectedSafetyEdges.length})
                      </p>
                      <div className="space-y-1.5">
                        {selectedSafetyEdges.map((edge) => {
                          const isHigh = edge.metadata?.severity === 'high';
                          return (
                            <div
                              key={edge.id}
                              className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                isHigh
                                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                                  : 'border-amber-200 bg-amber-50 text-amber-950'
                              }`}
                            >
                              <AlertTriangle
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold">{edge.label}</p>
                                <p className="text-[10.5px] opacity-85">
                                  {edge.evidenceType}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Drug-specific: ClinicalTrials.gov v2 IN_TRIAL_FOR studies */}
                  {selectedCandidateRecord.clinicalTrials && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-slate-700">
                          ClinicalTrials.gov v2 ({selectedTrialEdges.length})
                        </p>
                        {selectedCandidateRecord.clinicalTrials.status ===
                          'unavailable' && (
                          <span className="rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600">
                            Unavailable
                          </span>
                        )}
                      </div>
                      {selectedTrialEdges.length > 0 ? (
                        <ul className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                          {selectedTrialEdges.map((edge) => {
                            const nctId = String(edge.metadata?.nctId ?? '');
                            const overallStatus = String(
                              edge.metadata?.overallStatus ?? ''
                            );
                            const briefTitle = String(
                              edge.metadata?.briefTitle ?? edge.label
                            );
                            const studyUrl = String(
                              edge.metadata?.studyUrl ??
                                `https://clinicaltrials.gov/study/${encodeURIComponent(
                                  nctId
                                )}`
                            );
                            const isTerm =
                              overallStatus === 'TERMINATED' ||
                              overallStatus === 'WITHDRAWN' ||
                              overallStatus === 'SUSPENDED';
                            const isActive =
                              overallStatus === 'RECRUITING' ||
                              overallStatus === 'ACTIVE_NOT_RECRUITING' ||
                              overallStatus === 'NOT_YET_RECRUITING';

                            return (
                              <li
                                key={edge.id}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <a
                                    href={studyUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0E7490] hover:underline"
                                  >
                                    <span>{nctId}</span>
                                    <ExternalLink
                                      className="h-2.5 w-2.5"
                                      aria-hidden="true"
                                    />
                                  </a>
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                      isTerm
                                        ? 'bg-rose-50 text-rose-800'
                                        : isActive
                                          ? 'bg-emerald-50 text-emerald-800'
                                          : 'bg-cyan-50 text-[#0E7490]'
                                    }`}
                                  >
                                    {overallStatus.replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <p className="text-[10.5px] leading-snug text-slate-600 line-clamp-2">
                                  {briefTitle}
                                </p>
                              </li>
                            );
                          })}
                        </ul>
                      ) : selectedCandidateRecord.clinicalTrials.status ===
                        'ok' ? (
                        <p className="text-[11px] text-slate-500">
                          No matching ClinicalTrials.gov v2 studies retrieved.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              {/* ChEMBL Mechanisms (TARGETS_WITH_MOA edges for Target or Drug) */}
              {selectedMoaEdges.length > 0 && (
                <div className="px-5 py-3.5 space-y-2 text-xs">
                  <p className="text-[11px] font-semibold text-slate-700">
                    ChEMBL Mechanisms ({selectedMoaEdges.length})
                  </p>
                  <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {selectedMoaEdges.map((edge) => {
                      const otherId =
                        edge.source === selectedNode.id
                          ? edge.target
                          : edge.source;
                      const otherNode = nodesById.get(otherId);
                      return (
                        <li
                          key={edge.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-2 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            {otherNode && (
                              <button
                                type="button"
                                onClick={() => setSelectedNodeId(otherNode.id)}
                                className="font-semibold text-[#0E7490] hover:underline text-left cursor-pointer"
                              >
                                {otherNode.label}
                              </button>
                            )}
                            <span className="font-mono text-[10px] text-slate-400">
                              {edge.sourceDb}
                            </span>
                          </div>
                          <p className="text-[11px] font-medium text-slate-800">
                            {edge.label}
                          </p>
                          <p className="text-[10.5px] text-slate-500">
                            {edge.evidenceType}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Linked Clickable PMIDs (SUPPORTED_BY edges for Drug) */}
              {selectedPublicationEdges.length > 0 && (
                <div className="px-5 py-3.5 space-y-2 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[11px] font-semibold text-slate-700">
                      Classified PubMed PMIDs ({selectedPublicationEdges.length})
                    </p>
                    {selectedCandidateRecord && (
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {
                          selectedCandidateRecord.literature
                            .directDiseaseRelevantCount
                        }{' '}
                        direct /{' '}
                        {selectedCandidateRecord.literature.totalDrugDiseaseHits}{' '}
                        raw
                      </span>
                    )}
                  </div>
                  <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {selectedPublicationEdges.map((edge) => {
                      const pubNode = nodesById.get(edge.target);
                      const pmid = String(edge.metadata?.pmid ?? '');
                      const diseaseMatch = edge.metadata?.diseaseMatch as
                        | Parameters<typeof formatDiseaseMatchLabel>[0]
                        | undefined;
                      const evidenceClass = edge.metadata?.evidenceClass as
                        | Parameters<typeof formatEvidenceClassLabel>[0]
                        | undefined;
                      const offDisease =
                        diseaseMatch === 'off_target' ||
                        evidenceClass === 'off_disease_or_unrelated';

                      return (
                        <li
                          key={edge.id}
                          className={`rounded-lg border px-2.5 py-1.5 space-y-1 ${
                            offDisease
                              ? 'border-amber-200/80 bg-amber-50/40'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <a
                              href={
                                pubNode?.externalUrl ??
                                `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmid)}/`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0E7490] hover:underline"
                            >
                              <span>PMID:{pmid}</span>
                              <ExternalLink
                                className="h-2.5 w-2.5"
                                aria-hidden="true"
                              />
                            </a>
                            {diseaseMatch && (
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                  offDisease
                                    ? 'bg-amber-100 text-amber-900'
                                    : diseaseMatch === 'direct'
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {formatDiseaseMatchLabel(diseaseMatch)}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] leading-snug text-slate-700 line-clamp-2">
                            {edge.label}
                          </p>
                          {evidenceClass && (
                            <p className="text-[10px] text-slate-500">
                              {formatEvidenceClassLabel(evidenceClass)}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Linked Edges Summary for Disease / Pathway / SafetyFlag nodes */}
              {!selectedTargetRecord && !selectedCandidateRecord && (
                <div className="px-5 py-3.5 space-y-2 text-xs">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Linked KG Edges ({selectedNodeEdges.length})
                  </p>
                  <ul className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                    {selectedNodeEdges.slice(0, 14).map((edge) => {
                      const otherId =
                        edge.source === selectedNode.id
                          ? edge.target
                          : edge.source;
                      const otherNode = nodesById.get(otherId);
                      return (
                        <li
                          key={edge.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            {otherNode ? (
                              <button
                                type="button"
                                onClick={() => setSelectedNodeId(otherNode.id)}
                                className="font-semibold text-[#0E7490] hover:underline text-left cursor-pointer"
                              >
                                {otherNode.label}
                              </button>
                            ) : (
                              <span className="font-medium text-slate-700">
                                {otherId}
                              </span>
                            )}
                            <span className="font-mono text-[9.5px] text-slate-500">
                              {edge.predicate}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-slate-600">
                            {edge.evidenceType} · {edge.sourceDb}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Pathway list preview when inspecting a Target */}
              {selectedTargetRecord && selectedPathwayEdges.length > 0 && (
                <div className="px-5 py-3 space-y-1.5 text-xs">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Reactome Pathways ({selectedPathwayEdges.length})
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {selectedPathwayEdges.slice(0, 4).map((edge) => {
                      const pNode = nodesById.get(edge.target);
                      return (
                        <span
                          key={edge.id}
                          className="rounded-md border border-cyan-200/80 bg-cyan-50/60 px-2 py-0.5 text-[10.5px] text-slate-700 max-w-full truncate"
                        >
                          {pNode?.label ?? edge.label}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Footer Deep-Link Action */}
              {(selectedTargetRecord || selectedCandidateRecord) && (
                <div className="px-5 py-3.5 bg-slate-50/60">
                  {selectedTargetRecord && (
                    <button
                      type="button"
                      onClick={() =>
                        onInspectTarget(selectedTargetRecord.ensemblId)
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors cursor-pointer"
                    >
                      <span>Open Full Target Profile</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {selectedCandidateRecord && (
                    <button
                      type="button"
                      onClick={() =>
                        onInspectCandidate(
                          selectedCandidateRecord.candidateAssessment.tier
                        )
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors cursor-pointer"
                    >
                      <span>Open Full Candidate Card</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
