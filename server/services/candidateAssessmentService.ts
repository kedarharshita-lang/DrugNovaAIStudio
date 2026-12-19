/**
 * Deterministic Candidate Prioritization & 5-Row Evidence Availability Service (P1.2).
 *
 * Evaluated strictly BEFORE Gemini synthesis runs so every candidate's tier and
 * availability checklist are 100% deterministic, auditable, and grounded in
 * retrieved Open Targets, ChEMBL, and PubMed records.
 */

import type { ChemblCandidateRecord } from './chemblService.ts';
import type {
  BiologicalTarget,
  CandidateAssessment,
  CandidatePriorityTier,
  ClassifiedPubMedRecord,
  DiseaseProfile,
  EvidenceAvailabilityStatus,
  EvidenceChecklistItem,
} from '../../shared/types.ts';

export const TIER_LABELS: Record<CandidatePriorityTier, string> = {
  existing_treatment: 'Existing Treatment',
  previously_investigated: 'Previously Investigated',
  mechanistic_repurposing_hypothesis: 'Mechanistic Repurposing Hypothesis',
  exploratory_preclinical: 'Exploratory Preclinical',
};

export interface CandidateAssessmentInput {
  chembl: ChemblCandidateRecord;
  linkedTargets: BiologicalTarget[];
  disease: DiseaseProfile;
  isApprovedForTargetDisease: boolean;
  hasClinicalTrialForTargetDisease: boolean;
  totalDrugDiseaseHits: number;
  directDiseaseRelevantCount: number;
  offDiseaseCount: number;
  classifiedRecords: ClassifiedPubMedRecord[];
}

/**
 * Deterministically assigns a candidate into one of four priority tiers and
 * generates its 5-row Evidence Availability checklist before Gemini runs.
 */
export function buildDeterministicCandidateAssessment(
  input: CandidateAssessmentInput
): CandidateAssessment {
  const {
    chembl,
    linkedTargets,
    disease,
    isApprovedForTargetDisease,
    hasClinicalTrialForTargetDisease,
    totalDrugDiseaseHits,
    directDiseaseRelevantCount,
    offDiseaseCount,
    classifiedRecords,
  } = input;

  const uniqueTargetSymbols = Array.from(
    new Set(chembl.edges.map((e) => e.targetSymbol))
  );
  const targetList = uniqueTargetSymbols.join(', ') || 'linked target';

  const drugScopedRecords = classifiedRecords.filter(
    (r) => r.queryScope === 'drug_and_disease'
  );
  const targetOnlyRecords = classifiedRecords.filter(
    (r) => r.queryScope === 'target_and_disease'
  );
  const directClinicalTrialLiteratureCount = drugScopedRecords.filter(
    (r) =>
      r.diseaseMatch === 'direct' &&
      r.evidenceClass === 'clinical_trial_or_interventional'
  ).length;
  const safetyLiteratureCount = drugScopedRecords.filter(
    (r) => r.evidenceClass === 'safety_or_adverse_event'
  ).length;
  const relatedConditionRecordsCount = drugScopedRecords.filter(
    (r) => r.diseaseMatch === 'related_condition'
  ).length;

  const isOpioidOrSymptomatic =
    uniqueTargetSymbols.some((sym) => sym.startsWith('OPR')) ||
    chembl.atcClassifications.some((code) => code.startsWith('N02A'));

  // -------------------------------------------------------------------------
  // 1. Deterministic 4-Tier Classification
  // -------------------------------------------------------------------------
  let tier: CandidatePriorityTier;
  let tierRationale: string;

  if (isApprovedForTargetDisease && !chembl.withdrawnFlag) {
    tier = 'existing_treatment';
    tierRationale = `Approved (Phase 4) in ChEMBL with an explicit clinical indication matching ${disease.resolvedName} and no market withdrawal flag. Included as an existing treatment benchmark.`;
  } else if (
    hasClinicalTrialForTargetDisease ||
    (isApprovedForTargetDisease && chembl.withdrawnFlag) ||
    (chembl.withdrawnFlag && directDiseaseRelevantCount > 0) ||
    directClinicalTrialLiteratureCount > 0
  ) {
    tier = 'previously_investigated';
    if (chembl.withdrawnFlag) {
      tierRationale = `Linked clinically to ${disease.resolvedName}, but flagged as withdrawn in ChEMBL${
        chembl.withdrawnReason ? ` (${chembl.withdrawnReason})` : ''
      }; lacks current active approved status.`;
    } else if (hasClinicalTrialForTargetDisease) {
      tierRationale = `ChEMBL records prior clinical investigation (non-approved phase) for ${disease.resolvedName} without current Phase 4 approved status.`;
    } else {
      tierRationale = `Classified PubMed literature includes ${directClinicalTrialLiteratureCount} direct interventional/clinical trial publication(s) in ${disease.requestedName} without current Phase 4 approval in ChEMBL.`;
    }
  } else if (
    (chembl.isApprovedDrug || (chembl.maxPhase ?? 0) >= 2) &&
    chembl.edges.length > 0
  ) {
    tier = 'mechanistic_repurposing_hypothesis';
    tierRationale = chembl.isApprovedDrug
      ? `Approved (Phase 4) in other indication(s) with ${chembl.edges.length} verified ChEMBL edge${
          chembl.edges.length === 1 ? '' : 's'
        } linking to Open Targets disease-associated target${
          chembl.targetCount === 1 ? '' : 's'
        } (${targetList}); clinical efficacy in ${disease.requestedName} is not established.`
      : `Clinical-stage compound (Phase ${chembl.maxPhase}) in other indication(s) with ${chembl.edges.length} verified ChEMBL edge${
          chembl.edges.length === 1 ? '' : 's'
        } to ${targetList}; not approved for ${disease.requestedName}.`;
  } else {
    tier = 'exploratory_preclinical';
    tierRationale = `Preclinical or early-stage compound (max Phase ${
      chembl.maxPhase ?? 'unrecorded'
    }) without established clinical precedent in ${disease.requestedName} or regulatory approval elsewhere.`;
  }

  // -------------------------------------------------------------------------
  // 2. 5-Row Evidence Availability Checklist
  // -------------------------------------------------------------------------
  // Row 1: Drug–target mechanism
  const hasCuratedOrAssayDirectEdge = chembl.edges.some(
    (e) =>
      (e.sourceType === 'direct_binding_assay' ||
        e.sourceType === 'curated_mechanism_of_action') &&
      e.directInteraction !== false
  );
  const drugTargetStatus: EvidenceAvailabilityStatus =
    chembl.edges.length === 0
      ? 'None found'
      : hasCuratedOrAssayDirectEdge
        ? 'Retrieved'
        : 'Limited';
  const drugTargetDetail =
    chembl.edges.length === 0
      ? 'No curated ChEMBL mechanism edge retrieved.'
      : hasCuratedOrAssayDirectEdge
        ? `${chembl.edges.length} ChEMBL curated MoA edge${
            chembl.edges.length === 1 ? '' : 's'
          } across ${chembl.targetCount} target${
            chembl.targetCount === 1 ? '' : 's'
          } (${targetList}).`
        : `${chembl.edges.length} ChEMBL edge(s) on ${targetList}, marked indirect or non-curated.`;

  // Row 2: Target–disease association
  const hasStrongOrCrossModalTarget = linkedTargets.some((t) => {
    const p = t.evidenceProfile;
    return (
      p.geneticEvidence.state === 'strong' ||
      p.geneticEvidence.state === 'moderate' ||
      p.molecularEvidence.state === 'strong' ||
      p.molecularEvidence.state === 'moderate' ||
      p.evidenceDiversity.state === 'strong' ||
      p.evidenceDiversity.state === 'moderate'
    );
  });
  const targetDiseaseStatus: EvidenceAvailabilityStatus =
    linkedTargets.length === 0
      ? 'None found'
      : hasStrongOrCrossModalTarget
        ? 'Retrieved'
        : 'Limited';
  const targetDiseaseDetail =
    linkedTargets.length === 0
      ? 'No Open Targets target–disease profile matched.'
      : hasStrongOrCrossModalTarget
        ? `${linkedTargets.length} linked Open Targets gene${
            linkedTargets.length === 1 ? '' : 's'
          } (${linkedTargets
            .map((t) => `${t.approvedSymbol}: ${t.evidenceProfile.evidenceDiversity.label}`)
            .join('; ')}).`
        : `Linked target${
            linkedTargets.length === 1 ? '' : 's'
          } (${targetList}) rely on single-modality Open Targets evidence only.`;

  // Row 3: Disease-specific literature
  let literatureStatus: EvidenceAvailabilityStatus;
  let literatureDetail: string;
  if (directDiseaseRelevantCount > 0) {
    literatureStatus = 'Retrieved';
    literatureDetail = `${directDiseaseRelevantCount} direct disease-relevant PMID${
      directDiseaseRelevantCount === 1 ? '' : 's'
    } classified from ${totalDrugDiseaseHits.toLocaleString()} raw PubMed hit${
      totalDrugDiseaseHits === 1 ? '' : 's'
    }${offDiseaseCount > 0 ? ` (${offDiseaseCount} off-disease flagged)` : ''}.`;
  } else if (relatedConditionRecordsCount > 0 || targetOnlyRecords.length > 0) {
    literatureStatus = 'Limited';
    literatureDetail =
      relatedConditionRecordsCount > 0
        ? `${totalDrugDiseaseHits.toLocaleString()} raw hit(s); classified records matched related conditions rather than ${disease.requestedName} directly.`
        : `0 direct drug–disease hits; ${targetOnlyRecords.length} target-only biology PMID(s) retrieved for context.`;
  } else {
    literatureStatus = 'None found';
    literatureDetail =
      totalDrugDiseaseHits > 0 && offDiseaseCount > 0
        ? `${totalDrugDiseaseHits.toLocaleString()} raw PubMed hit(s), but all retrieved records were classified off-disease/unrelated.`
        : `No direct PubMed drug–disease records found for ${chembl.drugName} in ${disease.requestedName}.`;
  }

  // Row 4: Clinical precedent
  let clinicalStatus: EvidenceAvailabilityStatus;
  let clinicalDetail: string;
  if (tier === 'existing_treatment') {
    clinicalStatus = 'Retrieved';
    clinicalDetail = `Approved (Phase 4) clinical indication recorded in ChEMBL for ${disease.resolvedName}.`;
  } else if (tier === 'previously_investigated') {
    clinicalStatus = 'Limited';
    clinicalDetail = chembl.withdrawnFlag
      ? `Prior clinical/approved precedent in ${disease.resolvedName}, but flagged withdrawn in ChEMBL.`
      : `Prior clinical investigation linked to ${disease.resolvedName} without current Phase 4 approval.`;
  } else if (tier === 'mechanistic_repurposing_hypothesis') {
    clinicalStatus = 'Not established';
    clinicalDetail = chembl.isApprovedDrug
      ? `Approved (Phase 4) in other indication(s), but clinical efficacy is not established in ${disease.requestedName}.`
      : `Phase ${chembl.maxPhase} in other indication(s); not established in ${disease.requestedName}.`;
  } else {
    clinicalStatus = 'Not established';
    clinicalDetail = `Preclinical / Phase ${
      chembl.maxPhase ?? 'unrecorded'
    }; no clinical precedent established.`;
  }

  // Row 5: Safety concerns (surface "Requires review" when Black Box / Withdrawn / adverse-event flags exist)
  const safetyTriggers: string[] = [];
  if (chembl.withdrawnFlag) {
    safetyTriggers.push(
      `Withdrawn flag${chembl.withdrawnReason ? ` (${chembl.withdrawnReason})` : ''}`
    );
  }
  if (chembl.blackBoxWarning) {
    safetyTriggers.push('Black Box Warning');
  }
  if (safetyLiteratureCount > 0) {
    safetyTriggers.push(
      `${safetyLiteratureCount} safety/adverse-event PubMed record${
        safetyLiteratureCount === 1 ? '' : 's'
      }`
    );
  }
  if (isOpioidOrSymptomatic) {
    safetyTriggers.push('Opioid/symptomatic class risk');
  }

  let safetyStatus: EvidenceAvailabilityStatus;
  let safetyDetail: string;
  if (safetyTriggers.length > 0) {
    safetyStatus = 'Requires review';
    safetyDetail = `${safetyTriggers.join(' · ')}.`;
  } else if (!chembl.isApprovedDrug) {
    safetyStatus = 'Limited';
    safetyDetail = `No boxed/withdrawn flags, but unapproved status (Phase ${
      chembl.maxPhase ?? 'preclinical'
    }) leaves human safety profile incomplete.`;
  } else {
    safetyStatus = 'None found';
    safetyDetail =
      'No Black Box Warning, withdrawal flag, or adverse-event PubMed flag retrieved in ChEMBL/PubMed; standard clinical safety review still required.';
  }

  const evidenceChecklist: EvidenceChecklistItem[] = [
    {
      key: 'drug_target_mechanism',
      label: 'Drug–target mechanism',
      status: drugTargetStatus,
      detail: drugTargetDetail,
    },
    {
      key: 'target_disease_association',
      label: 'Target–disease association',
      status: targetDiseaseStatus,
      detail: targetDiseaseDetail,
    },
    {
      key: 'disease_specific_literature',
      label: 'Disease-specific literature',
      status: literatureStatus,
      detail: literatureDetail,
    },
    {
      key: 'clinical_precedent',
      label: 'Clinical precedent',
      status: clinicalStatus,
      detail: clinicalDetail,
    },
    {
      key: 'safety_concerns',
      label: 'Safety concerns',
      status: safetyStatus,
      detail: safetyDetail,
    },
  ];

  return {
    tier,
    tierLabel: TIER_LABELS[tier],
    tierRationale,
    evaluatedBeforeGemini: true,
    evidenceChecklist,
  };
}
