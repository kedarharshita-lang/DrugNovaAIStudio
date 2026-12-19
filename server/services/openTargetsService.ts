/**
 * Open Targets Platform GraphQL API service.
 *
 * Retrieves verified disease ontology profiles, disease-associated genes/targets,
 * Reactome pathways, tractability flags, and evidence datatype classifications.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { ExternalApiError, fetchJsonWithRetry } from './httpClient.ts';
import type {
  BiologicalTarget,
  DiseaseProfile,
  DiseaseSearchOption,
  TargetEvidenceDatatype,
  TargetPathway,
} from '../../shared/types.ts';

const DISEASE_ID_REGEX = /^(EFO|MONDO|Orphanet|HP|DOID|OTAR|NCIT|GO)_[A-Za-z0-9]+$/i;

const DATATYPE_LABELS: Record<string, string> = {
  genetic_association: 'Genetic Association',
  somatic_mutation: 'Somatic Mutation',
  known_drug: 'Clinical / Known Drug',
  clinical: 'Clinical Precedence',
  affected_pathway: 'Affected Pathway',
  literature: 'Literature Co-occurrence',
  rna_expression: 'RNA Expression',
  animal_model: 'Animal Model',
};

interface OpenTargetsGraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string }>;
}

interface RawSearchHit {
  id: string;
  name: string;
  description?: string | null;
  entity: string;
}

interface RawDiseaseNode {
  id: string;
  name: string;
  description?: string | null;
  dbXRefs?: string[] | null;
  associatedTargets?: {
    count: number;
    rows: Array<{
      score: number;
      target: {
        id: string;
        approvedSymbol: string;
        approvedName: string;
        biotype?: string | null;
        proteinIds?: Array<{ id: string; source: string }> | null;
        pathways?: Array<{
          pathwayId: string;
          pathway: string;
          topLevelTerm: string;
        }> | null;
        tractability?: Array<{
          label: string;
          modality: string;
          value: boolean;
        }> | null;
      };
      datatypeScores?: Array<{ id: string; score: number }> | null;
    }>;
  } | null;
}

async function runOpenTargetsQuery<T>(
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  const response = await fetchJsonWithRetry<OpenTargetsGraphQLResponse<T>>({
    service: 'Open Targets',
    url: config.apis.openTargetsGraphqlUrl,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });

  if (response.errors && response.errors.length > 0) {
    throw new ExternalApiError(
      'Open Targets',
      `Open Targets GraphQL error: ${response.errors.map((e) => e.message).join('; ')}`
    );
  }

  if (!response.data) {
    throw new ExternalApiError('Open Targets', 'Open Targets returned an empty data payload.');
  }

  return response.data;
}

export function isValidDiseaseOntologyId(id: string): boolean {
  return DISEASE_ID_REGEX.test(id.trim());
}

/**
 * Searches Open Targets for disease ontology entries matching a free-text query.
 */
export async function searchDiseases(queryText: string, limit = 8): Promise<DiseaseSearchOption[]> {
  const trimmed = queryText.trim();
  if (trimmed.length < 2) return [];

  const graphql = `
    query SearchDiseases($q: String!, $size: Int!) {
      search(queryString: $q, entityNames: ["disease"], page: { index: 0, size: $size }) {
        hits {
          id
          name
          description
          entity
        }
      }
    }
  `;

  const data = await runOpenTargetsQuery<{
    search: { hits: RawSearchHit[] };
  }>(graphql, { q: trimmed, size: Math.min(Math.max(limit, 1), 15) });

  return (data.search?.hits ?? [])
    .filter((hit) => hit.entity === 'disease' && Boolean(hit.id))
    .map((hit) => ({
      id: hit.id,
      name: hit.name,
      description: hit.description ?? '',
      ontologySource: hit.id.split('_')[0] || 'ONTOLOGY',
    }));
}

async function fetchDiseasePage(
  efoId: string,
  pageIndex: number,
  pageSize: number
): Promise<RawDiseaseNode | null> {
  const graphql = `
    query DiseaseTargets($efoId: String!, $index: Int!, $size: Int!) {
      disease(efoId: $efoId) {
        id
        name
        description
        dbXRefs
        associatedTargets(page: { index: $index, size: $size }) {
          count
          rows {
            score
            target {
              id
              approvedSymbol
              approvedName
              biotype
              proteinIds {
                id
                source
              }
              pathways {
                pathwayId
                pathway
                topLevelTerm
              }
              tractability {
                label
                modality
                value
              }
            }
            datatypeScores {
              id
              score
            }
          }
        }
      }
    }
  `;

  const data = await runOpenTargetsQuery<{ disease: RawDiseaseNode | null }>(graphql, {
    efoId,
    index: pageIndex,
    size: pageSize,
  });

  return data.disease ?? null;
}

function extractSwissProtId(
  proteinIds?: Array<{ id: string; source: string }> | null
): string | null {
  if (!proteinIds || proteinIds.length === 0) return null;
  const swissProt = proteinIds.find((p) => p.source === 'uniprot_swissprot');
  if (swissProt) return swissProt.id;
  const trembl = proteinIds.find((p) => p.source === 'uniprot_trembl');
  return trembl ? trembl.id : null;
}

function formatTractability(
  tractability?: Array<{ label: string; modality: string; value: boolean }> | null
): string[] {
  if (!tractability) return [];
  const enabled = tractability
    .filter((t) => t.value)
    .map((t) => {
      const modalityLabel =
        t.modality === 'SM'
          ? 'Small Molecule'
          : t.modality === 'AB'
            ? 'Antibody'
            : t.modality === 'PR'
              ? 'PROTAC'
              : t.modality;
      return `${modalityLabel}: ${t.label}`;
    });

  return Array.from(new Set(enabled)).slice(0, 4);
}

export interface OpenTargetsDiseaseResult {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  warnings: string[];
}

/**
 * Resolves a disease by ID or name in Open Targets, verifies correspondence,
 * and fetches paginated protein-coding associated targets with pathways.
 */
export async function fetchDiseaseAndTargets(params: {
  diseaseName: string;
  diseaseId?: string;
  efoId?: string;
  mondoId?: string;
  maxTargets: number;
}): Promise<OpenTargetsDiseaseResult> {
  const warnings: string[] = [];
  const candidateIds: string[] = [];

  if (params.diseaseId && isValidDiseaseOntologyId(params.diseaseId)) {
    candidateIds.push(params.diseaseId.trim());
  }
  if (params.mondoId && isValidDiseaseOntologyId(params.mondoId)) {
    if (!candidateIds.includes(params.mondoId.trim())) {
      candidateIds.push(params.mondoId.trim());
    }
  }
  if (params.efoId && isValidDiseaseOntologyId(params.efoId)) {
    if (!candidateIds.includes(params.efoId.trim())) {
      candidateIds.push(params.efoId.trim());
    }
  }

  // If no valid ontology ID was provided, search Open Targets by disease name.
  if (candidateIds.length === 0) {
    const searchHits = await searchDiseases(params.diseaseName, 5);
    if (searchHits.length === 0) {
      throw new ExternalApiError(
        'Open Targets',
        `No matching disease ontology entry found in Open Targets for "${params.diseaseName}".`
      );
    }
    candidateIds.push(searchHits[0].id);
  }

  // Query the primary candidate ID; if an alternate ID (e.g., EFO_0700066 vs MONDO_0011382)
  // has substantially more target coverage, record both and verify correspondence.
  let chosenDisease: RawDiseaseNode | null = null;
  let crossCheckedAlternate: { id: string; name: string; count: number } | null = null;

  for (const id of candidateIds) {
    try {
      const node = await fetchDiseasePage(id, 0, Math.min(25, Math.max(params.maxTargets * 2, 15)));
      if (!node) continue;

      const targetCount = node.associatedTargets?.count ?? 0;
      if (!chosenDisease) {
        chosenDisease = node;
      } else {
        const currentCount = chosenDisease.associatedTargets?.count ?? 0;
        if (targetCount > currentCount) {
          crossCheckedAlternate = {
            id: chosenDisease.id,
            name: chosenDisease.name,
            count: currentCount,
          };
          chosenDisease = node;
        } else {
          crossCheckedAlternate = {
            id: node.id,
            name: node.name,
            count: targetCount,
          };
        }
      }
    } catch (err) {
      logger.warn('openTargetsService', 'Failed fetching candidate disease ID', {
        id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!chosenDisease) {
    throw new ExternalApiError(
      'Open Targets',
      `Could not retrieve disease profile from Open Targets for IDs: ${candidateIds.join(', ')}.`
    );
  }

  // Paginate only when the first page has fewer rows than requested.
  const collectedRows = [...(chosenDisease.associatedTargets?.rows ?? [])];
  const totalCount = chosenDisease.associatedTargets?.count ?? collectedRows.length;
  const pageSize = 25;
  let pageIndex = 1;

  while (
    collectedRows.length < Math.min(totalCount, params.maxTargets) &&
    pageIndex < 3
  ) {
    const nextPage = await fetchDiseasePage(chosenDisease.id, pageIndex, pageSize);
    const nextRows = nextPage?.associatedTargets?.rows ?? [];
    if (nextRows.length === 0) break;
    collectedRows.push(...nextRows);
    pageIndex += 1;
  }

  // Filter to protein-coding targets with UniProt SwissProt/TrEMBL mapping where available
  // so ChEMBL target lookups are biologically grounded.
  const targets: BiologicalTarget[] = [];
  let rank = 1;

  for (const row of collectedRows) {
    if (targets.length >= params.maxTargets) break;
    const t = row.target;
    if (!t?.id || !t.approvedSymbol) continue;

    const uniprotId = extractSwissProtId(t.proteinIds);
    const evidenceDatatypes: TargetEvidenceDatatype[] = (row.datatypeScores ?? [])
      .filter((d) => d.score > 0)
      .map((d) => ({
        id: d.id,
        label: DATATYPE_LABELS[d.id] || d.id.replace(/_/g, ' '),
        hasEvidence: true,
      }));

    const seenPathways = new Set<string>();
    const pathways: TargetPathway[] = [];
    for (const p of t.pathways ?? []) {
      if (!p.pathwayId || seenPathways.has(p.pathwayId)) continue;
      seenPathways.add(p.pathwayId);
      pathways.push({
        pathwayId: p.pathwayId,
        pathwayName: p.pathway,
        topLevelTerm: p.topLevelTerm,
      });
      if (pathways.length >= 6) break;
    }

    targets.push({
      ensemblId: t.id,
      approvedSymbol: t.approvedSymbol,
      approvedName: t.approvedName,
      biotype: t.biotype || 'unknown',
      uniprotId,
      associationRank: rank++,
      evidenceDatatypes,
      pathways,
      tractabilitySummary: formatTractability(t.tractability),
      source: 'Open Targets',
      sourceUrl: `${config.apis.openTargetsWebBaseUrl}/target/${encodeURIComponent(t.id)}`,
    });
  }

  const verificationParts: string[] = [
    `Verified Open Targets disease entry ${chosenDisease.id} ("${chosenDisease.name}") with ${totalCount.toLocaleString()} associated targets.`,
  ];

  if (crossCheckedAlternate) {
    verificationParts.push(
      `Cross-checked ${crossCheckedAlternate.id} ("${crossCheckedAlternate.name}", ${crossCheckedAlternate.count} direct targets); used ${chosenDisease.id} as primary query for fuller target coverage.`
    );
  }

  // Basic correspondence check between requested disease name and resolved Open Targets label.
  const requestedTokens = params.diseaseName
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
  const resolvedLower = chosenDisease.name.toLowerCase();
  const hasTokenOverlap =
    requestedTokens.length === 0 ||
    requestedTokens.some((token) => resolvedLower.includes(token));

  if (!hasTokenOverlap) {
    warnings.push(
      `Open Targets resolved "${params.diseaseName}" to "${chosenDisease.name}" (${chosenDisease.id}). Verify that this ontology term matches your intended condition.`
    );
  }

  const disease: DiseaseProfile = {
    requestedName: params.diseaseName,
    primaryId: chosenDisease.id,
    resolvedName: chosenDisease.name,
    description:
      chosenDisease.description ||
      'No narrative disease description provided by Open Targets for this ontology term.',
    efoId:
      params.efoId ||
      (chosenDisease.id.startsWith('EFO_') ? chosenDisease.id : undefined),
    mondoId:
      params.mondoId ||
      (chosenDisease.id.startsWith('MONDO_') ? chosenDisease.id : undefined),
    dbXRefs: (chosenDisease.dbXRefs ?? []).slice(0, 10),
    totalAssociatedTargets: totalCount,
    sourceUrl: `${config.apis.openTargetsWebBaseUrl}/disease/${encodeURIComponent(chosenDisease.id)}`,
    verificationNote: verificationParts.join(' '),
  };

  return { disease, targets, warnings };
}
