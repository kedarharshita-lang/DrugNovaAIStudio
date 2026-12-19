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
  }
): Promise<AnalysisReport> {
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
      ? `Primary ontology ID: ${request.diseaseId}`
      : 'Resolving ontology identifier via Open Targets',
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
    });
    audits.push(bioResult.audit);
    warnings.push(...bioResult.warnings);

    updateStage('biology', {
      status: bioResult.targets.length > 0 ? 'completed' : 'warning',
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - bioStart,
      summary: `Verified ${bioResult.disease.resolvedName} (${bioResult.disease.primaryId}) — ${bioResult.targets.length} top targets retrieved from ${bioResult.disease.totalAssociatedTargets.toLocaleString()} total associations`,
      detail: bioResult.targets.slice(0, 6).map((t) => t.approvedSymbol).join(', '),
    });
  } catch (err) {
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
  const repStart = Date.now();
  updateStage('repurposing', {
    status: 'running',
    startedAt: new Date(repStart).toISOString(),
    summary: `Mapping ${bioResult.targets.length} Open Targets genes to ChEMBL human protein targets and mechanisms`,
  });

  const repResult = await runRepurposingAgent({
    targets: bioResult.targets,
    maxCandidates,
  });
  audits.push(repResult.audit);
  warnings.push(...repResult.warnings);

  updateStage('repurposing', {
    status: repResult.candidates.length > 0 ? 'completed' : 'warning',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - repStart,
    summary:
      repResult.candidates.length > 0
        ? `Retrieved ${repResult.candidates.length} named compounds across ${repResult.targetsWithDrugs} druggable targets in ChEMBL`
        : 'No named ChEMBL drug mechanisms found for the retrieved top targets',
    detail: repResult.candidates.slice(0, 5).map((c) => c.drugName).join(', '),
  });

  // =========================================================================
  // Stage 4: Evidence Critic Agent — PubMed + Rule-Based Audit
  // =========================================================================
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
  });
  audits.push(criticResult.audit);
  warnings.push(...criticResult.warnings);

  const totalPmids = criticResult.candidates.reduce(
    (acc, c) => acc + c.literature.retrievedReferences.length,
    0
  );
  updateStage('evidence_critic', {
    status: criticResult.audit.status === 'unavailable' ? 'warning' : 'completed',
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - criticStart,
    summary: `Audited ${criticResult.candidates.length} candidates with ${totalPmids} traceable PubMed citations and transparent risk flags`,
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
  const literatureSupportedCount = candidates.filter(
    (c) => c.literature.totalDrugDiseaseHits > 0
  ).length;

  const retrievedFactsSummary: string[] = [
    `Open Targets verified ${bioResult.disease.resolvedName} (${bioResult.disease.primaryId}${
      bioResult.disease.efoId && bioResult.disease.efoId !== bioResult.disease.primaryId
        ? ` / cross-referenced ${bioResult.disease.efoId}`
        : ''
    }) with ${bioResult.disease.totalAssociatedTargets.toLocaleString()} total associated targets; the top ${bioResult.targets.length} targets were evaluated.`,
    `ChEMBL identified ${candidates.length} named compounds with curated target mechanisms across ${repResult.targetsWithDrugs} of ${repResult.targetsQueried} UniProt-mapped targets (${repurposingCount} repurposing candidates and ${precedentCount} drugs with existing clinical precedent in ${bioResult.disease.resolvedName}).`,
    `PubMed E-utilities found direct drug-disease publications for ${literatureSupportedCount} of ${candidates.length} candidates (${totalPmids} verifiable PMIDs attached).`,
  ];

  let executiveSummary: ExecutiveSummary = {
    retrievedFactsSummary,
    geminiOverview: null,
    geminiScientificCaveats: [],
    geminiStatus: 'unavailable',
  };

  if (candidates.length > 0) {
    try {
      const geminiOut = await synthesizeRepurposingEvidence({
        disease: bioResult.disease,
        candidates,
      });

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
        geminiStatus: 'completed',
      };

      audits.push({
        source: 'Gemini',
        status: 'ok',
        endpoint: `Interactions API (${config.gemini.model})`,
        recordsRetrieved: Object.keys(geminiOut.candidateInterpretations).length,
        durationMs: Date.now() - synthStart,
        note: 'Generated grounded interpretations strictly from retrieved Open Targets, ChEMBL, and PubMed records.',
      });
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : String(err);
      logger.warn('programLeadAgent', 'Gemini synthesis unavailable; returning retrieved evidence only', {
        error: errMessage,
      });
      warnings.push(`Gemini synthesis unavailable: ${errMessage}`);

      executiveSummary = {
        retrievedFactsSummary,
        geminiOverview: null,
        geminiScientificCaveats: [],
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
    executiveSummary,
    stages,
    audits,
    warnings,
  };
}
