/**
 * Server-side Gemini AI synthesis service using @google/genai Interactions API.
 *
 * Scientific integrity guardrail:
 * Gemini ONLY interprets retrieved biological data from Open Targets, ChEMBL,
 * and PubMed. It must never invent genes, mechanisms, citations, or efficacy claims.
 */

import { GoogleGenAI } from '@google/genai';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import type {
  DiseaseProfile,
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
              '1-2 sentence explanation of how the established ChEMBL drug-target mechanism connects to the Open Targets disease-associated target and pathways.',
          },
          evidenceSynthesis: {
            type: 'string',
            description:
              '1-2 sentence interpretation distinguishing established drug-target binding, target-disease association, and direct PubMed literature support.',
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
  required: ['overview', 'scientificCaveats', 'candidates'],
} as const;

const SYSTEM_INSTRUCTION = `You are a cautious translational pharmacology analyst assisting DrugNova, an evidence-grounded drug repurposing research platform.

STRICT SCIENTIFIC INTEGRITY RULES:
1. Interpret ONLY the retrieved Open Targets, ChEMBL, and PubMed evidence provided in the prompt JSON.
2. NEVER invent genes, pathways, mechanisms of action, clinical trial outcomes, PubMed IDs, authors, or numerical evidence scores.
3. Explicitly distinguish three separate layers of evidence:
   (a) Established drug-target pharmacology (from ChEMBL),
   (b) Biological target-disease association (from Open Targets),
   (c) Published literature linking the drug to the disease (from PubMed).
4. NEVER frame a drug-target interaction alone as proof of clinical efficacy in the target disease.
5. Clearly surface safety considerations (such as black box warnings, withdrawn status, or lack of direct disease literature) whenever present in the input data.
6. Write in crisp, objective biomedical research prose.`;

/**
 * Generates grounded Gemini interpretations for the compiled repurposing report.
 */
export async function synthesizeRepurposingEvidence(params: {
  disease: DiseaseProfile;
  candidates: RepurposingCandidate[];
}): Promise<GeminiSynthesisOutput> {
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
      primaryId: params.disease.primaryId,
      efoId: params.disease.efoId ?? null,
      mondoId: params.disease.mondoId ?? null,
      totalAssociatedTargets: params.disease.totalAssociatedTargets,
    },
    candidates: params.candidates.map((c) => ({
      moleculeChemblId: c.moleculeChemblId,
      drugName: c.drugName,
      moleculeType: c.moleculeType,
      maxPhase: c.maxPhase,
      firstApprovalYear: c.firstApprovalYear,
      blackBoxWarning: c.blackBoxWarning,
      withdrawnFlag: c.withdrawnFlag,
      withdrawnReason: c.withdrawnReason,
      establishedMechanism: {
        targetSymbol: c.mechanism.targetSymbol,
        targetPrefName: c.mechanism.targetPrefName,
        mechanismOfAction: c.mechanism.mechanismOfAction,
        actionType: c.mechanism.actionType,
      },
      knownIndications: c.knownIndications
        .map((i) => i.efoTerm || i.meshHeading)
        .filter(Boolean)
        .slice(0, 5),
      targetDiseaseEvidence: {
        evidenceDatatypes: c.targetDiseaseContext.evidenceDatatypes,
        pathways: c.targetDiseaseContext.pathways.slice(0, 4),
      },
      pubmedEvidence: {
        totalDirectDrugDiseaseHits: c.literature.totalDrugDiseaseHits,
        retrievedTitles: c.literature.retrievedReferences.map((r) => ({
          pmid: r.pmid,
          year: r.pubDate,
          scope: r.queryScope,
          title: r.title,
        })),
      },
      ruleBasedAssessment: {
        category: c.assessment.category,
        repurposingStatus: c.assessment.repurposingStatus,
        riskFlags: c.assessment.riskFlags,
        limitations: c.assessment.limitations,
      },
    })),
  };

  const prompt = `Analyze the following retrieved biomedical records for ${params.disease.resolvedName} (${params.disease.primaryId}) and return a structured JSON interpretation strictly grounded in these records:\n\n${JSON.stringify(
    compactEvidence,
    null,
    2
  )}`;

  logger.info('geminiService', 'Calling Gemini Interactions API for evidence synthesis', {
    model: config.gemini.model,
    candidateCount: params.candidates.length,
  });

  const interaction = await ai.interactions.create({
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

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty synthesis response.');
  }

  const parsed = JSON.parse(rawText) as {
    overview: string;
    scientificCaveats: string[];
    candidates: Array<{
      moleculeChemblId: string;
      mechanisticRationale: string;
      evidenceSynthesis: string;
      keyUncertainties: string;
    }>;
  };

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
    candidateInterpretations,
  };
}
