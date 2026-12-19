/**
 * PubMed Evidence Classification Service (P0.4).
 *
 * Classifies retrieved PubMed records by disease relevance (diseaseMatch) and
 * study evidence class (evidenceClass) using a fast/lightweight Gemini model
 * (`gemini-3.5-flash-lite` by default) when abstracts are available, with an
 * explicit deterministic fallback whenever abstracts are missing or Gemini is
 * unavailable.
 *
 * Scientific integrity rule:
 * Classification strictly audits retrieved PubMed titles, abstracts, and
 * publication types without inventing clinical outcomes or inflating off-disease
 * hits into direct therapeutic support.
 */

import { GoogleGenAI } from '@google/genai';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  isAbortError,
  RequestAbortedError,
  throwIfAborted,
} from './httpClient.ts';
import type {
  ClassifiedPubMedRecord,
  DiseaseProfile,
  LiteratureReference,
  PubMedDiseaseMatch,
  PubMedEvidenceClass,
} from '../../shared/types.ts';

const VALID_DISEASE_MATCHES = new Set<PubMedDiseaseMatch>([
  'direct',
  'related_condition',
  'off_target',
  'unclear',
]);

const VALID_EVIDENCE_CLASSES = new Set<PubMedEvidenceClass>([
  'clinical_trial_or_interventional',
  'observational_disease_cohort',
  'safety_or_adverse_event',
  'preclinical_or_mechanistic',
  'review_or_editorial',
  'off_disease_or_unrelated',
]);

let cachedClassifierClient: GoogleGenAI | null = null;

function getClassifierClient(): GoogleGenAI | null {
  if (!config.gemini.apiKey) return null;
  if (!cachedClassifierClient) {
    cachedClassifierClient = new GoogleGenAI({
      apiKey: config.gemini.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClassifierClient;
}

export interface PubMedClassificationItem {
  /** Unique key per candidate-citation pair: `${moleculeChemblId}:${pmid}` */
  itemKey: string;
  drugName: string;
  targetSymbols: string[];
  reference: LiteratureReference;
}

export interface PubMedClassificationBatchResult {
  recordsByKey: Map<string, ClassifiedPubMedRecord>;
  geminiClassifiedCount: number;
  fallbackClassifiedCount: number;
  classifierModelUsed: string | null;
  warning?: string;
}

const CLASSIFIER_SCHEMA = {
  type: 'object',
  properties: {
    classifications: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          itemKey: {
            type: 'string',
            description: 'Exact itemKey provided in the input array.',
          },
          diseaseMatch: {
            type: 'string',
            enum: ['direct', 'related_condition', 'off_target', 'unclear'],
          },
          evidenceClass: {
            type: 'string',
            enum: [
              'clinical_trial_or_interventional',
              'observational_disease_cohort',
              'safety_or_adverse_event',
              'preclinical_or_mechanistic',
              'review_or_editorial',
              'off_disease_or_unrelated',
            ],
          },
          rationale: {
            type: 'string',
            description:
              'Concise 1-sentence grounded rationale (<= 180 chars) referencing only facts stated in the provided title/abstract.',
          },
        },
        required: ['itemKey', 'diseaseMatch', 'evidenceClass', 'rationale'],
      },
    },
  },
  required: ['classifications'],
} as const;

const CLASSIFIER_SYSTEM_INSTRUCTION = `You are a biomedical literature triage classifier for DrugNova.
Classify each PubMed article strictly from its retrieved title, abstract, journal, publication types, and queryScope relative to the specified target disease and candidate drug.

RULES:
1. Ground every decision strictly in the provided title, abstract, and publication types. Never invent results or endpoints.
2. diseaseMatch definitions:
   - "direct": The target disease itself is a primary focus of the article.
   - "related_condition": Focuses on a related syndrome, overlapping pathology, or secondary complication rather than directly studying the target disease as primary condition.
   - "off_target": Primarily investigates an unrelated disease/indication (e.g., oncology or unrelated disorder) where the target disease is incidental, absent, or only mentioned in passing.
   - "unclear": Title and abstract do not provide enough context to determine disease alignment.
3. evidenceClass definitions:
   - "clinical_trial_or_interventional": Human interventional clinical trial (Phase 1-4, randomized or open-label).
   - "observational_disease_cohort": Human observational cohort, registry, retrospective, cross-sectional, or case-series study in the disease.
   - "safety_or_adverse_event": Primary focus on drug toxicity, adverse events, safety risk, overdose, or contraindications.
   - "preclinical_or_mechanistic": In vitro, ex vivo, cellular, biochemical, genetic, or animal model mechanistic study.
   - "review_or_editorial": Narrative review, systematic review, meta-analysis, guideline, editorial, or commentary.
   - "off_disease_or_unrelated": Study addresses an unrelated disease or does not evaluate the candidate drug/target in the target disease.
4. If queryScope is "target_and_disease", note in the rationale that the article evaluates target-disease biology rather than the candidate drug directly.
5. Keep each rationale concise (1 sentence, plain biomedical prose, no speculation).`;

function buildDiseasePatterns(disease: DiseaseProfile): string[] {
  const rawNames = [disease.requestedName, disease.resolvedName]
    .map((n) => n.toLowerCase().trim())
    .filter(Boolean);
  const patterns = new Set<string>(rawNames);

  for (const name of rawNames) {
    if (name.includes('sickle cell')) {
      patterns.add('sickle cell');
      patterns.add('sickle-cell');
      patterns.add('drepanocyt');
      patterns.add('hbss');
      patterns.add('hemoglobin s');
    }
    if (name.includes('pulmonary fibrosis')) {
      patterns.add('pulmonary fibrosis');
      patterns.add('ipf');
    }
    if (name.includes('pulmonary arterial hypertension')) {
      patterns.add('pulmonary arterial hypertension');
      patterns.add('pulmonary hypertension');
    }
  }

  return Array.from(patterns);
}

/**
 * Deterministic metadata/title classifier used whenever a PubMed record lacks an
 * abstract or when the lightweight Gemini classifier is unavailable.
 */
export function classifyPubMedRecordDeterministically(
  item: PubMedClassificationItem,
  disease: DiseaseProfile,
  fallbackContextNote?: string
): ClassifiedPubMedRecord {
  const { reference, drugName } = item;
  const titleLower = reference.title.toLowerCase();
  const abstractLower = (reference.abstractText || '').toLowerCase();
  const combinedText = `${titleLower} ${abstractLower}`;
  const pubTypesLower = (reference.publicationTypes ?? []).map((t) => t.toLowerCase());

  const diseasePatterns = buildDiseasePatterns(disease);
  const directDiseaseInTitle = diseasePatterns.some((p) => titleLower.includes(p));
  const directDiseaseInCombined = diseasePatterns.some((p) => combinedText.includes(p));

  const drugInCombined =
    drugName.trim().length >= 3 && combinedText.includes(drugName.toLowerCase());

  const offDiseaseCancerPattern =
    /\b(carcinoma|adenocarcinoma|melanoma|glioblastoma|sarcoma|lymphoma|leukemia|myeloma|solid tumor|oncology|chemotherapy-induced|metastatic cancer)\b/i;
  const targetDiseaseIsCancer = offDiseaseCancerPattern.test(
    `${disease.requestedName} ${disease.resolvedName}`
  );

  // Determine diseaseMatch deterministically
  let diseaseMatch: PubMedDiseaseMatch;
  if (directDiseaseInTitle) {
    diseaseMatch = 'direct';
  } else if (directDiseaseInCombined) {
    diseaseMatch =
      !targetDiseaseIsCancer && offDiseaseCancerPattern.test(titleLower)
        ? 'off_target'
        : 'direct';
  } else if (!targetDiseaseIsCancer && offDiseaseCancerPattern.test(titleLower)) {
    diseaseMatch = 'off_target';
  } else if (
    /\b(hemoglobinopathy|thalassemia|hemolytic anemia|anemia|vaso-occlusive|pulmonary|fibrosis|hypertension)\b/i.test(
      titleLower
    )
  ) {
    diseaseMatch = 'related_condition';
  } else {
    diseaseMatch = 'unclear';
  }

  // Determine evidenceClass deterministically from publicationTypes & title keywords
  let evidenceClass: PubMedEvidenceClass;
  const isReview =
    pubTypesLower.some((pt) =>
      /(review|editorial|comment|letter|guideline|meta-analysis|consensus)/i.test(pt)
    ) ||
    /\b(review|meta-analysis|systematic review|editorial|commentary|guideline|perspective|overview)\b/i.test(
      titleLower
    );

  const isClinicalTrial =
    pubTypesLower.some((pt) =>
      /(randomized controlled trial|clinical trial|controlled clinical trial|pragmatic clinical trial)/i.test(
        pt
      )
    ) ||
    /\b(randomized|randomised|phase\s*[1-4i]+|clinical trial|double-blind|placebo-controlled|open-label trial)\b/i.test(
      combinedText
    );

  const isSafety =
    /\b(adverse event|adverse reaction|toxicity|hepatotoxicity|cardiotoxicity|myelosuppression|side effect|overdose|withdrawal|safety profile|pharmacovigilance|boxed warning|contraindicat|drug-induced)\b/i.test(
      titleLower
    );

  const isPreclinical =
    /\b(in vitro|in vivo|murine|mouse|mice|rat|rats|animal model|preclinical|cell line|erythroid|mechanism|pathway|expression|inhibition|binding|molecular|assay|transgenic)\b/i.test(
      titleLower
    );

  const isObservational =
    /\b(cohort|retrospective|prospective|registry|real-world|observational|case-control|cross-sectional|case report|case series|patients with|hospitalized|outcomes in)\b/i.test(
      combinedText
    ) || pubTypesLower.some((pt) => /(observational study|case reports|multicenter study)/i.test(pt));

  if (diseaseMatch === 'off_target') {
    evidenceClass = 'off_disease_or_unrelated';
  } else if (isReview) {
    evidenceClass = 'review_or_editorial';
  } else if (isSafety) {
    evidenceClass = 'safety_or_adverse_event';
  } else if (isClinicalTrial) {
    evidenceClass = 'clinical_trial_or_interventional';
  } else if (isObservational) {
    evidenceClass = 'observational_disease_cohort';
  } else if (isPreclinical) {
    evidenceClass = 'preclinical_or_mechanistic';
  } else {
    evidenceClass = 'preclinical_or_mechanistic';
  }

  const hasAbstract = Boolean(
    reference.abstractText && reference.abstractText.trim().length >= 30
  );

  const scopeNote =
    reference.queryScope === 'target_and_disease'
      ? `Target-disease query (${item.targetSymbols[0] || 'linked target'}) without direct ${drugName} mention. `
      : !drugInCombined && !hasAbstract
        ? `Title does not explicitly name ${drugName}. `
        : '';

  const contextPrefix =
    fallbackContextNote ||
    (!hasAbstract
      ? 'Abstract missing in PubMed; deterministic title/metadata classification. '
      : 'Deterministic fallback classification from PubMed metadata. ');

  const matchSummary =
    diseaseMatch === 'direct'
      ? `Matches ${disease.requestedName} in retrieved text.`
      : diseaseMatch === 'related_condition'
        ? `Appears to address a related condition rather than ${disease.requestedName} directly.`
        : diseaseMatch === 'off_target'
          ? `Title focuses on an unrelated indication outside ${disease.requestedName}.`
          : `Disease alignment with ${disease.requestedName} could not be confirmed without abstract text.`;

  return {
    pmid: reference.pmid,
    title: reference.title,
    journal: reference.journal,
    year: reference.year,
    authors: reference.authors,
    doi: reference.doi,
    pubmedUrl: reference.pubmedUrl,
    queryScope: reference.queryScope,
    hasAbstract,
    diseaseMatch,
    evidenceClass,
    rationale: `${contextPrefix}${scopeNote}${matchSummary}`.trim(),
    classificationMethod: 'deterministic_fallback',
  };
}

/**
 * Classifies a batch of retrieved PubMed references across all candidates.
 * Records with abstracts are classified in a single batched call to a fast
 * Gemini model; records missing abstracts (or any errors) use deterministic fallback.
 */
export async function classifyPubMedRecords(params: {
  disease: DiseaseProfile;
  items: PubMedClassificationItem[];
  signal?: AbortSignal;
}): Promise<PubMedClassificationBatchResult> {
  throwIfAborted(params.signal);
  const recordsByKey = new Map<string, ClassifiedPubMedRecord>();
  let geminiClassifiedCount = 0;
  let fallbackClassifiedCount = 0;

  if (params.items.length === 0) {
    return {
      recordsByKey,
      geminiClassifiedCount: 0,
      fallbackClassifiedCount: 0,
      classifierModelUsed: null,
    };
  }

  const withAbstracts: PubMedClassificationItem[] = [];
  const withoutAbstracts: PubMedClassificationItem[] = [];

  for (const item of params.items) {
    const hasAbstract = Boolean(
      item.reference.abstractText && item.reference.abstractText.trim().length >= 30
    );
    if (hasAbstract) {
      withAbstracts.push(item);
    } else {
      withoutAbstracts.push(item);
    }
  }

  // Deterministic fallback immediately for any PubMed record lacking an abstract
  for (const item of withoutAbstracts) {
    recordsByKey.set(
      item.itemKey,
      classifyPubMedRecordDeterministically(
        item,
        params.disease,
        'PubMed abstract unavailable; classified via deterministic title/publication-type fallback. '
      )
    );
    fallbackClassifiedCount += 1;
  }

  if (withAbstracts.length === 0) {
    return {
      recordsByKey,
      geminiClassifiedCount,
      fallbackClassifiedCount,
      classifierModelUsed: null,
    };
  }

  const ai = getClassifierClient();
  if (!ai) {
    for (const item of withAbstracts) {
      recordsByKey.set(
        item.itemKey,
        classifyPubMedRecordDeterministically(
          item,
          params.disease,
          'Gemini classifier unavailable (API key not configured); deterministic fallback applied. '
        )
      );
      fallbackClassifiedCount += 1;
    }
    return {
      recordsByKey,
      geminiClassifiedCount,
      fallbackClassifiedCount,
      classifierModelUsed: null,
      warning:
        'PubMed evidence classification fell back to deterministic rules because GEMINI_API_KEY is not configured.',
    };
  }

  const payload = {
    targetDisease: {
      requestedName: params.disease.requestedName,
      resolvedName: params.disease.resolvedName,
      primaryId: params.disease.primaryId,
    },
    articles: withAbstracts.map((item) => ({
      itemKey: item.itemKey,
      pmid: item.reference.pmid,
      candidateDrug: item.drugName,
      linkedTargets: item.targetSymbols,
      queryScope: item.reference.queryScope,
      year: item.reference.year,
      journal: item.reference.journal,
      publicationTypes: item.reference.publicationTypes ?? [],
      title: item.reference.title,
      abstract: (item.reference.abstractText || '').slice(0, 1400),
    })),
  };

  try {
    logger.info('pubmedClassifierService', 'Running lightweight Gemini PubMed classification', {
      model: config.gemini.classifierModel,
      abstractBackedCount: withAbstracts.length,
      missingAbstractFallbackCount: withoutAbstracts.length,
    });

    const interactionPromise = ai.interactions.create({
      model: config.gemini.classifierModel,
      input: `Classify these ${withAbstracts.length} retrieved PubMed records for ${params.disease.resolvedName} (${params.disease.primaryId}):\n\n${JSON.stringify(
        payload
      )}`,
      system_instruction: CLASSIFIER_SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: CLASSIFIER_SCHEMA,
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
      throw new Error('Gemini classifier returned an empty response.');
    }

    const parsed = JSON.parse(rawText) as {
      classifications?: Array<{
        itemKey: string;
        diseaseMatch: string;
        evidenceClass: string;
        rationale: string;
      }>;
    };

    const byKey = new Map<
      string,
      { diseaseMatch: PubMedDiseaseMatch; evidenceClass: PubMedEvidenceClass; rationale: string }
    >();

    for (const entry of parsed.classifications ?? []) {
      if (!entry?.itemKey) continue;
      if (
        !VALID_DISEASE_MATCHES.has(entry.diseaseMatch as PubMedDiseaseMatch) ||
        !VALID_EVIDENCE_CLASSES.has(entry.evidenceClass as PubMedEvidenceClass)
      ) {
        continue;
      }

      let diseaseMatch = entry.diseaseMatch as PubMedDiseaseMatch;
      const evidenceClass = entry.evidenceClass as PubMedEvidenceClass;
      // Keep diseaseMatch and evidenceClass mutually consistent
      if (evidenceClass === 'off_disease_or_unrelated' && diseaseMatch === 'direct') {
        diseaseMatch = 'off_target';
      }

      byKey.set(entry.itemKey, {
        diseaseMatch,
        evidenceClass,
        rationale: (entry.rationale || '').trim() || 'Classified from PubMed title and abstract.',
      });
    }

    for (const item of withAbstracts) {
      const classified = byKey.get(item.itemKey);
      if (classified) {
        recordsByKey.set(item.itemKey, {
          pmid: item.reference.pmid,
          title: item.reference.title,
          journal: item.reference.journal,
          year: item.reference.year,
          authors: item.reference.authors,
          doi: item.reference.doi,
          pubmedUrl: item.reference.pubmedUrl,
          queryScope: item.reference.queryScope,
          hasAbstract: true,
          diseaseMatch: classified.diseaseMatch,
          evidenceClass: classified.evidenceClass,
          rationale: classified.rationale,
          classificationMethod: 'gemini',
        });
        geminiClassifiedCount += 1;
      } else {
        recordsByKey.set(
          item.itemKey,
          classifyPubMedRecordDeterministically(
            item,
            params.disease,
            'Classifier omitted record; deterministic fallback applied. '
          )
        );
        fallbackClassifiedCount += 1;
      }
    }

    return {
      recordsByKey,
      geminiClassifiedCount,
      fallbackClassifiedCount,
      classifierModelUsed: config.gemini.classifierModel,
    };
  } catch (err) {
    if (isAbortError(err) || params.signal?.aborted) {
      throw err;
    }
    const errMessage = err instanceof Error ? err.message : String(err);
    logger.warn(
      'pubmedClassifierService',
      'Gemini PubMed classification failed; falling back to deterministic classifier',
      { error: errMessage }
    );

    for (const item of withAbstracts) {
      recordsByKey.set(
        item.itemKey,
        classifyPubMedRecordDeterministically(
          item,
          params.disease,
          'Gemini classifier unavailable for this run; deterministic fallback applied. '
        )
      );
      fallbackClassifiedCount += 1;
    }

    return {
      recordsByKey,
      geminiClassifiedCount: 0,
      fallbackClassifiedCount,
      classifierModelUsed: null,
      warning: `Lightweight Gemini PubMed classifier failed (${errMessage}); deterministic fallback classification was applied to retrieved PMIDs.`,
    };
  }
}
