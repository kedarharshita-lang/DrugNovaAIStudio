/**
 * Standardized drug-target interaction terminology formatter.
 *
 * Strictly maps DrugTargetEdge.sourceType to accurate scientific labels so
 * curated mechanisms of action, clinical precedence, or literature mentions
 * are never mislabeled as assay-verified direct molecular binding.
 */

import type { DrugTargetEdge } from './types.ts';

export function formatInteractionLabel(
  edge: Pick<DrugTargetEdge, 'sourceType'>
): string {
  switch (edge.sourceType) {
    case 'direct_binding_assay':
      return 'Direct binding (assay-verified)';
    case 'curated_mechanism_of_action':
      return 'Curated MoA (ChEMBL mechanism)';
    case 'clinical_precedence':
      return 'Clinical precedence (non-assay)';
    case 'literature_co_occurrence':
      return 'Literature co-occurrence only';
    case 'inferred_fallback':
      return 'Unverified / fallback record';
  }
}
