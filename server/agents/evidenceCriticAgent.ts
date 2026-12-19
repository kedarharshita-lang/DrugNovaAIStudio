/**
 * Evidence Critic Agent (Workflow Stage 4).
 *
 * Retrieves published scientific literature from PubMed E-utilities for each
 * drug candidate, fetches batched abstracts via efetch, classifies retrieved
 * PMIDs (lightweight Gemini model with deterministic fallback when abstracts
 * are missing), keeps raw PubMed hit counts strictly separate from direct
 * disease-relevant counts, applies transparent rule-based evidence categories,
 * and flags safety/translational/off-disease risks.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import type { ChemblCandidateRecord } from '../services/chemblService.ts';
import {
  fetchPubMedAbstractsByPmids,
  searchCandidateLiterature,
  type PubmedLiteratureResult,
} from '../services/pubmedService.ts';
import {
  classifyPubMedRecords,
  type PubMedClassificationItem,
} from '../services/pubmedClassifierService.ts';
import { buildDeterministicCandidateAssessment } from '../services/candidateAssessmentService.ts';
import { fetchCandidateClinicalTrials } from '../services/clinicalTrialsService.ts';
import { isAbortError, throwIfAborted } from '../services/httpClient.ts';
import type {
  BiologicalTarget,
  CandidateClinicalTrialsSummary,
  CandidateEvidenceAssessment,
  CandidatePriorityTier,
  ClassifiedPubMedRecord,
  DataSourceAudit,
  DiseaseProfile,
  EvidenceCategory,
  RepurposingCandidate,
} from '../../shared/types.ts';

export interface EvidenceCriticInput {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  chemblCandidates: ChemblCandidateRecord[];
  signal?: AbortSignal;
}

export interface EvidenceCriticOutput {
  candidates: RepurposingCandidate[];
  audit: DataSourceAudit;
  clinicalTrialsAudit: DataSourceAudit;
  warnings: string[];
}

function isOffDiseaseRecord(record: ClassifiedPubMedRecord): boolean {
  return (
    record.diseaseMatch === 'off_target' ||
    record.evidenceClass === 'off_disease_or_unrelated'
  );
}

function isDirectDiseaseRelevantDrugRecord(record: ClassifiedPubMedRecord): boolean {
  return (
    record.queryScope === 'drug_and_disease' &&
    record.diseaseMatch === 'direct' &&
    !isOffDiseaseRecord(record)
  );
}

function matchesSelectedDisease(
  indicationTerm: string | null,
  indicationEfoId: string | null,
  disease: DiseaseProfile
): boolean {
  const knownIds = [
    disease.primaryId,
    disease.efoId,
    disease.mondoId,
    ...disease.ontologyResolution.crossRefs.map((ref) => ref.id),
  ]
    .filter((id): id is string => Boolean(id))
    .map((id) => id.toLowerCase());

  if (indicationEfoId && knownIds.includes(indicationEfoId.toLowerCase())) {
    return true;
  }

  if (!indicationTerm) return false;
  const termLower = indicationTerm.toLowerCase();
  const names = [disease.requestedName, disease.resolvedName]
    .map((n) => n.toLowerCase().trim())
    .filter(Boolean);

  for (const name of names) {
    if (termLower.includes(name) || name.includes(termLower)) {
      return true;
    }
    if (name.includes('sickle cell') && termLower.includes('sickle cell')) {
      return true;
    }
  }

  return false;
}

function evaluateCandidateEvidence(params: {
  chembl: ChemblCandidateRecord;
  linkedTargets: BiologicalTarget[];
  disease: DiseaseProfile;
  totalDrugDiseaseHits: number;
  directDiseaseRelevantCount: number;
  offDiseaseCount: number;
  classifiedRecords: ClassifiedPubMedRecord[];
}): CandidateEvidenceAssessment {
  const {
    chembl,
    linkedTargets,
    disease,
    totalDrugDiseaseHits,
    directDiseaseRelevantCount,
    offDiseaseCount,
    classifiedRecords,
  } = params;

  const uniqueTargetSymbols = Array.from(
    new Set(chembl.edges.map((e) => e.targetSymbol))
  );
  const targetListLabel = uniqueTargetSymbols.join(', ');
  const primaryTargetSymbol = uniqueTargetSymbols[0] || 'linked target';

  const matchingDiseaseIndications = chembl.knownIndications.filter((ind) =>
    matchesSelectedDisease(ind.efoTerm || ind.meshHeading, ind.efoId, disease)
  );

  const isApprovedForTargetDisease = matchingDiseaseIndications.some(
    (ind) => (ind.maxPhaseForInd ?? 0) >= 4
  );
  const hasClinicalTrialForTargetDisease = matchingDiseaseIndications.some(
    (ind) => (ind.maxPhaseForInd ?? 0) >= 1
  );

  const repurposingStatus: 'Repurposing Candidate' | 'Existing Clinical Precedent' =
    isApprovedForTargetDisease || hasClinicalTrialForTargetDisease
      ? 'Existing Clinical Precedent'
      : 'Repurposing Candidate';

  const hasGeneticOrPathwayLink = linkedTargets.some((t) =>
    t.evidenceDatatypes.some((d) =>
      ['genetic_association', 'affected_pathway', 'animal_model'].includes(d.id)
    )
  );
  const allEvidenceLabels = Array.from(
    new Set(
      linkedTargets.flatMap((t) => t.evidenceDatatypes.map((d) => d.label))
    )
  );

  const drugScopedRecords = classifiedRecords.filter(
    (r) => r.queryScope === 'drug_and_disease'
  );
  const targetOnlyPubmedCount = classifiedRecords.filter(
    (r) => r.queryScope === 'target_and_disease'
  ).length;
  const safetyRecordsCount = drugScopedRecords.filter(
    (r) => r.evidenceClass === 'safety_or_adverse_event'
  ).length;
  const directNonSafetyCount = classifiedRecords.filter(
    (r) =>
      isDirectDiseaseRelevantDrugRecord(r) &&
      r.evidenceClass !== 'safety_or_adverse_event'
  ).length;

  let category: EvidenceCategory;
  let categoryBasis: string;

  const edgeSummary =
    chembl.targetCount > 1
      ? `${chembl.edges.length} ChEMBL relationships spanning ${chembl.targetCount} targets (${targetListLabel})`
      : `a curated ChEMBL mechanism on ${primaryTargetSymbol}`;

  if (isApprovedForTargetDisease || hasClinicalTrialForTargetDisease) {
    category = 'Established Clinical Precedent in Disease';
    categoryBasis = isApprovedForTargetDisease
      ? `ChEMBL records an approved indication (Phase 4) for this drug in ${disease.resolvedName}, linked via ${edgeSummary}, with ${totalDrugDiseaseHits.toLocaleString()} raw PubMed hits (${directDiseaseRelevantCount} of ${drugScopedRecords.length} classified records directly matching ${disease.requestedName}). Included as a clinical benchmark rather than a novel repurposing discovery.`
      : `ChEMBL records prior clinical investigation in ${disease.resolvedName}, linked via ${edgeSummary}, alongside ${totalDrugDiseaseHits.toLocaleString()} raw PubMed hits (${directDiseaseRelevantCount} directly disease-relevant among classified records).`;
  } else if (chembl.isApprovedDrug && directNonSafetyCount > 0) {
    category = 'Literature-Supported Repurposing Hypothesis';
    categoryBasis = `Approved drug (Phase 4 for other indications) with ${edgeSummary}. PubMed returned ${totalDrugDiseaseHits.toLocaleString()} raw drug–disease hits, of which ${directDiseaseRelevantCount} of ${drugScopedRecords.length} classified records directly match ${disease.requestedName}. Clinical efficacy in ${disease.requestedName} remains unestablished until validated in controlled trials.`;
  } else if ((chembl.maxPhase ?? 0) >= 2 && (hasGeneticOrPathwayLink || allEvidenceLabels.length > 0)) {
    category = 'Mechanistic Target-Linked Hypothesis';
    const pubmedClause =
      totalDrugDiseaseHits === 0
        ? `no direct PubMed publications were found linking ${chembl.drugName} to ${disease.requestedName}`
        : directDiseaseRelevantCount === 0
          ? `${totalDrugDiseaseHits.toLocaleString()} raw PubMed hit(s) were returned, but none of the ${drugScopedRecords.length} classified records directly supported ${disease.requestedName}`
          : `classified direct disease-relevant PubMed records were limited to safety/adverse-event reports (${safetyRecordsCount}) rather than efficacy support`;

    categoryBasis = `Linked to Open Targets disease-associated target${
      chembl.targetCount > 1 ? 's' : ''
    } (${targetListLabel}) via ${edgeSummary} (clinical Phase ${
      chembl.maxPhase ?? 'N/A'
    } in other indications), but ${pubmedClause}. Target engagement alone does not demonstrate therapeutic efficacy.`;
  } else {
    category = 'Exploratory Preclinical Link';
    categoryBasis = `Early-stage or non-approved compound (max Phase ${
      chembl.maxPhase ?? 'unknown'
    }) linked primarily through target association with ${targetListLabel} (${directDiseaseRelevantCount} directly disease-relevant classified PubMed records from ${totalDrugDiseaseHits.toLocaleString()} raw hits). Requires substantial preclinical validation.`;
  }

  const limitations: string[] = [
    `Curated ChEMBL relationship${
      chembl.edges.length > 1 ? 's' : ''
    } with ${targetListLabel} establish pharmacological target activity, not therapeutic efficacy or clinical benefit in ${disease.requestedName}.`,
  ];

  if (totalDrugDiseaseHits === 0) {
    limitations.push(
      `No direct PubMed articles matched both "${chembl.drugName}" and "${disease.requestedName}" in title/abstract search.${
        targetOnlyPubmedCount > 0
          ? ` Displayed PMIDs reflect target-disease biology (${primaryTargetSymbol}) only.`
          : ''
      }`
    );
  } else {
    limitations.push(
      `Raw PubMed co-occurrence (${totalDrugDiseaseHits.toLocaleString()} hits) is separated from classified direct disease relevance (${directDiseaseRelevantCount} of ${drugScopedRecords.length} classified drug–disease records); full-text appraisal remains required.`
    );
  }

  if (offDiseaseCount > 0) {
    limitations.push(
      `${offDiseaseCount} of ${classifiedRecords.length} retrieved PubMed record${
        offDiseaseCount === 1 ? '' : 's'
      } were classified as off-disease or unrelated to ${disease.requestedName} and excluded from direct disease-relevant counts.`
    );
  }

  if (!hasGeneticOrPathwayLink) {
    limitations.push(
      `Open Targets association for ${targetListLabel} in ${disease.resolvedName} relies on ${
        allEvidenceLabels.join(', ') || 'non-genetic sources'
      } without direct germline genetic causality evidence.`
    );
  }

  if (chembl.knownIndications.length === 0) {
    limitations.push('ChEMBL does not list structured EFO/MeSH clinical indications for this molecule.');
  }

  const riskFlags: string[] = [];
  if (chembl.withdrawnFlag) {
    riskFlags.push(
      `Withdrawn Drug: ChEMBL flags ${chembl.drugName} as withdrawn from market${
        chembl.withdrawnReason ? ` (${chembl.withdrawnReason})` : ''
      }.`
    );
  }
  if (chembl.blackBoxWarning) {
    riskFlags.push(
      `Black Box Warning: Regulatory boxed safety warning recorded in ChEMBL; careful benefit-risk review is required.`
    );
  }
  if (safetyRecordsCount > 0) {
    riskFlags.push(
      `Safety / Adverse-Event Literature: ${safetyRecordsCount} classified PubMed record${
        safetyRecordsCount === 1 ? '' : 's'
      } primarily discuss safety, toxicity, or adverse events rather than therapeutic benefit.`
    );
  }
  if (!chembl.isApprovedDrug) {
    riskFlags.push(
      `Not Regulatory Approved (Max Clinical Phase ${chembl.maxPhase ?? 'Preclinical'}): Higher translational and CMC uncertainty than approved drugs.`
    );
  }

  const indirectEdges = chembl.edges.filter((e) => e.directInteraction === false);
  if (indirectEdges.length > 0) {
    const indirectTargets = Array.from(
      new Set(indirectEdges.map((e) => e.targetSymbol))
    ).join(', ');
    riskFlags.push(
      `Indirect Mechanism Annotation: ChEMBL mechanism curation marks ${
        indirectEdges.length === chembl.edges.length
          ? 'all preserved drug–target edges'
          : `edge(s) on ${indirectTargets}`
      } as indirect (direct_interaction = 0 in ChEMBL MoA curation) rather than direct target engagement.`
    );
  }

  if (
    uniqueTargetSymbols.some((sym) => sym.startsWith('OPR')) ||
    chembl.atcClassifications.some((code) => code.startsWith('N02A'))
  ) {
    riskFlags.push(
      'Symptomatic / Opioid Class Caution: Associated with pain management rather than disease-modifying pathology; dependence and respiratory safety risks apply.'
    );
  }

  return {
    category,
    categoryBasis,
    isApprovedForTargetDisease,
    repurposingStatus,
    limitations,
    riskFlags,
  };
}

export async function runEvidenceCriticAgent(
  input: EvidenceCriticInput
): Promise<EvidenceCriticOutput> {
  const started = Date.now();
  const warnings: string[] = [];
  const targetByEnsembl = new Map<string, BiologicalTarget>(
    input.targets.map((t) => [t.ensemblId, t])
  );

  logger.info('evidenceCriticAgent', 'Auditing candidates against PubMed literature', {
    candidateCount: input.chemblCandidates.length,
    diseaseName: input.disease.requestedName,
  });

  // Step 1: Retrieve raw PubMed hit counts and summaries sequentially (NCBI rate-limited)
  interface PendingCandidateLit {
    chembl: ChemblCandidateRecord;
    linkedTargets: BiologicalTarget[];
    rawLit: PubmedLiteratureResult;
  }

  const pending: PendingCandidateLit[] = [];
  let totalPubmedRefsRetrieved = 0;
  let pubmedErrors = 0;

  for (const chembl of input.chemblCandidates) {
    throwIfAborted(input.signal);
    if (chembl.edges.length === 0) continue;

    const seenEnsg = new Set<string>();
    const linkedTargets: BiologicalTarget[] = [];
    for (const edge of chembl.edges) {
      if (seenEnsg.has(edge.targetEnsg)) continue;
      seenEnsg.add(edge.targetEnsg);
      const t = targetByEnsembl.get(edge.targetEnsg);
      if (t) linkedTargets.push(t);
    }

    const primaryTargetSymbol = chembl.edges[0].targetSymbol;

    let rawLit: PubmedLiteratureResult = {
      totalDrugDiseaseHits: 0,
      retrievedReferences: [],
      pubmedSearchUrl: `${config.apis.pubmedWebBaseUrl}/?term=${encodeURIComponent(
        `"${chembl.drugName}" AND "${input.disease.requestedName}"`
      )}`,
      queryUsed: `"${chembl.drugName}"[Title/Abstract] AND "${input.disease.requestedName}"[Title/Abstract]`,
    };

    try {
      rawLit = await searchCandidateLiterature({
        drugName: chembl.drugName,
        targetSymbol: primaryTargetSymbol,
        diseaseName: input.disease.requestedName,
        alternateDiseaseName: input.disease.resolvedName,
        signal: input.signal,
      });
      totalPubmedRefsRetrieved += rawLit.retrievedReferences.length;
    } catch (err) {
      if (isAbortError(err) || input.signal?.aborted) {
        throw err;
      }
      pubmedErrors += 1;
      warnings.push(
        `PubMed query failed for ${chembl.drugName}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    pending.push({ chembl, linkedTargets, rawLit });
  }

  // Step 2: Fetch abstracts & publication types in ONE batched PubMed efetch XML call
  throwIfAborted(input.signal);
  const allRetrievedPmids = pending.flatMap((p) =>
    p.rawLit.retrievedReferences.map((r) => r.pmid)
  );
  const abstractsByPmid = await fetchPubMedAbstractsByPmids(
    allRetrievedPmids,
    input.signal
  );

  const classificationItems: PubMedClassificationItem[] = [];
  for (const entry of pending) {
    const targetSymbols = Array.from(
      new Set(entry.chembl.edges.map((e) => e.targetSymbol))
    );
    for (const ref of entry.rawLit.retrievedReferences) {
      const meta = abstractsByPmid.get(ref.pmid);
      if (meta) {
        ref.abstractText = meta.abstractText;
        ref.publicationTypes = meta.publicationTypes;
      }
      classificationItems.push({
        itemKey: `${entry.chembl.moleculeChemblId}:${ref.pmid}`,
        drugName: entry.chembl.drugName,
        targetSymbols,
        reference: ref,
      });
    }
  }

  // Step 3: Classify retrieved PMIDs via lightweight Gemini model (with deterministic fallback)
  throwIfAborted(input.signal);
  const classificationResult = await classifyPubMedRecords({
    disease: input.disease,
    items: classificationItems,
    signal: input.signal,
  });

  if (classificationResult.warning) {
    warnings.push(classificationResult.warning);
  }

  // Step 4: Assemble classified literature counts and rule-based evidence assessments
  const evaluatedCandidates: RepurposingCandidate[] = [];
  let totalDirectRelevantRecords = 0;
  let totalOffDiseaseRecords = 0;

  for (const entry of pending) {
    const classifiedRecords: ClassifiedPubMedRecord[] = [];
    for (const ref of entry.rawLit.retrievedReferences) {
      const itemKey = `${entry.chembl.moleculeChemblId}:${ref.pmid}`;
      const classified = classificationResult.recordsByKey.get(itemKey);
      if (classified) {
        classifiedRecords.push(classified);
      }
    }

    const directDiseaseRelevantCount = classifiedRecords.filter((r) =>
      isDirectDiseaseRelevantDrugRecord(r)
    ).length;
    const offDiseaseCount = classifiedRecords.filter((r) =>
      isOffDiseaseRecord(r)
    ).length;

    totalDirectRelevantRecords += directDiseaseRelevantCount;
    totalOffDiseaseRecords += offDiseaseCount;

    const matchingDiseaseIndications = entry.chembl.knownIndications.filter((ind) =>
      matchesSelectedDisease(ind.efoTerm || ind.meshHeading, ind.efoId, input.disease)
    );
    const isApprovedForTargetDisease = matchingDiseaseIndications.some(
      (ind) => (ind.maxPhaseForInd ?? 0) >= 4
    );
    const hasClinicalTrialForTargetDisease = matchingDiseaseIndications.some(
      (ind) => (ind.maxPhaseForInd ?? 0) >= 1
    );

    const candidateAssessment = buildDeterministicCandidateAssessment({
      chembl: entry.chembl,
      linkedTargets: entry.linkedTargets,
      disease: input.disease,
      isApprovedForTargetDisease,
      hasClinicalTrialForTargetDisease,
      totalDrugDiseaseHits: entry.rawLit.totalDrugDiseaseHits,
      directDiseaseRelevantCount,
      offDiseaseCount,
      classifiedRecords,
    });

    const assessment = evaluateCandidateEvidence({
      chembl: entry.chembl,
      linkedTargets: entry.linkedTargets,
      disease: input.disease,
      totalDrugDiseaseHits: entry.rawLit.totalDrugDiseaseHits,
      directDiseaseRelevantCount,
      offDiseaseCount,
      classifiedRecords,
    });

    evaluatedCandidates.push({
      ...entry.chembl,
      literature: {
        totalDrugDiseaseHits: entry.rawLit.totalDrugDiseaseHits,
        directDiseaseRelevantCount,
        offDiseaseCount,
        classifiedRecords,
        pubmedSearchUrl: entry.rawLit.pubmedSearchUrl,
        queryUsed: entry.rawLit.queryUsed,
      },
      assessment,
      candidateAssessment,
      geminiInterpretation: null,
    });
  }

  // Order transparently by deterministic 4-tier priority, then direct disease-relevant count, then raw hits
  const tierOrder: Record<CandidatePriorityTier, number> = {
    mechanistic_repurposing_hypothesis: 0,
    previously_investigated: 1,
    existing_treatment: 2,
    exploratory_preclinical: 3,
  };

  evaluatedCandidates.sort((a, b) => {
    const tierDiff =
      tierOrder[a.candidateAssessment.tier] -
      tierOrder[b.candidateAssessment.tier];
    if (tierDiff !== 0) return tierDiff;
    const directDiff =
      b.literature.directDiseaseRelevantCount - a.literature.directDiseaseRelevantCount;
    if (directDiff !== 0) return directDiff;
    return b.literature.totalDrugDiseaseHits - a.literature.totalDrugDiseaseHits;
  });

  // Step 5: Additive non-blocking ClinicalTrials.gov v2 reality check (bounded concurrency = 3)
  throwIfAborted(input.signal);
  const trialsStartedAt = Date.now();
  const clinicalTrialsByChembl = new Map<string, CandidateClinicalTrialsSummary>();
  const CONCURRENCY = 3;
  let nextIdx = 0;

  const runTrialWorker = async () => {
    while (nextIdx < evaluatedCandidates.length) {
      throwIfAborted(input.signal);
      const idx = nextIdx;
      nextIdx += 1;
      const cand = evaluatedCandidates[idx];
      if (!cand) continue;
      const summary = await fetchCandidateClinicalTrials(
        input.disease.requestedName || input.disease.resolvedName,
        cand.drugName,
        input.signal
      );
      clinicalTrialsByChembl.set(cand.moleculeChemblId, summary);
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(CONCURRENCY, evaluatedCandidates.length) },
      () => runTrialWorker()
    )
  );
  throwIfAborted(input.signal);

  let totalTrialsRetrieved = 0;
  let trialsSucceeded = 0;
  let trialsUnavailable = 0;
  let candidatesWithTrials = 0;

  for (const cand of evaluatedCandidates) {
    const summary = clinicalTrialsByChembl.get(cand.moleculeChemblId);
    if (summary) {
      cand.clinicalTrials = summary;
      if (summary.status === 'ok') {
        trialsSucceeded += 1;
        totalTrialsRetrieved += summary.studies.length;
        if (summary.studies.length > 0) {
          candidatesWithTrials += 1;
        }
      } else {
        trialsUnavailable += 1;
      }
    }
  }

  const clinicalTrialsDurationMs = Date.now() - trialsStartedAt;
  const clinicalTrialsAudit: DataSourceAudit = {
    source: 'ClinicalTrials.gov v2',
    status:
      evaluatedCandidates.length === 0
        ? 'skipped'
        : trialsSucceeded === 0 && trialsUnavailable > 0
          ? 'unavailable'
          : trialsUnavailable > 0
            ? 'partial'
            : 'ok',
    endpoint: `${config.apis.clinicalTrialsBaseUrl}/studies`,
    recordsRetrieved: totalTrialsRetrieved,
    durationMs: clinicalTrialsDurationMs,
    note:
      evaluatedCandidates.length === 0
        ? 'No candidates available for ClinicalTrials.gov v2 lookup.'
        : trialsSucceeded === 0 && trialsUnavailable > 0
          ? `ClinicalTrials.gov v2 unavailable for all ${trialsUnavailable} candidate lookups; continuing without blocking report.`
          : `Retrieved ${totalTrialsRetrieved} deduplicated NCT studies across ${candidatesWithTrials} of ${evaluatedCandidates.length} candidates${
              trialsUnavailable > 0
                ? ` (${trialsUnavailable} lookup${trialsUnavailable === 1 ? '' : 's'} unavailable)`
                : ''
            }.`,
  };

  const durationMs = Date.now() - started;
  const classifierNote = classificationResult.classifierModelUsed
    ? `Classified ${classificationResult.geminiClassifiedCount} abstract-backed PMIDs via ${classificationResult.classifierModelUsed} and ${classificationResult.fallbackClassifiedCount} via deterministic fallback (${totalDirectRelevantRecords} direct disease-relevant, ${totalOffDiseaseRecords} off-disease flagged).`
    : `Classified ${classificationResult.fallbackClassifiedCount} PMIDs via deterministic fallback (${totalDirectRelevantRecords} direct disease-relevant, ${totalOffDiseaseRecords} off-disease flagged).`;

  const audit: DataSourceAudit = {
    source: 'PubMed',
    status:
      pubmedErrors > 0 && totalPubmedRefsRetrieved === 0
        ? 'unavailable'
        : pubmedErrors > 0
          ? 'partial'
          : 'ok',
    endpoint: config.apis.pubmedBaseUrl,
    recordsRetrieved: totalPubmedRefsRetrieved,
    durationMs,
    note: `Retrieved ${totalPubmedRefsRetrieved} verified PubMed references across ${evaluatedCandidates.length} candidates. ${classifierNote}${
      pubmedErrors > 0 ? ` ${pubmedErrors} candidate lookups encountered PubMed errors.` : ''
    }`,
  };

  return {
    candidates: evaluatedCandidates,
    audit,
    clinicalTrialsAudit,
    warnings,
  };
}
