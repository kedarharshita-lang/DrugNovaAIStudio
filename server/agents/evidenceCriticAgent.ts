/**
 * Evidence Critic Agent (Workflow Stage 4).
 *
 * Retrieves published scientific literature from PubMed E-utilities for each
 * drug candidate, distinguishes established drug-target pharmacology from
 * disease-specific clinical evidence, applies transparent rule-based evidence
 * categories (no arbitrary numerical scores), and flags safety/translational risks.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import type { ChemblCandidateRecord } from '../services/chemblService.ts';
import { searchCandidateLiterature } from '../services/pubmedService.ts';
import type {
  BiologicalTarget,
  CandidateEvidenceAssessment,
  DataSourceAudit,
  DiseaseProfile,
  EvidenceCategory,
  RepurposingCandidate,
} from '../../shared/types.ts';

export interface EvidenceCriticInput {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  chemblCandidates: ChemblCandidateRecord[];
}

export interface EvidenceCriticOutput {
  candidates: RepurposingCandidate[];
  audit: DataSourceAudit;
  warnings: string[];
}

function matchesSelectedDisease(
  indicationTerm: string | null,
  indicationEfoId: string | null,
  disease: DiseaseProfile
): boolean {
  const knownIds = [disease.primaryId, disease.efoId, disease.mondoId]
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
    // Handle sickle cell variants (e.g., "sickle cell anemia" vs "sickle cell disease")
    if (name.includes('sickle cell') && termLower.includes('sickle cell')) {
      return true;
    }
  }

  return false;
}

function evaluateCandidateEvidence(params: {
  chembl: ChemblCandidateRecord;
  target: BiologicalTarget;
  disease: DiseaseProfile;
  totalDrugDiseaseHits: number;
  directPubmedCount: number;
  targetOnlyPubmedCount: number;
}): CandidateEvidenceAssessment {
  const { chembl, target, disease, totalDrugDiseaseHits, directPubmedCount, targetOnlyPubmedCount } =
    params;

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

  const hasGeneticOrPathwayLink = target.evidenceDatatypes.some((d) =>
    ['genetic_association', 'affected_pathway', 'animal_model'].includes(d.id)
  );

  let category: EvidenceCategory;
  let categoryBasis: string;

  if (isApprovedForTargetDisease || hasClinicalTrialForTargetDisease) {
    category = 'Established Clinical Precedent in Disease';
    categoryBasis = isApprovedForTargetDisease
      ? `ChEMBL records an approved indication (Phase 4) for this drug in ${disease.resolvedName}, with ${totalDrugDiseaseHits.toLocaleString()} PubMed drug-disease publications indexed. Included as a clinical benchmark rather than a novel repurposing discovery.`
      : `ChEMBL records prior clinical investigation in ${disease.resolvedName}, alongside ${totalDrugDiseaseHits.toLocaleString()} indexed PubMed drug-disease publications.`;
  } else if (chembl.isApprovedDrug && directPubmedCount > 0) {
    category = 'Literature-Supported Repurposing Hypothesis';
    categoryBasis = `Approved drug (Phase 4 for other indications) with an established ChEMBL mechanism on ${target.approvedSymbol} and ${totalDrugDiseaseHits.toLocaleString()} PubMed publications mentioning both ${chembl.drugName} and ${disease.requestedName}. Clinical efficacy in ${disease.requestedName} remains unestablished until validated in controlled trials.`;
  } else if ((chembl.maxPhase ?? 0) >= 2 && (hasGeneticOrPathwayLink || target.evidenceDatatypes.length > 0)) {
    category = 'Mechanistic Target-Linked Hypothesis';
    categoryBasis = `Established ChEMBL drug-target interaction on Open Targets disease-associated target ${target.approvedSymbol} (clinical Phase ${chembl.maxPhase ?? 'N/A'} in other indications), but ${
      directPubmedCount === 0
        ? `no direct PubMed publications were found linking ${chembl.drugName} to ${disease.requestedName}`
        : `limited direct PubMed literature (${totalDrugDiseaseHits} hits) exists`
    }. Target engagement alone does not demonstrate therapeutic efficacy.`;
  } else {
    category = 'Exploratory Preclinical Link';
    categoryBasis = `Early-stage or non-approved compound (max Phase ${chembl.maxPhase ?? 'unknown'}) linked solely through target association with ${target.approvedSymbol}. Requires substantial preclinical validation.`;
  }

  const limitations: string[] = [
    `A verified ChEMBL interaction with ${target.approvedSymbol} establishes pharmacological target activity, not therapeutic efficacy or clinical benefit in ${disease.requestedName}.`,
  ];

  if (directPubmedCount === 0) {
    limitations.push(
      `No direct PubMed articles matched both "${chembl.drugName}" and "${disease.requestedName}" in title/abstract search.${
        targetOnlyPubmedCount > 0
          ? ` Displayed PMIDs reflect target-disease biology (${target.approvedSymbol}) only.`
          : ''
      }`
    );
  } else {
    limitations.push(
      `PubMed co-occurrence (${totalDrugDiseaseHits.toLocaleString()} hits) includes observational studies, case reports, mechanistic papers, or negative/adverse-event reports and requires manual full-text appraisal.`
    );
  }

  if (!hasGeneticOrPathwayLink) {
    limitations.push(
      `Open Targets association for ${target.approvedSymbol} in ${disease.resolvedName} relies on ${
        target.evidenceDatatypes.map((d) => d.label).join(', ') || 'non-genetic sources'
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
  if (!chembl.isApprovedDrug) {
    riskFlags.push(
      `Not Regulatory Approved (Max Clinical Phase ${chembl.maxPhase ?? 'Preclinical'}): Higher translational and CMC uncertainty than approved drugs.`
    );
  }
  if (chembl.mechanism.directInteraction === false) {
    riskFlags.push(
      'Indirect Mechanism: ChEMBL annotates this drug-target interaction as indirect rather than direct molecular binding.'
    );
  }
  if (
    target.approvedSymbol.startsWith('OPR') ||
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

  const evaluatedCandidates: RepurposingCandidate[] = [];
  let totalPubmedRefsRetrieved = 0;
  let pubmedErrors = 0;

  // Query PubMed sequentially to respect NCBI E-utilities rate limits cleanly
  for (const chembl of input.chemblCandidates) {
    const target = targetByEnsembl.get(chembl.mechanism.targetEnsemblId);
    if (!target) continue;

    let literature = {
      totalDrugDiseaseHits: 0,
      retrievedReferences: [] as RepurposingCandidate['literature']['retrievedReferences'],
      pubmedSearchUrl: `${config.apis.pubmedWebBaseUrl}/?term=${encodeURIComponent(
        `"${chembl.drugName}" AND "${input.disease.requestedName}"`
      )}`,
      queryUsed: `"${chembl.drugName}"[Title/Abstract] AND "${input.disease.requestedName}"[Title/Abstract]`,
    };

    try {
      literature = await searchCandidateLiterature({
        drugName: chembl.drugName,
        targetSymbol: target.approvedSymbol,
        diseaseName: input.disease.requestedName,
        alternateDiseaseName: input.disease.resolvedName,
      });
      totalPubmedRefsRetrieved += literature.retrievedReferences.length;
    } catch (err) {
      pubmedErrors += 1;
      warnings.push(
        `PubMed query failed for ${chembl.drugName}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    const directPubmedCount = literature.retrievedReferences.filter(
      (r) => r.queryScope === 'drug_and_disease'
    ).length;
    const targetOnlyPubmedCount = literature.retrievedReferences.filter(
      (r) => r.queryScope === 'target_and_disease'
    ).length;

    const assessment = evaluateCandidateEvidence({
      chembl,
      target,
      disease: input.disease,
      totalDrugDiseaseHits: literature.totalDrugDiseaseHits,
      directPubmedCount,
      targetOnlyPubmedCount,
    });

    evaluatedCandidates.push({
      ...chembl,
      targetDiseaseContext: {
        ensemblId: target.ensemblId,
        approvedSymbol: target.approvedSymbol,
        approvedName: target.approvedName,
        evidenceDatatypes: target.evidenceDatatypes.map((d) => d.label),
        pathways: target.pathways.map((p) => p.pathwayName),
        openTargetsUrl: target.sourceUrl,
      },
      literature,
      assessment,
      geminiInterpretation: null,
    });
  }

  // Order transparently by evidence category priority (repurposing hypotheses & established clinical precedent first)
  const categoryOrder: Record<EvidenceCategory, number> = {
    'Literature-Supported Repurposing Hypothesis': 0,
    'Established Clinical Precedent in Disease': 1,
    'Mechanistic Target-Linked Hypothesis': 2,
    'Exploratory Preclinical Link': 3,
  };

  evaluatedCandidates.sort((a, b) => {
    const catDiff = categoryOrder[a.assessment.category] - categoryOrder[b.assessment.category];
    if (catDiff !== 0) return catDiff;
    return b.literature.totalDrugDiseaseHits - a.literature.totalDrugDiseaseHits;
  });

  const durationMs = Date.now() - started;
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
    note: `Retrieved ${totalPubmedRefsRetrieved} verified PubMed references across ${evaluatedCandidates.length} drug candidates.${
      pubmedErrors > 0 ? ` ${pubmedErrors} candidate lookups encountered PubMed errors.` : ''
    }`,
  };

  return {
    candidates: evaluatedCandidates,
    audit,
    warnings,
  };
}
