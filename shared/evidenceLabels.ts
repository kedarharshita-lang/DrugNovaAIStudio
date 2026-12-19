/**
 * Human-readable scientific labels for ontology cross-references and
 * PubMed evidence classification enums.
 */

import type {
  ClassifiedPubMedRecord,
  OntologyCrossRefRelation,
  PubMedDiseaseMatch,
  PubMedEvidenceClass,
} from './types.ts';

export function formatOntologyRelationLabel(
  relation: OntologyCrossRefRelation
): string {
  switch (relation) {
    case 'cross_referenced_efo':
      return 'Cross-referenced EFO / trait ID';
    case 'cross_referenced_mondo':
      return 'Cross-referenced MONDO ID';
    case 'broader_or_related_term':
      return 'Cross-referenced / related term';
    case 'alternate_search_match':
      return 'Alternate Open Targets match';
  }
}

export function formatDiseaseMatchLabel(match: PubMedDiseaseMatch): string {
  switch (match) {
    case 'direct':
      return 'Direct disease match';
    case 'related_condition':
      return 'Related condition';
    case 'off_target':
      return 'Off-target / off-disease';
    case 'unclear':
      return 'Disease match unclear';
  }
}

export function formatEvidenceClassLabel(
  evidenceClass: PubMedEvidenceClass
): string {
  switch (evidenceClass) {
    case 'clinical_trial_or_interventional':
      return 'Clinical trial / interventional';
    case 'observational_disease_cohort':
      return 'Observational disease cohort';
    case 'safety_or_adverse_event':
      return 'Safety / adverse event';
    case 'preclinical_or_mechanistic':
      return 'Preclinical / mechanistic';
    case 'review_or_editorial':
      return 'Review / editorial';
    case 'off_disease_or_unrelated':
      return 'Off-disease / unrelated';
  }
}

export function isClassifiedOffDisease(record: ClassifiedPubMedRecord): boolean {
  return (
    record.diseaseMatch === 'off_target' ||
    record.evidenceClass === 'off_disease_or_unrelated'
  );
}
