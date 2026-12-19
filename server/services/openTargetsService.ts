/**
 * Open Targets Platform GraphQL API service.
 *
 * Performs ontology-based disease resolution (preferring MONDO when broader
 * disease-level scope is available while cross-referencing EFO/trait IDs),
 * verifies correspondence, and retrieves disease-associated genes/targets,
 * Reactome pathways, tractability flags, and evidence datatype classifications.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  ExternalApiError,
  fetchJsonWithRetry,
  isAbortError,
  throwIfAborted,
} from './httpClient.ts';
import {
  buildTargetEvidenceProfile,
  formatDatasourceLabel,
} from './targetEvidenceProfileBuilder.ts';
import type {
  BiologicalTarget,
  DiseaseProfile,
  DiseaseSearchOption,
  OntologyCrossRef,
  OntologyCrossRefRelation,
  OntologyResolution,
  TargetEvidenceDatatype,
  TargetPathway,
  TargetTractability,
} from '../../shared/types.ts';

const DISEASE_ID_REGEX = /^(EFO|MONDO|Orphanet|HP|DOID|OTAR|NCIT|GO)_[A-Za-z0-9]+$/i;

const DATATYPE_LABELS: Record<string, string> = {
  genetic_association: 'Genetic Association',
  genetic_literature: 'Genetic Literature',
  somatic_mutation: 'Somatic Mutation',
  known_drug: 'Clinical / Known Drug',
  clinical: 'Clinical Precedence',
  affected_pathway: 'Affected Pathway',
  literature: 'Literature Co-occurrence',
  rna_expression: 'RNA Expression',
  animal_model: 'Animal Model',
};

const STOP_WORDS = new Set([
  'disease',
  'disorder',
  'syndrome',
  'condition',
  'related',
  'diseases',
  'and',
  'the',
  'with',
  'type',
]);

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

interface RawDiseaseSummary {
  id: string;
  name: string;
  description?: string | null;
  dbXRefs?: string[] | null;
  associatedTargets?: {
    count: number;
  } | null;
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
        subcellularLocations?: Array<{
          location: string;
          source?: string | null;
        }> | null;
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
      datasourceScores?: Array<{ id: string; score: number }> | null;
    }>;
  } | null;
}

async function runOpenTargetsQuery<T>(
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetchJsonWithRetry<OpenTargetsGraphQLResponse<T>>({
    service: 'Open Targets',
    url: config.apis.openTargetsGraphqlUrl,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal,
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
export async function searchDiseases(
  queryText: string,
  limit = 8,
  signal?: AbortSignal
): Promise<DiseaseSearchOption[]> {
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
  }>(graphql, { q: trimmed, size: Math.min(Math.max(limit, 1), 15) }, signal);

  return (data.search?.hits ?? [])
    .filter((hit) => hit.entity === 'disease' && Boolean(hit.id))
    .map((hit) => ({
      id: hit.id,
      name: hit.name,
      description: hit.description ?? '',
      ontologySource: hit.id.split('_')[0] || 'ONTOLOGY',
    }));
}

async function fetchDiseaseSummary(
  efoId: string,
  signal?: AbortSignal
): Promise<RawDiseaseSummary | null> {
  const graphql = `
    query DiseaseSummary($efoId: String!) {
      disease(efoId: $efoId) {
        id
        name
        description
        dbXRefs
        associatedTargets(page: { index: 0, size: 1 }) {
          count
        }
      }
    }
  `;

  const data = await runOpenTargetsQuery<{ disease: RawDiseaseSummary | null }>(
    graphql,
    { efoId },
    signal
  );

  return data.disease ?? null;
}

async function fetchDiseasePage(
  efoId: string,
  pageIndex: number,
  pageSize: number,
  signal?: AbortSignal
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
              subcellularLocations {
                location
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
            datasourceScores {
              id
              score
            }
          }
        }
      }
    }
  `;

  const data = await runOpenTargetsQuery<{ disease: RawDiseaseNode | null }>(
    graphql,
    {
      efoId,
      index: pageIndex,
      size: pageSize,
    },
    signal
  );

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

function tokenizeDiseaseName(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function hasLexicalOverlap(requestedName: string, candidateLabel: string): boolean {
  const reqTokens = tokenizeDiseaseName(requestedName);
  if (reqTokens.length === 0) return true;
  const labelLower = candidateLabel.toLowerCase();
  const matched = reqTokens.filter((token) => labelLower.includes(token));
  if (reqTokens.length === 1) return matched.length === 1;
  return matched.length >= Math.min(2, reqTokens.length) || matched.length / reqTokens.length >= 0.5;
}

function extractOntologyCrossRefIds(dbXRefs?: string[] | null): string[] {
  if (!dbXRefs) return [];
  const found: string[] = [];
  for (const xref of dbXRefs) {
    const normalized = xref.trim().replace(':', '_');
    if (/^(MONDO|EFO)_[0-9]+$/i.test(normalized) && !found.includes(normalized)) {
      found.push(normalized);
    }
  }
  return found;
}

function classifyCrossRefRelation(params: {
  primaryId: string;
  refId: string;
  explicitlyProvided: boolean;
  linkedInDbXRefs: boolean;
}): OntologyCrossRefRelation {
  const primaryPrefix = params.primaryId.split('_')[0]?.toUpperCase();
  const refPrefix = params.refId.split('_')[0]?.toUpperCase();

  if (primaryPrefix === 'MONDO' && refPrefix === 'EFO') {
    return 'cross_referenced_efo';
  }
  if (primaryPrefix === 'EFO' && refPrefix === 'MONDO') {
    return 'cross_referenced_mondo';
  }
  if (params.explicitlyProvided || params.linkedInDbXRefs) {
    return 'broader_or_related_term';
  }
  return 'alternate_search_match';
}

interface ResolvedCandidateSummary {
  node: RawDiseaseSummary;
  associationCount: number;
  explicitlyProvided: boolean;
  fromDbXRef: boolean;
  lexicalMatch: boolean;
}

/**
 * Selects the primary Open Targets ontology term and constructs a structured
 * OntologyResolution record, preferring MONDO when broader or equivalent disease
 * scope is available while preserving cross-referenced EFO/trait IDs.
 */
function resolvePrimaryOntology(
  requestedName: string,
  candidates: ResolvedCandidateSummary[]
): { primary: ResolvedCandidateSummary; resolution: OntologyResolution } {
  const nonEmpty = candidates.filter((c) => c.associationCount > 0);
  const pool = nonEmpty.length > 0 ? nonEmpty : candidates;

  // Prefer candidates whose ontology label aligns lexically with the requested disease
  // (or were explicitly supplied), falling back to full pool if none overlap.
  const alignedPool = pool.filter((c) => c.explicitlyProvided || c.lexicalMatch);
  const eligible = alignedPool.length > 0 ? alignedPool : pool;

  const sortedByCoverage = [...eligible].sort(
    (a, b) => b.associationCount - a.associationCount
  );

  const mondoCandidates = sortedByCoverage.filter((c) =>
    c.node.id.toUpperCase().startsWith('MONDO_')
  );
  const nonMondoCandidates = sortedByCoverage.filter(
    (c) => !c.node.id.toUpperCase().startsWith('MONDO_')
  );

  const bestMondo = mondoCandidates[0] ?? null;
  const bestNonMondo = nonMondoCandidates[0] ?? null;

  let primary: ResolvedCandidateSummary;
  let selectionReason: string;

  if (bestMondo && bestNonMondo) {
    if (bestMondo.associationCount >= bestNonMondo.associationCount) {
      primary = bestMondo;
      selectionReason = `Preferred MONDO primary disease ontology ${bestMondo.node.id} ("${bestMondo.node.name}", ${bestMondo.associationCount.toLocaleString()} target associations) for broader disease-level scope over ${bestNonMondo.node.id} ("${bestNonMondo.node.name}", ${bestNonMondo.associationCount.toLocaleString()} associations), while preserving cross-referenced IDs.`;
    } else if (
      bestMondo.associationCount >= 50 &&
      bestMondo.associationCount >= bestNonMondo.associationCount * 0.7
    ) {
      primary = bestMondo;
      selectionReason = `Preferred MONDO primary disease ontology ${bestMondo.node.id} ("${bestMondo.node.name}", ${bestMondo.associationCount.toLocaleString()} associations) for standardized disease scope with comparable coverage to ${bestNonMondo.node.id} (${bestNonMondo.associationCount.toLocaleString()} associations).`;
    } else {
      primary = bestNonMondo;
      selectionReason = `Selected ${bestNonMondo.node.id} ("${bestNonMondo.node.name}", ${bestNonMondo.associationCount.toLocaleString()} target associations) because it provides substantially broader Open Targets disease coverage than ${bestMondo.node.id} ("${bestMondo.node.name}", ${bestMondo.associationCount.toLocaleString()} associations); MONDO term preserved as cross-reference.`;
    }
  } else if (bestMondo) {
    primary = bestMondo;
    selectionReason = `Selected MONDO primary disease ontology ${bestMondo.node.id} ("${bestMondo.node.name}", ${bestMondo.associationCount.toLocaleString()} target associations) via Open Targets GraphQL resolution for "${requestedName}".`;
  } else {
    primary = sortedByCoverage[0];
    selectionReason = `Selected ${primary.node.id} ("${primary.node.name}", ${primary.associationCount.toLocaleString()} target associations) as the highest-coverage Open Targets ontology match for "${requestedName}" (no broader MONDO term was indexed in Open Targets).`;
  }

  const primaryXRefIds = new Set(extractOntologyCrossRefIds(primary.node.dbXRefs));

  const crossRefs: OntologyCrossRef[] = candidates
    .filter((c) => c.node.id !== primary.node.id)
    .sort((a, b) => b.associationCount - a.associationCount)
    .map((c) => ({
      id: c.node.id,
      label: c.node.name,
      associationCount: c.associationCount,
      relation: classifyCrossRefRelation({
        primaryId: primary.node.id,
        refId: c.node.id,
        explicitlyProvided: c.explicitlyProvided,
        linkedInDbXRefs: c.fromDbXRef || primaryXRefIds.has(c.node.id),
      }),
    }));

  const resolution: OntologyResolution = {
    primaryId: primary.node.id,
    primaryLabel: primary.node.name,
    primaryAssociationCount: primary.associationCount,
    crossRefs,
    selectionReason,
  };

  return { primary, resolution };
}

export interface OpenTargetsDiseaseResult {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  warnings: string[];
}

/**
 * Resolves a disease query against Open Targets GraphQL (preferring MONDO when
 * broader disease scope is available while cross-referencing EFO/trait IDs),
 * verifies correspondence, and fetches paginated associated targets with pathways.
 */
export async function fetchDiseaseAndTargets(params: {
  diseaseName: string;
  diseaseId?: string;
  efoId?: string;
  mondoId?: string;
  maxTargets: number;
  signal?: AbortSignal;
}): Promise<OpenTargetsDiseaseResult> {
  const { signal } = params;
  throwIfAborted(signal);
  const warnings: string[] = [];
  const explicitIds: string[] = [];

  for (const rawId of [params.mondoId, params.diseaseId, params.efoId]) {
    if (rawId && isValidDiseaseOntologyId(rawId)) {
      const clean = rawId.trim();
      if (!explicitIds.includes(clean)) {
        explicitIds.push(clean);
      }
    }
  }

  const candidateIds: string[] = [...explicitIds];

  // Always search Open Targets by disease name (capped safely) so free-text queries
  // and single-ID requests discover both MONDO and EFO cross-referenced terms.
  let searchHits: DiseaseSearchOption[] = [];
  try {
    searchHits = await searchDiseases(params.diseaseName, 6, signal);
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    logger.warn('openTargetsService', 'Open Targets disease search lookup failed', {
      diseaseName: params.diseaseName,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (candidateIds.length === 0 && searchHits.length === 0) {
    throw new ExternalApiError(
      'Open Targets',
      `No matching disease ontology entry found in Open Targets for "${params.diseaseName}".`
    );
  }

  // Prioritize lexically aligned MONDO and EFO hits from Open Targets search
  const alignedHits = searchHits.filter((hit) =>
    hasLexicalOverlap(params.diseaseName, hit.name)
  );
  const hitsToConsider = alignedHits.length > 0 ? alignedHits : searchHits.slice(0, 3);

  for (const hit of hitsToConsider) {
    if (candidateIds.length >= 5) break;
    if (!candidateIds.includes(hit.id)) {
      candidateIds.push(hit.id);
    }
  }

  // Fetch lightweight ontology summaries + association counts in parallel
  throwIfAborted(signal);
  const explicitSet = new Set(explicitIds);
  const summaryResults = await Promise.all(
    candidateIds.map(async (id): Promise<ResolvedCandidateSummary | null> => {
      try {
        const node = await fetchDiseaseSummary(id, signal);
        if (!node) return null;
        return {
          node,
          associationCount: node.associatedTargets?.count ?? 0,
          explicitlyProvided: explicitSet.has(id),
          fromDbXRef: false,
          lexicalMatch: hasLexicalOverlap(params.diseaseName, node.name),
        };
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw err;
        }
        logger.warn('openTargetsService', 'Failed fetching candidate disease summary', {
          id,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    })
  );

  const resolvedCandidates: ResolvedCandidateSummary[] = summaryResults.filter(
    (item): item is ResolvedCandidateSummary => item !== null
  );

  // If we only have one ontology prefix so far (e.g., only EFO or only MONDO),
  // inspect up to 1 MONDO/EFO cross-reference from dbXRefs on the top match.
  const hasMondo = resolvedCandidates.some((c) => c.node.id.startsWith('MONDO_'));
  const hasEfo = resolvedCandidates.some((c) => c.node.id.startsWith('EFO_'));
  if (resolvedCandidates.length > 0 && (!hasMondo || !hasEfo)) {
    const inspectedIds = new Set(candidateIds);
    const seedXRefs = resolvedCandidates.flatMap((c) =>
      extractOntologyCrossRefIds(c.node.dbXRefs)
    );
    const missingPrefix = !hasMondo ? 'MONDO_' : 'EFO_';
    const extraXRef = seedXRefs.find(
      (xref) => xref.startsWith(missingPrefix) && !inspectedIds.has(xref)
    );
    if (extraXRef) {
      try {
        const xrefNode = await fetchDiseaseSummary(extraXRef, signal);
        if (xrefNode) {
          resolvedCandidates.push({
            node: xrefNode,
            associationCount: xrefNode.associatedTargets?.count ?? 0,
            explicitlyProvided: false,
            fromDbXRef: true,
            lexicalMatch: hasLexicalOverlap(params.diseaseName, xrefNode.name),
          });
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw err;
        }
        // Non-fatal: dbXRef may not exist as a standalone Open Targets disease entity
      }
    }
  }

  if (resolvedCandidates.length === 0) {
    throw new ExternalApiError(
      'Open Targets',
      `Could not retrieve disease profile from Open Targets for IDs: ${candidateIds.join(', ')}.`
    );
  }

  const { primary, resolution: ontologyResolution } = resolvePrimaryOntology(
    params.diseaseName,
    resolvedCandidates
  );

  // Fetch full target rows only for the selected primary ontology ID
  throwIfAborted(signal);
  const firstPageSize = Math.min(25, Math.max(params.maxTargets * 2, 15));
  const chosenDisease = await fetchDiseasePage(
    primary.node.id,
    0,
    firstPageSize,
    signal
  );
  if (!chosenDisease) {
    throw new ExternalApiError(
      'Open Targets',
      `Failed to load associated targets for primary ontology ID ${primary.node.id}.`
    );
  }

  const collectedRows = [...(chosenDisease.associatedTargets?.rows ?? [])];
  const totalCount =
    chosenDisease.associatedTargets?.count ?? primary.associationCount;
  ontologyResolution.primaryAssociationCount = totalCount;

  const pageSize = 25;
  let pageIndex = 1;
  while (
    collectedRows.length < Math.min(totalCount, params.maxTargets) &&
    pageIndex < 3
  ) {
    throwIfAborted(signal);
    const nextPage = await fetchDiseasePage(
      chosenDisease.id,
      pageIndex,
      pageSize,
      signal
    );
    const nextRows = nextPage?.associatedTargets?.rows ?? [];
    if (nextRows.length === 0) break;
    collectedRows.push(...nextRows);
    pageIndex += 1;
  }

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

    const activeDatasourceIds = Array.from(
      new Set(
        (row.datasourceScores ?? [])
          .filter((d) => d.score > 0 && Boolean(d.id))
          .map((d) => d.id)
      )
    );
    const evidenceDatasources = activeDatasourceIds.map(formatDatasourceLabel);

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

    const tractabilityBuckets: TargetTractability[] = (t.tractability ?? [])
      .filter((tr) => tr.value && Boolean(tr.label) && Boolean(tr.modality))
      .map((tr) => ({
        modality: tr.modality,
        label: tr.label,
        value: true,
      }));

    const subcellularLocations = Array.from(
      new Set(
        (t.subcellularLocations ?? [])
          .map((loc) => loc.location?.trim())
          .filter((loc): loc is string => Boolean(loc))
      )
    );

    const evidenceProfile = buildTargetEvidenceProfile({
      evidenceDatatypes,
      datasourceIds: activeDatasourceIds,
      pathways,
      tractabilityBuckets,
      subcellularLocations,
    });

    targets.push({
      ensemblId: t.id,
      approvedSymbol: t.approvedSymbol,
      approvedName: t.approvedName,
      biotype: t.biotype || 'unknown',
      uniprotId,
      associationRank: rank++,
      evidenceDatatypes,
      evidenceDatasources,
      pathways,
      tractabilitySummary: formatTractability(t.tractability),
      tractabilityBuckets,
      evidenceProfile,
      source: 'Open Targets',
      sourceUrl: `${config.apis.openTargetsWebBaseUrl}/target/${encodeURIComponent(t.id)}`,
    });
  }

  // Correspondence check between requested disease name and resolved Open Targets label
  if (!hasLexicalOverlap(params.diseaseName, chosenDisease.name)) {
    warnings.push(
      `Open Targets resolved "${params.diseaseName}" to "${chosenDisease.name}" (${chosenDisease.id}). Verify that this ontology term matches your intended condition.`
    );
  }

  const resolvedEfoId =
    (chosenDisease.id.startsWith('EFO_') ? chosenDisease.id : undefined) ||
    ontologyResolution.crossRefs.find((ref) => ref.id.startsWith('EFO_'))?.id ||
    params.efoId;

  const resolvedMondoId =
    (chosenDisease.id.startsWith('MONDO_') ? chosenDisease.id : undefined) ||
    ontologyResolution.crossRefs.find((ref) => ref.id.startsWith('MONDO_'))?.id ||
    params.mondoId;

  const disease: DiseaseProfile = {
    requestedName: params.diseaseName,
    primaryId: chosenDisease.id,
    resolvedName: chosenDisease.name,
    description:
      chosenDisease.description ||
      'No narrative disease description provided by Open Targets for this ontology term.',
    efoId: resolvedEfoId,
    mondoId: resolvedMondoId,
    dbXRefs: (chosenDisease.dbXRefs ?? []).slice(0, 10),
    totalAssociatedTargets: totalCount,
    sourceUrl: `${config.apis.openTargetsWebBaseUrl}/disease/${encodeURIComponent(chosenDisease.id)}`,
    verificationNote: ontologyResolution.selectionReason,
    ontologyResolution,
  };

  return { disease, targets, warnings };
}
