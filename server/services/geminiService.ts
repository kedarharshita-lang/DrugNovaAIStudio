/**
 * Server-side Gemini AI synthesis service using @google/genai Interactions API.
 *
 * Enforces a strict structured JSON schema with four citation-linked sections
 * (summaryClaims, contradictoryEvidence, missingEvidence, researchRecommendations)
 * alongside concise per-candidate interpretations, and runs a post-validation
 * guard stripping any citation ID not present in the retrieved run payload.
 */

import { GoogleGenAI } from '@google/genai';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { formatInteractionLabel } from '../../shared/interactionLabels.ts';
import {
  validateAndSanitizeSynthesis,
  type RawEvidenceLinkedSynthesis,
} from './citationValidationService.ts';
import { RequestAbortedError, throwIfAborted } from './httpClient.ts';
import type {
  BiologicalTarget,
  DiseaseProfile,
  EvidenceLinkedSynthesis,
  GeminiCandidateInterpretation,
  RepurposingCandidate,
} from '../../shared/types.ts';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  if (!config.gemini.apiKey) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: config.gemini.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export interface GeminiSynthesisOutput {
  overview: string;
  scientificCaveats: string[];
  evidenceLinkedSynthesis: EvidenceLinkedSynthesis;
  candidateInterpretations: Record<string, GeminiCandidateInterpretation>;
}

const SYNTHESIS_SCHEMA = {
  type: 'object',
  properties: {
    overview: {
      type: 'string',
      description:
        'Concise 2-3 sentence scientific synthesis interpreting the retrieved targets, drug mechanisms, and literature coverage without inventing new facts or claiming unproven efficacy.',
    },
    scientificCaveats: {
      type: 'array',
      items: { type: 'string' },
      description:
        '3 to 4 concrete methodological caveats or translational risks grounded strictly in the retrieved dataset.',
    },
    summaryClaims: {
      type: 'array',
      description:
        '3 to 5 high-signal evidence-backed summary claims grounded strictly in retrieved IDs.',
      items: {
        type: 'object',
        properties: {
          claim: {
            type: 'string',
            description: 'Concise factual synthesis claim grounded in retrieved records.',
          },
          citations: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Exact retrieved IDs supporting this claim (e.g., ENSG..., CHEMBL..., PMID:..., NCT..., MONDO:..., EFO:...).',
          },
        },
        required: ['claim', 'citations'],
      },
    },
    contradictoryEvidence: {
      type: 'array',
      description:
        '1 to 4 conflicts, safety vs efficacy tensions, market withdrawals, or single-modality discrepancies observed in the retrieved data.',
      items: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description: 'Short title for the discrepancy or tension.',
          },
          conflict: {
            type: 'string',
            description:
              'Concise explanation of the conflicting evidence (e.g., clinical precedent vs market withdrawal, or high target rank vs lack of genetic evidence).',
          },
          citations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact retrieved IDs documenting this conflict.',
          },
        },
        required: ['topic', 'conflict', 'citations'],
      },
    },
    missingEvidence: {
      type: 'array',
      description:
        '2 to 4 concrete translational, genetic, assay, or clinical evidence gaps observed across retrieved targets and candidates.',
      items: {
        type: 'object',
        properties: {
          gap: {
            type: 'string',
            description: 'Specific missing evidence item grounded in the retrieved dataset.',
          },
          citations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact retrieved IDs to which this gap applies.',
          },
        },
        required: ['gap', 'citations'],
      },
    },
    researchRecommendations: {
      type: 'array',
      description:
        '2 to 4 actionable next-step experimental or literature appraisal recommendations grounded in retrieved records.',
      items: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'Concrete next-step research or validation action.',
          },
          rationale: {
            type: 'string',
            description: '1-2 sentence rationale citing retrieved gaps, tiers, or safety flags.',
          },
          citations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact retrieved IDs relevant to this recommendation.',
          },
        },
        required: ['action', 'rationale', 'citations'],
      },
    },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          moleculeChemblId: {
            type: 'string',
            description: 'Exact ChEMBL ID provided in the input.',
          },
          mechanisticRationale: {
            type: 'string',
            description:
              '1-2 sentence explanation of how the retrieved ChEMBL mechanism(s) connect to the Open Targets disease-associated target(s) and pathways, respecting each edge interactionLabel.',
          },
          evidenceSynthesis: {
            type: 'string',
            description:
              '1-2 sentence interpretation distinguishing curated drug-target mechanism provenance (never claiming direct binding unless sourceType is direct_binding_assay), target-disease association, and direct PubMed literature support.',
          },
          keyUncertainties: {
            type: 'string',
            description:
              '1-2 sentence summary of main translational gaps, safety flags, or missing clinical evidence.',
          },
        },
        required: [
          'moleculeChemblId',
          'mechanisticRationale',
          'evidenceSynthesis',
          'keyUncertainties',
        ],
      },
    },
  },
  required: [
    'overview',
    'scientificCaveats',
    'summaryClaims',
    'contradictoryEvidence',
    'missingEvidence',
    'researchRecommendations',
    'candidates',
  ],
} as const;

const SYSTEM_INSTRUCTION = `You are a cautious translational pharmacology analyst assisting DrugNova, an evidence-grounded drug repurposing research platform.

STRICT SCIENTIFIC INTEGRITY & CITATION RULES:
1. Interpret ONLY the retrieved Open Targets, ChEMBL, PubMed, and ClinicalTrials.gov v2 evidence provided in the prompt JSON.
2. NEVER invent genes, pathways, mechanisms of action, binding assays, clinical trial outcomes, PubMed IDs, NCT IDs, ChEMBL IDs, Ensembl IDs, ontology IDs, or numerical evidence scores.
3. CITATION GROUNDING RULE: Every item in summaryClaims, contradictoryEvidence, missingEvidence, and researchRecommendations MUST populate citations[] ONLY with exact IDs copied verbatim from the input JSON using canonical prefixes: ENSG..., CHEMBL..., PMID:..., NCT..., MONDO:..., or EFO:.... Never emit an ID not present in the input payload.
4. Explicitly distinguish three separate layers of evidence:
   (a) Established drug-target mechanism provenance (from ChEMBL, respecting each edge's interactionLabel),
   (b) Biological target-disease association (from Open Targets and its 6-dimension evidenceProfile),
   (c) Published literature linking the drug to the disease (from PubMed, distinguishing raw hits from classified direct disease-relevant records).
5. INTERACTION TERMINOLOGY RULE: NEVER describe a drug-target edge as "direct binding" unless its sourceType is strictly "direct_binding_assay" ("Direct binding (assay-verified)"). Edges with sourceType "curated_mechanism_of_action" must be described accurately as curated ChEMBL mechanisms of action (MoA), not assay-verified binding.
6. Respect the deterministic pre-Gemini candidateAssessment tier (existing_treatment, previously_investigated, mechanistic_repurposing_hypothesis, exploratory_preclinical) and safety flags (withdrawnFlag, blackBoxWarning, safety_or_adverse_event PMIDs).
7. NEVER frame a drug-target interaction alone as proof of clinical efficacy in the target disease.
8. Write in crisp, objective biomedical research prose.`;

/**
 * Generates citation-validated Gemini interpretations for the compiled repurposing report.
 */
export async function synthesizeRepurposingEvidence(params: {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  candidates: RepurposingCandidate[];
  signal?: AbortSignal;
}): Promise<GeminiSynthesisOutput> {
  throwIfAborted(params.signal);
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Retrieved biological evidence is displayed without AI interpretation.'
    );
  }

  // Provide a compact, strictly factual payload of retrieved records to Gemini
  const compactEvidence = {
    disease: {
      requestedName: params.disease.requestedName,
      resolvedName: params.disease.resolvedName,
      primaryId: params.disease.primaryId.replace('_', ':'),
      efoId: params.disease.efoId ? params.disease.efoId.replace('_', ':') : null,
      mondoId: params.disease.mondoId ? params.disease.mondoId.replace('_', ':') : null,
      totalAssociatedTargets: params.disease.totalAssociatedTargets,
      ontologyResolution: {
        primaryId: params.disease.ontologyResolution.primaryId.replace('_', ':'),
        primaryLabel: params.disease.ontologyResolution.primaryLabel,
        primaryAssociationCount: params.disease.ontologyResolution.primaryAssociationCount,
        crossRefs: params.disease.ontologyResolution.crossRefs.map((ref) => ({
          id: ref.id.replace('_', ':'),
          label: ref.label,
          associationCount: ref.associationCount,
          relation: ref.relation,
        })),
        selectionReason: params.disease.ontologyResolution.selectionReason,
      },
    },
    targets: params.targets.map((t) => ({
      ensemblId: t.ensemblId,
      symbol: t.approvedSymbol,
      rank: t.associationRank,
      evidenceProfile: {
        genetic: t.evidenceProfile.geneticEvidence.label,
        molecular: t.evidenceProfile.molecularEvidence.label,
        pathway: t.evidenceProfile.pathwayRelevance.label,
        clinicalPrecedent: t.evidenceProfile.clinicalPrecedent.label,
        tractability: t.evidenceProfile.tractability.label,
        diversity: t.evidenceProfile.evidenceDiversity.label,
      },
    })),
    candidates: params.candidates.map((c) => ({
      moleculeChemblId: c.moleculeChemblId,
      drugName: c.drugName,
      moleculeType: c.moleculeType,
      maxPhase: c.maxPhase,
      firstApprovalYear: c.firstApprovalYear,
      blackBoxWarning: c.blackBoxWarning,
      withdrawnFlag: c.withdrawnFlag,
      withdrawnReason: c.withdrawnReason,
      deterministicTier: c.candidateAssessment.tier,
      tierRationale: c.candidateAssessment.tierRationale,
      availabilityChecklist: c.candidateAssessment.evidenceChecklist.map((item) => ({
        row: item.label,
        status: item.status,
      })),
      targetCount: c.targetCount,
      mechanismCount: c.mechanismCount,
      edges: c.edges.map((e) => ({
        edgeId: e.edgeId,
        targetSymbol: e.targetSymbol,
        targetEnsg: e.targetEnsg,
        targetChemblId: e.targetChemblId,
        sourceType: e.sourceType,
        interactionLabel: formatInteractionLabel(e),
        mechanismOfAction: e.mechanismOfAction,
        actionType: e.actionType,
        chemblIndirectFlag: e.directInteraction === false,
      })),
      knownIndications: c.knownIndications
        .map((i) => i.efoTerm || i.meshHeading)
        .filter(Boolean)
        .slice(0, 5),
      pubmedEvidence: {
        rawDrugDiseaseHits: c.literature.totalDrugDiseaseHits,
        directDiseaseRelevantCount: c.literature.directDiseaseRelevantCount,
        offDiseaseCount: c.literature.offDiseaseCount,
        classifiedRecords: c.literature.classifiedRecords.map((r) => ({
          citationId: `PMID:${r.pmid}`,
          year: r.year,
          scope: r.queryScope,
          diseaseMatch: r.diseaseMatch,
          evidenceClass: r.evidenceClass,
          rationale: r.rationale,
          title: r.title,
        })),
      },
      clinicalTrials: c.clinicalTrials
        ? {
            status: c.clinicalTrials.status,
            activeCount: c.clinicalTrials.activeCount,
            completedCount: c.clinicalTrials.completedCount,
            terminatedOrWithdrawnCount: c.clinicalTrials.terminatedOrWithdrawnCount,
            highestPhase: c.clinicalTrials.highestPhase,
            studies: c.clinicalTrials.studies.map((s) => ({
              nctId: s.nctId,
              overallStatus: s.overallStatus,
              phases: s.phases,
              startDate: s.startDate,
            })),
          }
        : null,
      ruleBasedAssessment: {
        category: c.assessment.category,
        repurposingStatus: c.assessment.repurposingStatus,
        riskFlags: c.assessment.riskFlags,
        limitations: c.assessment.limitations,
      },
    })),
  };

  const prompt = `Analyze the following retrieved biomedical records for ${params.disease.resolvedName} (${params.disease.primaryId.replace('_', ':')}) and return a structured JSON interpretation strictly grounded in these records. Every citation in summaryClaims, contradictoryEvidence, missingEvidence, and researchRecommendations must copy exact IDs from this JSON:\n\n${JSON.stringify(
    compactEvidence,
    null,
    2
  )}`;

  logger.info('geminiService', 'Calling Gemini Interactions API for evidence-linked synthesis', {
    model: config.gemini.model,
    candidateCount: params.candidates.length,
    targetCount: params.targets.length,
  });

  const interactionPromise = ai.interactions.create({
    model: config.gemini.model,
    input: prompt,
    system_instruction: SYSTEM_INSTRUCTION,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: SYNTHESIS_SCHEMA,
    },
    store: false,
  });

  const interaction = await (params.signal
    ? new Promise<Awaited<typeof interactionPromise>>((resolve, reject) => {
        const onAbort = () => reject(new RequestAbortedError());
        if (params.signal!.aborted) {
          onAbort();
          return;
        }
        params.signal!.addEventListener('abort', onAbort, { once: true });
        interactionPromise.then(
          (res) => {
            params.signal!.removeEventListener('abort', onAbort);
            resolve(res);
          },
          (err) => {
            params.signal!.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      })
    : interactionPromise);

  throwIfAborted(params.signal);

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty synthesis response.');
  }

  const parsed = JSON.parse(rawText) as RawEvidenceLinkedSynthesis & {
    overview: string;
    scientificCaveats: string[];
    candidates: Array<{
      moleculeChemblId: string;
      mechanisticRationale: string;
      evidenceSynthesis: string;
      keyUncertainties: string;
    }>;
  };

  // Run post-validation citation guard against the retrieved run payload
  const evidenceLinkedSynthesis = validateAndSanitizeSynthesis({
    raw: parsed,
    disease: params.disease,
    targets: params.targets,
    candidates: params.candidates,
  });

  if (evidenceLinkedSynthesis.validation.strippedUngroundedCitations.length > 0) {
    logger.warn(
      'geminiService',
      'Post-validation guard stripped ungrounded citation IDs from Gemini synthesis',
      {
        strippedCount:
          evidenceLinkedSynthesis.validation.strippedUngroundedCitations.length,
        strippedIds:
          evidenceLinkedSynthesis.validation.strippedUngroundedCitations,
      }
    );
  }

  const candidateInterpretations: Record<string, GeminiCandidateInterpretation> = {};
  for (const item of parsed.candidates ?? []) {
    if (item.moleculeChemblId) {
      candidateInterpretations[item.moleculeChemblId] = {
        mechanisticRationale: item.mechanisticRationale,
        evidenceSynthesis: item.evidenceSynthesis,
        keyUncertainties: item.keyUncertainties,
      };
    }
  }

  return {
    overview: parsed.overview || '',
    scientificCaveats: Array.isArray(parsed.scientificCaveats) ? parsed.scientificCaveats : [],
    evidenceLinkedSynthesis,
    candidateInterpretations,
  };
}
