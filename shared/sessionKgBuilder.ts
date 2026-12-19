/**
 * Deterministic in-memory Session Knowledge Graph builder (P2.1).
 *
 * Constructs a SessionKnowledgeGraph ({ nodes, edges, stats }) strictly from
 * the current run's retrieved P0/P1 AnalysisReport payload with zero external
 * database dependencies and zero fabricated biological assertions.
 *
 * Node types:
 *   "Disease" | "Target" | "Pathway" | "Drug" | "Publication" | "SafetyFlag"
 *
 * Edge predicates:
 *   "ASSOCIATED_WITH" | "PARTICIPATES_IN" | "TARGETS_WITH_MOA" |
 *   "INDICATED_FOR" | "SUPPORTED_BY" | "HAS_SAFETY_FLAG"
 */

import { formatInteractionLabel } from './interactionLabels.ts';
import type {
  AnalysisReport,
  RepurposingCandidate,
  SessionKGEdge,
  SessionKGNode,
  SessionKGNodeType,
  SessionKGPredicate,
  SessionKGSourceDb,
  SessionKGStats,
  SessionKnowledgeGraph,
} from './types.ts';

interface NormalizedSafetyFlag {
  slug: string;
  label: string;
  severity: 'high' | 'caution';
  sourceDb: SessionKGSourceDb;
  evidenceType: string;
  detail: string;
}

/**
 * Normalizes retrieved ChEMBL safety warnings and Stage 4 critic risk flags
 * into canonical SafetyFlag descriptors so drugs sharing the same risk class
 * connect cleanly without duplicating identical warning nodes.
 */
function extractCandidateSafetyFlags(
  candidate: RepurposingCandidate
): NormalizedSafetyFlag[] {
  const flags: NormalizedSafetyFlag[] = [];
  const seen = new Set<string>();

  const pushFlag = (flag: NormalizedSafetyFlag) => {
    if (seen.has(flag.slug)) return;
    seen.add(flag.slug);
    flags.push(flag);
  };

  if (candidate.blackBoxWarning) {
    pushFlag({
      slug: 'black_box_warning',
      label: 'Black Box Warning',
      severity: 'high',
      sourceDb: 'ChEMBL',
      evidenceType: 'FDA boxed safety warning (ChEMBL)',
      detail: `${candidate.drugName} (${candidate.moleculeChemblId}) carries a ChEMBL black box warning flag.`,
    });
  }

  if (candidate.withdrawnFlag) {
    pushFlag({
      slug: 'withdrawn_drug',
      label: 'Withdrawn Drug',
      severity: 'high',
      sourceDb: 'ChEMBL',
      evidenceType: 'Market withdrawal flag (ChEMBL)',
      detail: candidate.withdrawnReason
        ? `Withdrawn from market: ${candidate.withdrawnReason}`
        : `${candidate.drugName} carries a ChEMBL withdrawn drug flag.`,
    });
  }

  const safetyPubMedCount = candidate.literature.classifiedRecords.filter(
    (rec) => rec.evidenceClass === 'safety_or_adverse_event'
  ).length;
  if (safetyPubMedCount > 0) {
    pushFlag({
      slug: 'adverse_event_literature',
      label: 'Adverse-Event Literature',
      severity: 'caution',
      sourceDb: 'PubMed',
      evidenceType: 'Classified safety / adverse-event PubMed record',
      detail: `${safetyPubMedCount} classified PubMed record${safetyPubMedCount === 1 ? '' : 's'} flagged as safety or adverse-event reporting.`,
    });
  }

  for (const riskText of candidate.assessment.riskFlags) {
    const lower = riskText.toLowerCase();
    if (lower.includes('black box') || lower.includes('withdrawn')) {
      continue;
    }
    if (lower.includes('opioid') || lower.includes('symptomatic')) {
      pushFlag({
        slug: 'opioid_or_symptomatic_class',
        label: 'Opioid / Symptomatic Class',
        severity: 'caution',
        sourceDb: 'ChEMBL',
        evidenceType: 'ATC / pharmacologic class caution',
        detail: riskText,
      });
    } else if (
      lower.includes('unapproved') ||
      lower.includes('investigational') ||
      lower.includes('preclinical')
    ) {
      pushFlag({
        slug: 'unapproved_compound',
        label: 'Unapproved Compound',
        severity: 'caution',
        sourceDb: 'ChEMBL',
        evidenceType: 'Clinical development phase < 4 (ChEMBL)',
        detail: riskText,
      });
    } else if (lower.includes('indirect')) {
      pushFlag({
        slug: 'indirect_mechanism',
        label: 'Indirect Mechanism',
        severity: 'caution',
        sourceDb: 'ChEMBL',
        evidenceType: 'Non-direct mechanism annotation (ChEMBL)',
        detail: riskText,
      });
    } else if (lower.includes('safety') || lower.includes('adverse')) {
      pushFlag({
        slug: 'adverse_event_literature',
        label: 'Adverse-Event Literature',
        severity: 'caution',
        sourceDb: 'PubMed',
        evidenceType: 'Stage 4 literature safety flag',
        detail: riskText,
      });
    }
  }

  return flags;
}

/**
 * Deterministically builds an in-memory SessionKnowledgeGraph from an AnalysisReport.
 * Preserves every DrugTargetEdge in candidate.edges with sourceDb and evidenceType.
 */
export function buildSessionKG(
  runResult: AnalysisReport
): SessionKnowledgeGraph {
  const nodeMap = new Map<string, SessionKGNode>();
  const edgeMap = new Map<string, SessionKGEdge>();

  // Index Reactome over-representation hits by stId so matching Pathway nodes get Enriched metadata
  const enrichedPathwayByStId = new Map(
    (runResult.reactomeEnrichment?.pathways ?? []).map((p) => [p.stId, p])
  );

  const addNode = (node: SessionKGNode) => {
    if (!nodeMap.has(node.id)) {
      nodeMap.set(node.id, node);
    }
  };

  const addEdge = (edge: SessionKGEdge) => {
    if (!edgeMap.has(edge.id)) {
      edgeMap.set(edge.id, edge);
    }
  };

  // 1. Disease root node (Open Targets ontology resolution)
  const { disease } = runResult;
  const primaryDiseaseId = disease.ontologyResolution.primaryId;
  const diseaseNodeId = `disease:${primaryDiseaseId}`;

  addNode({
    id: diseaseNodeId,
    type: 'Disease',
    label: disease.resolvedName,
    subtitle: primaryDiseaseId,
    sourceDb: 'Open Targets',
    externalUrl: disease.sourceUrl,
    metadata: {
      primaryId: primaryDiseaseId,
      requestedName: disease.requestedName,
      description: disease.description,
      primaryAssociationCount:
        disease.ontologyResolution.primaryAssociationCount,
      crossRefs: disease.ontologyResolution.crossRefs,
      selectionReason: disease.ontologyResolution.selectionReason,
    },
  });

  // 2. Target nodes + Disease-[ASSOCIATED_WITH]->Target + Target-[PARTICIPATES_IN]->Pathway
  for (const target of runResult.targets) {
    const targetNodeId = `target:${target.ensemblId}`;
    addNode({
      id: targetNodeId,
      type: 'Target',
      label: target.approvedSymbol,
      subtitle: target.ensemblId,
      sourceDb: 'Open Targets',
      externalUrl: target.sourceUrl,
      metadata: {
        ensemblId: target.ensemblId,
        approvedSymbol: target.approvedSymbol,
        approvedName: target.approvedName,
        uniprotId: target.uniprotId,
        biotype: target.biotype,
        associationRank: target.associationRank,
        evidenceProfile: target.evidenceProfile,
        evidenceDatasources: target.evidenceDatasources,
        tractabilitySummary: target.tractabilitySummary,
        pathwayCount: target.pathways.length,
      },
    });

    addEdge({
      id: `assoc:${primaryDiseaseId}:${target.ensemblId}`,
      source: diseaseNodeId,
      target: targetNodeId,
      predicate: 'ASSOCIATED_WITH',
      label: `Rank #${target.associationRank} · ${target.evidenceProfile.evidenceDiversity.label}`,
      sourceDb: 'Open Targets',
      evidenceType: target.evidenceProfile.evidenceDiversity.label,
      metadata: {
        associationRank: target.associationRank,
        geneticState: target.evidenceProfile.geneticEvidence.state,
        clinicalState: target.evidenceProfile.clinicalPrecedent.state,
        evidenceDatasources: target.evidenceDatasources,
      },
    });

    for (const pathway of target.pathways) {
      const pathwayNodeId = `pathway:${pathway.pathwayId}`;
      const enriched = enrichedPathwayByStId.get(pathway.pathwayId);
      addNode({
        id: pathwayNodeId,
        type: 'Pathway',
        label: pathway.pathwayName,
        subtitle: enriched
          ? `Enriched (${enriched.found}/${enriched.total}) · ${pathway.pathwayId}`
          : pathway.topLevelTerm || pathway.pathwayId,
        sourceDb: enriched ? 'Reactome' : 'Open Targets',
        externalUrl: `https://reactome.org/content/detail/${encodeURIComponent(pathway.pathwayId)}`,
        metadata: {
          pathwayId: pathway.pathwayId,
          pathwayName: pathway.pathwayName,
          topLevelTerm: pathway.topLevelTerm,
          isEnriched: Boolean(enriched),
          enrichedFound: enriched?.found ?? null,
          enrichedTotal: enriched?.total ?? null,
          enrichedPValue: enriched?.pValue ?? null,
          enrichedFdr: enriched?.fdr ?? null,
        },
      });

      addEdge({
        id: `pathway:${target.ensemblId}:${pathway.pathwayId}`,
        source: targetNodeId,
        target: pathwayNodeId,
        predicate: 'PARTICIPATES_IN',
        label: pathway.topLevelTerm || 'Reactome pathway',
        sourceDb: 'Open Targets',
        evidenceType: 'Reactome curated pathway membership',
        metadata: {
          pathwayId: pathway.pathwayId,
          topLevelTerm: pathway.topLevelTerm,
        },
      });
    }
  }

  // 3. Drug nodes + ALL preserved candidate.edges (TARGETS_WITH_MOA), INDICATED_FOR, SUPPORTED_BY, HAS_SAFETY_FLAG
  for (const candidate of runResult.candidates) {
    const drugNodeId = `drug:${candidate.moleculeChemblId}`;
    addNode({
      id: drugNodeId,
      type: 'Drug',
      label: candidate.drugName,
      subtitle: candidate.moleculeChemblId,
      sourceDb: 'ChEMBL',
      externalUrl: candidate.chemblUrl,
      metadata: {
        chemblId: candidate.moleculeChemblId,
        drugName: candidate.drugName,
        moleculeType: candidate.moleculeType,
        maxPhase: candidate.maxPhase,
        isApprovedDrug: candidate.isApprovedDrug,
        blackBoxWarning: candidate.blackBoxWarning,
        withdrawnFlag: candidate.withdrawnFlag,
        withdrawnReason: candidate.withdrawnReason,
        tier: candidate.candidateAssessment.tier,
        tierLabel: candidate.candidateAssessment.tierLabel,
        tierRationale: candidate.candidateAssessment.tierRationale,
        targetCount: candidate.targetCount,
        mechanismCount: candidate.mechanismCount,
        directDiseaseRelevantCount:
          candidate.literature.directDiseaseRelevantCount,
        totalDrugDiseaseHits: candidate.literature.totalDrugDiseaseHits,
        offDiseaseCount: candidate.literature.offDiseaseCount,
        clinicalTrialsStatus: candidate.clinicalTrials?.status ?? null,
        clinicalTrialsCount: candidate.clinicalTrials?.studies.length ?? 0,
        clinicalTrialsActiveCount: candidate.clinicalTrials?.activeCount ?? 0,
        clinicalTrialsTerminatedCount:
          candidate.clinicalTrials?.terminatedOrWithdrawnCount ?? 0,
        clinicalTrialsHighestPhase: candidate.clinicalTrials?.highestPhase ?? null,
        clinicalTrialsStudies: candidate.clinicalTrials?.studies ?? [],
      },
    });

    // Preserve EVERY multi-target / multi-mechanism DrugTargetEdge from candidate.edges
    for (const edge of candidate.edges) {
      const targetNodeId = `target:${edge.targetEnsg}`;
      if (!nodeMap.has(targetNodeId)) {
        addNode({
          id: targetNodeId,
          type: 'Target',
          label: edge.targetSymbol,
          subtitle: edge.targetEnsg,
          sourceDb: 'Open Targets',
          externalUrl: edge.openTargetsUrl,
          metadata: {
            ensemblId: edge.targetEnsg,
            approvedSymbol: edge.targetSymbol,
            approvedName: edge.targetName,
            uniprotId: edge.uniprotId,
            associationRank: edge.targetAssociationRank,
          },
        });
      }

      const interactionLabel = formatInteractionLabel(edge);
      addEdge({
        id: `moa:${edge.edgeId}`,
        source: drugNodeId,
        target: targetNodeId,
        predicate: 'TARGETS_WITH_MOA',
        label: edge.mechanismOfAction,
        sourceDb: 'ChEMBL',
        evidenceType: interactionLabel,
        sourceType: edge.sourceType,
        metadata: {
          edgeId: edge.edgeId,
          targetSymbol: edge.targetSymbol,
          targetEnsg: edge.targetEnsg,
          actionType: edge.actionType,
          directInteraction: edge.directInteraction,
          mechanismComment: edge.mechanismComment,
          targetChemblId: edge.targetChemblId,
        },
      });
    }

    // Clinical indication / precedent link to the active disease
    if (
      candidate.assessment.isApprovedForTargetDisease ||
      candidate.candidateAssessment.tier === 'existing_treatment' ||
      candidate.candidateAssessment.tier === 'previously_investigated'
    ) {
      const isApprovedMatch =
        candidate.candidateAssessment.tier === 'existing_treatment';
      addEdge({
        id: `indication:${candidate.moleculeChemblId}:${primaryDiseaseId}`,
        source: drugNodeId,
        target: diseaseNodeId,
        predicate: 'INDICATED_FOR',
        label: isApprovedMatch
          ? 'Approved indication (Phase 4)'
          : 'Prior clinical investigation',
        sourceDb: 'ChEMBL',
        evidenceType: isApprovedMatch
          ? 'ChEMBL drug indication (Phase 4)'
          : 'Clinical precedent (non-approved / withdrawn)',
        sourceType: 'clinical_precedence',
        metadata: {
          tier: candidate.candidateAssessment.tier,
          tierLabel: candidate.candidateAssessment.tierLabel,
        },
      });
    }

    // ClinicalTrials.gov v2 IN_TRIAL_FOR edges (Drug -> Disease)
    for (const study of candidate.clinicalTrials?.studies ?? []) {
      const phaseLabel =
        study.phases.length > 0 ? study.phases.join(', ') : 'Phase N/A';
      addEdge({
        id: `trial:${candidate.moleculeChemblId}:${study.nctId}`,
        source: drugNodeId,
        target: diseaseNodeId,
        predicate: 'IN_TRIAL_FOR',
        label: `${study.nctId} · ${study.overallStatus} (${phaseLabel})`,
        sourceDb: 'ClinicalTrials.gov v2',
        evidenceType: `ClinicalTrials.gov v2 (${study.overallStatus})`,
        sourceType: 'clinical_precedence',
        metadata: {
          nctId: study.nctId,
          briefTitle: study.briefTitle,
          overallStatus: study.overallStatus,
          phases: study.phases,
          startDate: study.startDate,
          studyUrl: study.studyUrl,
        },
      });
    }

    // Classified PubMed literature records -> Publication nodes & SUPPORTED_BY edges
    for (const record of candidate.literature.classifiedRecords) {
      const pubNodeId = `pub:PMID:${record.pmid}`;
      addNode({
        id: pubNodeId,
        type: 'Publication',
        label: `PMID:${record.pmid}`,
        subtitle: record.year
          ? `${record.journal} (${record.year})`
          : record.journal,
        sourceDb: 'PubMed',
        externalUrl: record.pubmedUrl,
        metadata: {
          pmid: record.pmid,
          title: record.title,
          journal: record.journal,
          year: record.year,
          diseaseMatch: record.diseaseMatch,
          evidenceClass: record.evidenceClass,
          rationale: record.rationale,
          classificationMethod: record.classificationMethod,
        },
      });

      addEdge({
        id: `support:${candidate.moleculeChemblId}:PMID:${record.pmid}`,
        source: drugNodeId,
        target: pubNodeId,
        predicate: 'SUPPORTED_BY',
        label: record.title,
        sourceDb: 'PubMed',
        evidenceType: `${record.diseaseMatch} · ${record.evidenceClass}`,
        sourceType: 'literature_co_occurrence',
        metadata: {
          pmid: record.pmid,
          diseaseMatch: record.diseaseMatch,
          evidenceClass: record.evidenceClass,
          rationale: record.rationale,
          queryScope: record.queryScope,
        },
      });
    }

    // Explicit SafetyFlag nodes & HAS_SAFETY_FLAG edges
    const safetyFlags = extractCandidateSafetyFlags(candidate);
    for (const flag of safetyFlags) {
      const flagNodeId = `safety:${flag.slug}`;
      addNode({
        id: flagNodeId,
        type: 'SafetyFlag',
        label: flag.label,
        subtitle: flag.severity === 'high' ? 'High-priority flag' : 'Review flag',
        sourceDb: flag.sourceDb,
        metadata: {
          slug: flag.slug,
          severity: flag.severity,
          evidenceType: flag.evidenceType,
        },
      });

      addEdge({
        id: `safety:${candidate.moleculeChemblId}:${flag.slug}`,
        source: drugNodeId,
        target: flagNodeId,
        predicate: 'HAS_SAFETY_FLAG',
        label: flag.label,
        sourceDb: flag.sourceDb,
        evidenceType: flag.evidenceType,
        metadata: {
          severity: flag.severity,
          detail: flag.detail,
        },
      });
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());

  const nodeCountsByType: Record<SessionKGNodeType, number> = {
    Disease: 0,
    Target: 0,
    Pathway: 0,
    Drug: 0,
    Publication: 0,
    SafetyFlag: 0,
  };

  for (const node of nodes) {
    nodeCountsByType[node.type] += 1;
  }

  const edgeCountsByPredicate: Record<SessionKGPredicate, number> = {
    ASSOCIATED_WITH: 0,
    PARTICIPATES_IN: 0,
    TARGETS_WITH_MOA: 0,
    INDICATED_FOR: 0,
    IN_TRIAL_FOR: 0,
    SUPPORTED_BY: 0,
    HAS_SAFETY_FLAG: 0,
  };

  for (const edge of edges) {
    edgeCountsByPredicate[edge.predicate] += 1;
  }

  const stats: SessionKGStats = {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodeCountsByType,
    edgeCountsByPredicate,
  };

  return {
    runId: runResult.runId,
    generatedAt: runResult.generatedAt,
    nodes,
    edges,
    stats,
  };
}
