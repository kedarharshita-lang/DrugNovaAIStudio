/**
 * Program Lead Agent (Workflow Stage 1 & Final Report Compilation).
 *
 * Coordinates the four sequential workflow stages:
 *   1. Program Lead Agent  — Validates request, initializes workflow & compiles final report
 *   2. Biology Agent       — Open Targets disease verification, targets & pathways
 *   3. Repurposing Agent   — ChEMBL drug-target mechanisms, molecules & indications
 *   4. Evidence Critic     — PubMed literature audit, transparent categorization & risk flags
 *
 * Emits real-time stage progress events for SSE streaming and invokes Gemini
 * strictly for grounded interpretation separated from retrieved biological facts.
 */

import crypto from 'node:crypto';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { synthesizeRepurposingEvidence } from '../services/geminiService.ts';
import { isAbortError, throwIfAborted } from '../services/httpClient.ts';
import { runBiologyAgent } from './biologyAgent.ts';
import { runEvidenceCriticAgent } from './evidenceCriticAgent.ts';
import { runRepurposingAgent } from './repurposingAgent.ts';
import type {
  AgentStageId,
  AgentStageProgress,
  AnalysisReport,
  AnalysisRequest,
  DataSourceAudit,
  ExecutiveSummary,
} from '../../shared/types.ts';

export type ProgressCallback = (stage: AgentStageProgress) => void;
export type LogCallback = (stage: AgentStageId, message: string) => void;

function createInitialStages(): AgentStageProgress[] {
  return [
    {
      stage: 'program_lead',
      label: 'Program Lead Agent',
      order: 1,
      status: 'pending',
      summary: 'Coordinate workflow scope and compile final evidence-grounded report',
    },
    {
      stage: 'biology',
      label: 'Biology Agent',
      order: 2,
      status: 'pending',
      summary: 'Retrieve disease-associated genes, molecular targets, and pathways from Open Targets',
    },
    {
      stage: 'repurposing',
      label: 'Repurposing Agent',
      order: 3,
      status: 'pending',
      summary: 'Retrieve approved/clinical drugs and known mechanisms of action from ChEMBL',
    },
    {
      stage: 'evidence_critic',
      label: 'Evidence Critic Agent',
      order: 4,
      status: 'pending',
      summary: 'Verify PubMed literature, categorize evidence transparently, and flag risks',
    },
  ];
}

export async function runMultiAgentWorkflow(
  request: AnalysisRequest,
  callbacks?: {
    onStage?: ProgressCallback;
    onLog?: LogCallback;
    signal?: AbortSignal;
  }
): Promise<AnalysisReport> {
  const signal = callbacks?.signal;
  throwIfAborted(signal);
  const runId = crypto.randomUUID();
  const stages = createInitialStages();
  const audits: DataSourceAudit[] = [];
  const warnings: string[] = [];

  const maxTargets = Math.min(
    Math.max(request.maxTargets ?? config.limits.defaultMaxTargets, 3),
    config.limits.maxAllowedTargets
  );
  const maxCandidates = Math.min(
    Math.max(request.maxCandidates ?? config.limits.defaultMaxCandidates, 3),
    config.limits.maxAllowedCandidates
  );

  const updateStage = (
    stageId: AgentStageId,
    patch: Partial<AgentStageProgress>
  ): AgentStageProgress => {
    const idx = stages.findIndex((s) => s.stage === stageId);
    const updated: AgentStageProgress = { ...stages[idx], ...patch };
    stages[idx] = updated;
    callbacks?.onStage?.(updated);
    return updated;
  };

  // Emit initial pending state for all 4 stages
  for (const s of stages) {
    callbacks?.onStage?.(s);
  }

  // =========================================================================
  // Stage 1: Program Lead Agent — Scope initialization
  // =========================================================================
  const leadStart = Date.now();
  updateStage('program_lead', {
    status: 'running',
    startedAt: new Date(leadStart).toISOString(),
    summary: `Scoping repurposing workflow for "${request.diseaseName}"`,
    detail: request.diseaseId
      ? `Resolving ontology (requested ${request.diseaseId}; preferring MONDO disease scope + EFO cross-refs)`
      : 'Resolving primary MONDO/EFO disease ontology via Open Targets GraphQL',
  });
  callbacks?.onLog?.(
    'program_lead',
    `Initialized run ${runId.slice(0, 8)} for ${request.diseaseName} (max ${maxTargets} targets, ${maxCandidates} drug candidates).`
  );

  // Mark Stage 1 coordination phase ready before handing off to Stage 2
  updateStage('program_lead', {
    status: 'completed',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - leadStart,
    summary: `Workflow plan initialized for ${request.diseaseName}; delegating biological target retrieval`,
  });

  // =========================================================================
  // Stage 2: Biology Agent — Open Targets
  // =========================================================================
  throwIfAborted(signal);
  const bioStart = Date.now();
  updateStage('biology', {
    status: 'running',
    startedAt: new Date(bioStart).toISOString(),
    summary: 'Querying Open Targets GraphQL API for disease-associated targets and pathways',
  });

  let bioResult;
  try {
    bioResult = await runBiologyAgent({
      diseaseName: request.diseaseName,
      diseaseId: request.diseaseId,
      efoId: request.efoId,
      mondoId: request.mondoId,
      maxTargets,
      signal,
    });
    throwIfAborted(signal);
    audits.push(bioResult.audit, bioResult.reactomeAudit);
    warnings.push(...bioResult.warnings);

    updateStage('biology', {
      status: bioResult.targets.length > 0 ? 'completed' : 'warning',
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - bioStart,
      summary: `Resolved ${bioResult.disease.ontologyResolution.primaryLabel} (${bioResult.disease.ontologyResolution.primaryId}${
        bioResult.disease.ontologyResolution.crossRefs.length > 0
          ? `; ${bioResult.disease.ontologyResolution.crossRefs.length} cross-ref${
              bioResult.disease.ontologyResolution.crossRefs.length === 1 ? '' : 's'
            }`
          : ''
      }) — ${bioResult.targets.length} top targets from ${bioResult.disease.totalAssociatedTargets.toLocaleString()} associations`,
      detail: bioResult.targets.slice(0, 6).map((t) => t.approvedSymbol).join(', '),
    });
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    updateStage('biology', {
      status: 'error',
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - bioStart,
      summary: `Open Targets retrieval failed: ${message}`,
    });
    throw err;
  }

  // =========================================================================
  // Stage 3: Repurposing Agent — ChEMBL
  // =========================================================================
  throwIfAborted(signal);
  const repStart = Date.now();
  updateStage('repurposing', {
    status: 'running',
    startedAt: new Date(repStart).toISOString(),
    summary: `Mapping ${bioResult.targets.length} Open Targets genes to ChEMBL human protein targets and mechanisms`,
  });

  const repResult = await runRepurposingAgent({
    targets: bioResult.targets,
    maxCandidates,
    signal,
  });
  throwIfAborted(signal);
  audits.push(repResult.audit);
  warnings.push(...repResult.warnings);

  updateStage('repurposing', {
    status: repResult.candidates.length > 0 ? 'completed' : 'warning',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - repStart,
    summary:
      repResult.candidates.length > 0
        ? `Retrieved ${repResult.candidates.length} named compounds (${repResult.totalEdgesPreserved} drug–target edges) across ${repResult.targetsWithDrugs} druggable targets in ChEMBL`
        : 'No named ChEMBL drug mechanisms found for the retrieved top targets',
    detail: repResult.candidates.slice(0, 5).map((c) => c.drugName).join(', '),
  });

  // =========================================================================
  // Stage 4: Evidence Critic Agent — PubMed + Rule-Based Audit
  // =========================================================================
  throwIfAborted(signal);
  const criticStart = Date.now();
  updateStage('evidence_critic', {
    status: 'running',
    startedAt: new Date(criticStart).toISOString(),
    summary: `Verifying PubMed citations and clinical indications across ${repResult.candidates.length} candidates`,
  });

  const criticResult = await runEvidenceCriticAgent({
    disease: bioResult.disease,
    targets: bioResult.targets,
    chemblCandidates: repResult.candidates,
    signal,
  });
  throwIfAborted(signal);
  audits.push(criticResult.audit, criticResult.clinicalTrialsAudit);
  warnings.push(...criticResult.warnings);

  const totalPmids = criticResult.candidates.reduce(
    (acc, c) => acc + c.literature.classifiedRecords.length,
    0
  );
  const totalDirectRelevantPmids = criticResult.candidates.reduce(
    (acc, c) => acc + c.literature.directDiseaseRelevantCount,
    0
  );
  const totalOffDiseasePmids = criticResult.candidates.reduce(
    (acc, c) => acc + c.literature.offDiseaseCount,
    0
  );
  updateStage('evidence_critic', {
    status: criticResult.audit.status === 'unavailable' ? 'warning' : 'completed',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - criticStart,
    summary: `Audited ${criticResult.candidates.length} candidates — classified ${totalPmids} PMIDs (${totalDirectRelevantPmids} direct disease-relevant, ${totalOffDiseasePmids} off-disease flagged)`,
  });

  // =========================================================================
  // Program Lead Final Compilation — Gemini Grounded Evidence Synthesis
  // =========================================================================
  const synthStart = Date.now();
  updateStage('program_lead', {
    status: 'running',
    summary: 'Compiling final report and running Gemini evidence interpretation',
    detail: 'Separating retrieved biological records from AI-generated synthesis',
  });

  const candidates = criticResult.candidates;
  const repurposingCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Repurposing Candidate'
  ).length;
  const precedentCount = candidates.filter(
    (c) => c.assessment.repurposingStatus === 'Existing Clinical Precedent'
  ).length;
  const directLiteratureSupportedCount = candidates.filter(
    (c) => c.literature.directDiseaseRelevantCount > 0
  ).length;
  const rawHitCandidatesCount = candidates.filter(
    (c) => c.literature.totalDrugDiseaseHits > 0
  ).length;

  const { ontologyResolution } = bioResult.disease;
  const crossRefInline =
    ontologyResolution.crossRefs.length > 0
      ? ` (cross-referenced: ${ontologyResolution.crossRefs
          .map((r) => `${r.id}: ${r.associationCount.toLocaleString()}`)
          .join(', ')})`
      : '';

  const retrievedFactsSummary: string[] = [
    `Open Targets resolved primary ontology ${ontologyResolution.primaryId} ("${ontologyResolution.primaryLabel}", ${ontologyResolution.primaryAssociationCount.toLocaleString()} associations)${crossRefInline}; the top ${bioResult.targets.length} targets were evaluated.`,
    `ChEMBL identified ${candidates.length} named compounds preserving ${repResult.totalEdgesPreserved} curated drug–target edges across ${repResult.targetsWithDrugs} of ${repResult.targetsQueried} UniProt-mapped targets (${repurposingCount} repurposing candidates and ${precedentCount} drugs with existing clinical precedent in ${bioResult.disease.resolvedName}).`,
    `PubMed E-utilities returned raw drug–disease hits for ${rawHitCandidatesCount} of ${candidates.length} candidates; classification of ${totalPmids} retrieved PMIDs confirmed direct disease-relevant records for ${directLiteratureSupportedCount} candidates (${totalDirectRelevantPmids} direct disease-relevant, ${totalOffDiseasePmids} off-disease flagged).`,
  ];

  let executiveSummary: ExecutiveSummary = {
    retrievedFactsSummary,
    geminiOverview: null,
    geminiScientificCaveats: [],
    evidenceLinkedSynthesis: null,
    geminiStatus: 'unavailable',
  };

  if (candidates.length > 0) {
    throwIfAborted(signal);
    try {
      const geminiOut = await synthesizeRepurposingEvidence({
        disease: bioResult.disease,
        targets: bioResult.targets,
        candidates,
        signal,
      });
      throwIfAborted(signal);

      for (const candidate of candidates) {
        const interp = geminiOut.candidateInterpretations[candidate.moleculeChemblId];
        if (interp) {
          candidate.geminiInterpretation = interp;
        }
      }

      executiveSummary = {
        retrievedFactsSummary,
        geminiOverview: geminiOut.overview,
        geminiScientificCaveats: geminiOut.scientificCaveats,
        evidenceLinkedSynthesis: geminiOut.evidenceLinkedSynthesis,
        geminiStatus: 'completed',
      };

      const { validation } = geminiOut.evidenceLinkedSynthesis;
      if (validation.strippedUngroundedCitations.length > 0) {
        warnings.push(
          `Citation validation guard stripped ${validation.strippedUngroundedCitations.length} ungrounded ID(s) from Gemini synthesis output.`
        );
      }

      audits.push({
        source: 'Gemini',
        status: 'ok',
        endpoint: `Interactions API (${config.gemini.model})`,
        recordsRetrieved: Object.keys(geminiOut.candidateInterpretations).length,
        durationMs: Date.now() - synthStart,
        note: `Generated 4-section evidence-linked synthesis and candidate interpretations. Citation guard verified ${validation.verifiedCitationCount}/${validation.totalCitationsChecked} cited IDs (${validation.strippedUngroundedCitations.length} ungrounded stripped).`,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw err;
      }
      const errMessage = err instanceof Error ? err.message : String(err);
      logger.warn('programLeadAgent', 'Gemini synthesis unavailable; returning retrieved evidence only', {
        error: errMessage,
      });
      warnings.push(`Gemini synthesis unavailable: ${errMessage}`);

      executiveSummary = {
        retrievedFactsSummary,
        geminiOverview: null,
        geminiScientificCaveats: [],
        evidenceLinkedSynthesis: null,
        geminiStatus: 'unavailable',
        geminiError: errMessage,
      };

      audits.push({
        source: 'Gemini',
        status: 'unavailable',
        endpoint: `Interactions API (${config.gemini.model})`,
        recordsRetrieved: 0,
        durationMs: Date.now() - synthStart,
        note: `AI interpretation unavailable (${errMessage}). All retrieved Open Targets, ChEMBL, and PubMed records remain intact.`,
      });
    }
  } else {
    audits.push({
      source: 'Gemini',
      status: 'partial',
      endpoint: `Interactions API (${config.gemini.model})`,
      recordsRetrieved: 0,
      durationMs: Date.now() - synthStart,
      note: 'Skipped Gemini candidate synthesis because zero ChEMBL drug candidates were retrieved.',
    });
  }

  // Record on-demand AlphaFold DB v6 entry in provenance audit trail
  const uniprotMappedCount = bioResult.targets.filter((t) => Boolean(t.uniprotId)).length;
  audits.push({
    source: 'AlphaFold DB v6',
    status: 'skipped',
    endpoint: `${config.apis.alphafoldBaseUrl}/{uniprotId}`,
    recordsRetrieved: 0,
    durationMs: 0,
    note:
      uniprotMappedCount > 0
        ? `On-demand structure metadata ready for ${uniprotMappedCount} UniProt-mapped target${
            uniprotMappedCount === 1 ? '' : 's'
          } (fetched and cached when inspecting a target in Targets & Pathways or Network).`
        : 'Skipped during batch pipeline; no UniProt-mapped targets available for on-demand lookup.',
  });

  updateStage('program_lead', {
    status: executiveSummary.geminiStatus === 'completed' ? 'completed' : 'warning',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - leadStart,
    summary:
      executiveSummary.geminiStatus === 'completed'
        ? `Compiled final report for ${bioResult.disease.resolvedName} with ${candidates.length} audited candidates and grounded Gemini synthesis`
        : `Compiled factual report for ${bioResult.disease.resolvedName} with ${candidates.length} candidates (Gemini synthesis unavailable)`,
  });

  return {
    runId,
    generatedAt: new Date().toISOString(),
    disease: bioResult.disease,
    targets: bioResult.targets,
    candidates,
    reactomeEnrichment: bioResult.reactomeEnrichment,
    executiveSummary,
    stages,
    audits,
    warnings,
  };
}
