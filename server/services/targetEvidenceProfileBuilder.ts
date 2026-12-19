/**
 * Target Evidence Profile Builder (P1.1).
 *
 * Constructs six independent, transparent target-level evidence dimensions from
 * retrieved Open Targets GraphQL fields (datatypeScores, datasourceScores,
 * Reactome pathways, subcellular localization, and tractability buckets).
 *
 * Scientific integrity rule:
 * Dimensions are strictly independent with discrete categorical states and
 * concise grounded details. They are NEVER collapsed into a single arbitrary
 * composite score.
 */

import type {
  TargetEvidenceDatatype,
  TargetEvidenceDimension,
  TargetEvidenceProfile,
  TargetPathway,
  TargetTractability,
} from '../../shared/types.ts';

export const DATASOURCE_LABELS: Record<string, string> = {
  clinical_precedence: 'Clinical Precedence',
  chembl: 'ChEMBL Clinical',
  genomics_england: 'Genomics England PanelApp',
  orphanet: 'Orphanet',
  gene_burden: 'Gene Burden',
  eva: 'ClinVar (EVA)',
  eva_somatic: 'ClinVar Somatic',
  gwas_credible_sets: 'GWAS Credible Sets',
  ot_genetics_portal: 'Open Targets Genetics',
  uniprot_literature: 'UniProt Literature',
  uniprot_variants: 'UniProt Variants',
  clingen: 'ClinGen',
  gene2phenotype: 'Gene2Phenotype',
  intogen: 'IntOGen',
  cancer_gene_census: 'Cancer Gene Census',
  cancer_biomarkers: 'Cancer Biomarkers',
  europepmc: 'Europe PMC',
  expression_atlas: 'Expression Atlas',
  impc: 'IMPC Mouse Phenotypes',
  reactome: 'Reactome',
  slapenrich: 'SLAPenrich',
  sysbio: 'Systems Biology',
  crispr: 'Project Score CRISPR',
  crispr_screen: 'CRISPR Screens',
};

const GENETIC_DATATYPE_IDS = new Set([
  'genetic_association',
  'genetic_literature',
  'somatic_mutation',
]);

const GENETIC_DATASOURCE_IDS = new Set([
  'genomics_england',
  'orphanet',
  'gene_burden',
  'eva',
  'eva_somatic',
  'gwas_credible_sets',
  'ot_genetics_portal',
  'uniprot_variants',
  'clingen',
  'gene2phenotype',
  'intogen',
  'cancer_gene_census',
]);

const MOLECULAR_EXPERIMENTAL_DATATYPE_IDS = new Set([
  'animal_model',
  'rna_expression',
  'affected_pathway',
]);

const CLINICAL_DATATYPE_IDS = new Set(['clinical', 'known_drug']);

const CLINICAL_TRACTABILITY_LABELS = new Set([
  'Approved Drug',
  'Advanced Clinical',
  'Phase 1 Clinical',
]);

const PRECLINICAL_TRACTABILITY_LABELS = new Set([
  'Structure with Ligand',
  'High-Quality Ligand',
  'High-Quality Pocket',
  'Med-Quality Pocket',
  'Druggable Family',
  'Plasma Membrane',
  'Secreted',
  'Predicted Signal Peptide',
  'Predicted Transmembrane',
  'GO CC high conf',
  'UniProt loc high conf',
]);

export function formatDatasourceLabel(id: string): string {
  return (
    DATASOURCE_LABELS[id] ||
    id
      .split('_')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' ')
  );
}

function formatModalityName(modality: string): string {
  switch (modality) {
    case 'SM':
      return 'Small Molecule';
    case 'AB':
      return 'Antibody';
    case 'PR':
      return 'PROTAC';
    case 'OC':
      return 'Other Clinical';
    default:
      return modality;
  }
}

export interface TargetEvidenceProfileInput {
  evidenceDatatypes: TargetEvidenceDatatype[];
  datasourceIds: string[];
  pathways: TargetPathway[];
  tractabilityBuckets: TargetTractability[];
  subcellularLocations: string[];
}

function buildGeneticEvidenceDimension(
  datatypes: TargetEvidenceDatatype[],
  datasourceIds: string[]
): TargetEvidenceDimension {
  const geneticTypes = datatypes.filter((d) => GENETIC_DATATYPE_IDS.has(d.id));
  const geneticSources = datasourceIds
    .filter((id) => GENETIC_DATASOURCE_IDS.has(id))
    .map(formatDatasourceLabel);

  if (geneticTypes.length === 0 && geneticSources.length === 0) {
    return {
      state: 'none',
      label: 'Not reported',
      detail:
        'No germline genetic association, variant burden, or somatic mutation evidence reported in Open Targets for this disease.',
    };
  }

  const typeLabels = geneticTypes.map((d) => d.label);
  const sourceClause =
    geneticSources.length > 0
      ? ` via ${geneticSources.slice(0, 4).join(', ')}${
          geneticSources.length > 4 ? ` (+${geneticSources.length - 4} more)` : ''
        }`
      : '';

  if (geneticTypes.length >= 2 || geneticSources.length >= 2) {
    return {
      state: 'strong',
      label: 'Multi-source genetic',
      detail: `Supported by ${typeLabels.join(' & ')}${sourceClause}.`,
    };
  }

  return {
    state: 'moderate',
    label: 'Genetic support',
    detail: `Supported by ${typeLabels.join(', ') || 'genetic evidence'}${sourceClause}.`,
  };
}

function buildMolecularEvidenceDimension(
  datatypes: TargetEvidenceDatatype[],
  datasourceIds: string[],
  subcellularLocations: string[]
): TargetEvidenceDimension {
  const experimentalTypes = datatypes.filter((d) =>
    MOLECULAR_EXPERIMENTAL_DATATYPE_IDS.has(d.id)
  );
  const hasLiterature = datatypes.some((d) => d.id === 'literature');
  const locClause =
    subcellularLocations.length > 0
      ? ` Subcellular context: ${subcellularLocations.slice(0, 2).join(', ')}.`
      : '';

  if (experimentalTypes.length >= 2) {
    return {
      state: 'strong',
      label: 'Multi-modal functional',
      detail: `Supported by ${experimentalTypes.map((d) => d.label).join(', ')} in Open Targets.${locClause}`,
    };
  }

  if (experimentalTypes.length === 1) {
    const type = experimentalTypes[0];
    const matchingSources: string[] = [];
    if (type.id === 'animal_model' && datasourceIds.includes('impc')) {
      matchingSources.push('IMPC Mouse Phenotypes');
    }
    if (type.id === 'rna_expression' && datasourceIds.includes('expression_atlas')) {
      matchingSources.push('Expression Atlas');
    }
    if (type.id === 'affected_pathway' && datasourceIds.includes('reactome')) {
      matchingSources.push('Reactome');
    }
    const via = matchingSources.length > 0 ? ` (${matchingSources.join(', ')})` : '';
    return {
      state: 'moderate',
      label: 'Experimental / model',
      detail: `${type.label}${via} reported for this target–disease pair.${
        hasLiterature ? ' Also indexed in Europe PMC literature.' : ''
      }${locClause}`,
    };
  }

  if (hasLiterature) {
    return {
      state: 'limited',
      label: 'Literature co-mention only',
      detail: `No RNA expression, animal model, or perturbed pathway datatype reported; only Europe PMC literature co-occurrence is indexed.${locClause}`,
    };
  }

  return {
    state: 'none',
    label: 'Not reported',
    detail: `No RNA expression, animal model, functional perturbation, or literature co-occurrence evidence reported in Open Targets.${locClause}`,
  };
}

function buildPathwayRelevanceDimension(
  datatypes: TargetEvidenceDatatype[],
  pathways: TargetPathway[]
): TargetEvidenceDimension {
  const hasAffectedPathway = datatypes.some((d) => d.id === 'affected_pathway');
  const topLevelSystems = Array.from(
    new Set(pathways.map((p) => p.topLevelTerm).filter(Boolean))
  );

  if (pathways.length === 0 && !hasAffectedPathway) {
    return {
      state: 'none',
      label: 'No pathways listed',
      detail: 'No Reactome pathways are annotated for this target in Open Targets.',
    };
  }

  if (hasAffectedPathway) {
    return {
      state: 'strong',
      label: 'Disease-linked pathway',
      detail:
        pathways.length > 0
          ? `Affected-pathway disease evidence alongside ${pathways.length} Reactome pathway${
              pathways.length === 1 ? '' : 's'
            } (${topLevelSystems.slice(0, 2).join(', ') || pathways[0].pathwayName}).`
          : 'Open Targets reports disease-linked affected pathway evidence for this target.',
    };
  }

  if (pathways.length >= 2) {
    return {
      state: 'moderate',
      label: 'Reactome annotated',
      detail: `${pathways.length} Reactome pathways across ${
        topLevelSystems.slice(0, 3).join(', ') || 'annotated systems'
      } (target-level biology context; no disease-specific affected-pathway score).`,
    };
  }

  return {
    state: 'limited',
    label: 'Single pathway',
    detail: `1 Reactome pathway annotated: ${pathways[0].pathwayName} (${pathways[0].topLevelTerm}).`,
  };
}

function buildClinicalPrecedentDimension(
  datatypes: TargetEvidenceDatatype[],
  datasourceIds: string[],
  tractabilityBuckets: TargetTractability[]
): TargetEvidenceDimension {
  const clinicalTypes = datatypes.filter((d) => CLINICAL_DATATYPE_IDS.has(d.id));
  const hasClinicalSource =
    datasourceIds.includes('clinical_precedence') ||
    datasourceIds.includes('chembl');

  if (clinicalTypes.length > 0 || hasClinicalSource) {
    const labels = clinicalTypes.map((d) => d.label);
    return {
      state: 'strong',
      label: 'Disease clinical precedent',
      detail: `Open Targets records ${
        labels.join(' & ') || 'clinical precedence'
      } directly in this disease (prior clinical trials or approved therapy targeting this gene).`,
    };
  }

  const otherIndicationClinical = tractabilityBuckets.filter((b) =>
    CLINICAL_TRACTABILITY_LABELS.has(b.label)
  );
  if (otherIndicationClinical.length > 0) {
    const highest = otherIndicationClinical[0];
    return {
      state: 'limited',
      label: 'Other-indication precedent',
      detail: `No clinical precedent in this disease; target has ${formatModalityName(
        highest.modality
      )} (${highest.label}) precedent in other indications (repurposing-relevant, unproven here).`,
    };
  }

  return {
    state: 'none',
    label: 'No clinical precedent',
    detail:
      'No clinical trials or approved drugs are linked to this target in the selected disease or target tractability buckets.',
  };
}

function buildTractabilityDimension(
  tractabilityBuckets: TargetTractability[]
): TargetEvidenceDimension {
  if (tractabilityBuckets.length === 0) {
    return {
      state: 'none',
      label: 'Not annotated',
      detail:
        'No positive Open Targets small-molecule, antibody, or PROTAC tractability flags recorded.',
    };
  }

  const clinicalBuckets = tractabilityBuckets.filter((b) =>
    CLINICAL_TRACTABILITY_LABELS.has(b.label)
  );
  const preclinicalBuckets = tractabilityBuckets.filter((b) =>
    PRECLINICAL_TRACTABILITY_LABELS.has(b.label)
  );
  const modalities = Array.from(
    new Set(tractabilityBuckets.map((b) => formatModalityName(b.modality)))
  );

  const formatBucketSample = (buckets: TargetTractability[]) =>
    buckets
      .slice(0, 3)
      .map((b) => `${formatModalityName(b.modality)}: ${b.label}`)
      .join('; ');

  if (clinicalBuckets.length > 0) {
    return {
      state: 'strong',
      label: 'Clinical / approved modality',
      detail: `${formatBucketSample(clinicalBuckets)}${
        preclinicalBuckets.length > 0
          ? ` (+${preclinicalBuckets.length} structural/pocket flag${
              preclinicalBuckets.length === 1 ? '' : 's'
            })`
          : ''
      }.`,
    };
  }

  if (preclinicalBuckets.length > 0) {
    return {
      state: 'moderate',
      label: 'Preclinical / structural',
      detail: `${formatBucketSample(preclinicalBuckets)} (no clinical drug bucket yet).`,
    };
  }

  return {
    state: 'limited',
    label: 'Emerging modality only',
    detail: `Annotated only under ${modalities.join(', ')} (${tractabilityBuckets
      .slice(0, 2)
      .map((b) => b.label)
      .join(', ')}); no small-molecule pocket or clinical modality flags.`,
  };
}

function buildEvidenceDiversityDimension(
  datatypes: TargetEvidenceDatatype[],
  datasourceIds: string[]
): TargetEvidenceDimension {
  const typeCount = datatypes.length;
  const sourceCount = datasourceIds.length;
  const typeList = datatypes.map((d) => d.label).join(', ');

  if (typeCount === 0) {
    return {
      state: 'none',
      label: 'No datatype breakdown',
      detail: 'Open Targets returned no granular evidence datatype scores for this target.',
    };
  }

  if (typeCount >= 4) {
    return {
      state: 'strong',
      label: 'Multi-modal',
      detail: `${typeCount} independent Open Targets datatypes across ${sourceCount || typeCount} datasource${
        (sourceCount || typeCount) === 1 ? '' : 's'
      }: ${typeList}.`,
    };
  }

  if (typeCount >= 2) {
    return {
      state: 'moderate',
      label: 'Cross-modal',
      detail: `${typeCount} Open Targets datatypes across ${sourceCount || typeCount} datasource${
        (sourceCount || typeCount) === 1 ? '' : 's'
      }: ${typeList}.`,
    };
  }

  const formattedSources = datasourceIds.map(formatDatasourceLabel).join(', ');
  const includeSourceSuffix =
    formattedSources.length > 0 &&
    formattedSources.toLowerCase() !== typeList.toLowerCase();

  return {
    state: 'limited',
    label: 'Single-modality',
    detail: `Relies exclusively on 1 Open Targets evidence modality (${typeList}${
      includeSourceSuffix ? ` via ${formattedSources}` : ''
    }).`,
  };
}

/**
 * Builds the 6-dimension TargetEvidenceProfile from retrieved Open Targets fields.
 */
export function buildTargetEvidenceProfile(
  input: TargetEvidenceProfileInput
): TargetEvidenceProfile {
  return {
    geneticEvidence: buildGeneticEvidenceDimension(
      input.evidenceDatatypes,
      input.datasourceIds
    ),
    molecularEvidence: buildMolecularEvidenceDimension(
      input.evidenceDatatypes,
      input.datasourceIds,
      input.subcellularLocations
    ),
    pathwayRelevance: buildPathwayRelevanceDimension(
      input.evidenceDatatypes,
      input.pathways
    ),
    clinicalPrecedent: buildClinicalPrecedentDimension(
      input.evidenceDatatypes,
      input.datasourceIds,
      input.tractabilityBuckets
    ),
    tractability: buildTractabilityDimension(input.tractabilityBuckets),
    evidenceDiversity: buildEvidenceDiversityDimension(
      input.evidenceDatatypes,
      input.datasourceIds
    ),
  };
}
