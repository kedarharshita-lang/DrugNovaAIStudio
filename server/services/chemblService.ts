/**
 * ChEMBL REST API service.
 *
 * Maps human protein targets (via UniProt SwissProt accession) to ChEMBL target IDs,
 * retrieves verified drug mechanisms of action, molecule profiles, and approved/clinical
 * drug indications.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  fetchJsonWithRetry,
  isAbortError,
  throwIfAborted,
} from './httpClient.ts';
import type {
  BiologicalTarget,
  DrugIndicationRecord,
  DrugTargetEdge,
} from '../../shared/types.ts';

interface ChemblTargetResponse {
  targets: Array<{
    target_chembl_id: string;
    pref_name: string;
    organism: string;
    target_type?: string;
  }>;
}

interface ChemblMechanismRecord {
  molecule_chembl_id: string;
  parent_molecule_chembl_id?: string | null;
  target_chembl_id: string;
  mechanism_of_action: string;
  action_type?: string | null;
  direct_interaction?: number | null;
  mechanism_comment?: string | null;
  max_phase?: number | string | null;
  mechanism_refs?: Array<{
    ref_type?: string;
    ref_id?: string;
    ref_url?: string | null;
  }>;
}

interface ChemblMechanismResponse {
  mechanisms: ChemblMechanismRecord[];
  page_meta?: {
    next: string | null;
    total_count: number;
  };
}

interface ChemblMoleculeRecord {
  molecule_chembl_id: string;
  pref_name?: string | null;
  molecule_type?: string | null;
  max_phase?: number | string | null;
  first_approval?: number | null;
  black_box_warning?: number | null;
  withdrawn_flag?: boolean | null;
  withdrawn_reason?: string | null;
  oral?: boolean | null;
  parenteral?: boolean | null;
  atc_classifications?: string[] | null;
}

interface ChemblMoleculeResponse {
  molecules: ChemblMoleculeRecord[];
}

interface ChemblIndicationRecord {
  molecule_chembl_id: string;
  efo_id?: string | null;
  efo_term?: string | null;
  mesh_heading?: string | null;
  max_phase_for_ind?: number | string | null;
}

interface ChemblIndicationResponse {
  drug_indications: ChemblIndicationRecord[];
  page_meta?: {
    next: string | null;
    total_count: number;
  };
}

export interface ChemblCandidateRecord {
  moleculeChemblId: string;
  drugName: string;
  moleculeType: string;
  maxPhase: number | null;
  firstApprovalYear: number | null;
  isApprovedDrug: boolean;
  blackBoxWarning: boolean;
  withdrawnFlag: boolean;
  withdrawnReason: string | null;
  oral: boolean;
  parenteral: boolean;
  atcClassifications: string[];
  chemblUrl: string;
  edges: DrugTargetEdge[];
  targetCount: number;
  mechanismCount: number;
  knownIndications: DrugIndicationRecord[];
}

function parsePhase(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function isSafeHttpUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveHumanChemblTargets(
  uniprotId: string,
  signal?: AbortSignal
): Promise<Array<{ targetChemblId: string; prefName: string }>> {
  const url = `${config.apis.chemblBaseUrl}/target.json?target_components__accession=${encodeURIComponent(
    uniprotId
  )}&organism=Homo%20sapiens&limit=4&only=target_chembl_id,pref_name,target_type`;

  const data = await fetchJsonWithRetry<ChemblTargetResponse>({
    service: 'ChEMBL',
    url,
    timeoutMs: 10_000,
    maxRetries: 1,
    signal,
  });

  const targets = data.targets ?? [];
  // Prefer SINGLE PROTEIN and PROTEIN COMPLEX human targets
  const prioritized = targets.sort((a, b) => {
    const score = (t?: string) =>
      t === 'SINGLE PROTEIN' ? 0 : t === 'PROTEIN COMPLEX' ? 1 : 2;
    return score(a.target_type) - score(b.target_type);
  });

  return prioritized.slice(0, 2).map((t) => ({
    targetChemblId: t.target_chembl_id,
    prefName: t.pref_name,
  }));
}

async function fetchMechanismsForTarget(
  targetChemblId: string,
  maxRecords = 20,
  signal?: AbortSignal
): Promise<ChemblMechanismRecord[]> {
  const url = `${config.apis.chemblBaseUrl}/mechanism.json?target_chembl_id=${encodeURIComponent(
    targetChemblId
  )}&limit=${maxRecords}&offset=0`;

  const data = await fetchJsonWithRetry<ChemblMechanismResponse>({
    service: 'ChEMBL',
    url,
    timeoutMs: 10_000,
    maxRetries: 1,
    signal,
  });

  return (data.mechanisms ?? []).slice(0, maxRecords);
}

async function fetchMoleculeDetailsBatch(
  moleculeIds: string[],
  signal?: AbortSignal
): Promise<Map<string, ChemblMoleculeRecord>> {
  const map = new Map<string, ChemblMoleculeRecord>();
  if (moleculeIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(moleculeIds));
  const chunkSize = 25;
  const fields =
    'molecule_chembl_id,pref_name,molecule_type,max_phase,first_approval,black_box_warning,withdrawn_flag,withdrawn_reason,oral,parenteral,atc_classifications';

  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    throwIfAborted(signal);
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const url = `${config.apis.chemblBaseUrl}/molecule.json?molecule_chembl_id__in=${encodeURIComponent(
      chunk.join(',')
    )}&limit=${chunk.length}&only=${fields}`;

    const data = await fetchJsonWithRetry<ChemblMoleculeResponse>({
      service: 'ChEMBL',
      url,
      timeoutMs: 12_000,
      maxRetries: 1,
      signal,
    });

    for (const mol of data.molecules ?? []) {
      if (mol.molecule_chembl_id) {
        map.set(mol.molecule_chembl_id, mol);
      }
    }
  }

  return map;
}

async function fetchDrugIndicationsBatch(
  moleculeIds: string[],
  signal?: AbortSignal
): Promise<Map<string, DrugIndicationRecord[]>> {
  const map = new Map<string, DrugIndicationRecord[]>();
  if (moleculeIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(moleculeIds));
  const concurrency = 4;
  const fields =
    'molecule_chembl_id,efo_id,efo_term,mesh_heading,max_phase_for_ind';

  for (let i = 0; i < uniqueIds.length; i += concurrency) {
    throwIfAborted(signal);
    const batch = uniqueIds.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (molId) => {
        throwIfAborted(signal);
        const url = `${config.apis.chemblBaseUrl}/drug_indication.json?molecule_chembl_id=${encodeURIComponent(
          molId
        )}&order_by=-max_phase_for_ind&limit=40&only=${fields}`;

        try {
          const data = await fetchJsonWithRetry<ChemblIndicationResponse>({
            service: 'ChEMBL',
            url,
            timeoutMs: 10_000,
            maxRetries: 1,
            signal,
          });

          const list: DrugIndicationRecord[] = [];
          const seenTerms = new Set<string>();

          for (const ind of data.drug_indications ?? []) {
            const term = ind.efo_term || ind.mesh_heading;
            if (!term) continue;
            const key = term.toLowerCase();
            if (seenTerms.has(key)) continue;
            seenTerms.add(key);

            list.push({
              efoId: ind.efo_id ?? null,
              efoTerm: ind.efo_term ?? null,
              meshHeading: ind.mesh_heading ?? null,
              maxPhaseForInd: parsePhase(ind.max_phase_for_ind),
            });
          }

          list.sort(
            (a, b) => (b.maxPhaseForInd ?? -1) - (a.maxPhaseForInd ?? -1)
          );
          map.set(molId, list);
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) {
            throw err;
          }
          logger.warn('chemblService', 'Partial failure fetching drug indications', {
            molId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })
    );
  }

  return map;
}

export interface ChemblRepurposingResult {
  candidates: ChemblCandidateRecord[];
  targetsQueried: number;
  targetsWithDrugs: number;
  totalEdgesPreserved: number;
  warnings: string[];
}

/**
 * Builds the deterministic edge identifier for a drug-target-mechanism link.
 */
export function buildDrugTargetEdgeId(
  chemblId: string,
  targetEnsg: string,
  mechanismOfAction: string
): string {
  return `${chemblId}:${targetEnsg}:${mechanismOfAction}`;
}

/**
 * Queries ChEMBL for known drugs/compounds acting on Open Targets biological targets.
 * Groups relationships by chemblId, deduplicates edges by edgeId, and preserves all
 * distinct drug-target-mechanism edges instead of overwriting with a single target.
 */
export async function fetchDrugCandidatesForTargets(
  targets: BiologicalTarget[],
  maxCandidates: number,
  signal?: AbortSignal
): Promise<ChemblRepurposingResult> {
  throwIfAborted(signal);
  const warnings: string[] = [];
  const rawLinks: Array<{
    chemblId: string;
    edge: DrugTargetEdge;
    mechanismMaxPhase: number | null;
  }> = [];

  const targetsWithUniprot = targets.filter((t) => Boolean(t.uniprotId));
  let targetsWithDrugs = 0;

  // Query targets with bounded concurrency (6 at a time) for faster response times
  const concurrency = 6;
  for (let i = 0; i < targetsWithUniprot.length; i += concurrency) {
    throwIfAborted(signal);
    const batch = targetsWithUniprot.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (target) => {
        throwIfAborted(signal);
        if (!target.uniprotId) return;
        try {
          const chemblTargets = await resolveHumanChemblTargets(
            target.uniprotId,
            signal
          );
          if (chemblTargets.length === 0) return;

          let foundForTarget = false;
          for (const ct of chemblTargets) {
            throwIfAborted(signal);
            const mechanisms = await fetchMechanismsForTarget(
              ct.targetChemblId,
              20,
              signal
            );
            if (mechanisms.length === 0) continue;
            foundForTarget = true;

            for (const mec of mechanisms) {
              const chemblId = mec.parent_molecule_chembl_id || mec.molecule_chembl_id;
              if (!chemblId) continue;

              const rawMechanism = mec.mechanism_of_action?.trim() || '';
              const mechanismOfAction =
                rawMechanism || 'Unspecified mechanism of action';
              const sourceType = rawMechanism
                ? 'curated_mechanism_of_action'
                : 'inferred_fallback';
              const edgeId = buildDrugTargetEdgeId(
                chemblId,
                target.ensemblId,
                mechanismOfAction
              );

              rawLinks.push({
                chemblId,
                mechanismMaxPhase: parsePhase(mec.max_phase),
                edge: {
                  edgeId,
                  chemblId,
                  targetChemblId: ct.targetChemblId,
                  targetPrefName: ct.prefName,
                  targetSymbol: target.approvedSymbol,
                  targetEnsg: target.ensemblId,
                  targetName: target.approvedName,
                  uniprotId: target.uniprotId,
                  targetAssociationRank: target.associationRank,
                  sourceType,
                  mechanismOfAction,
                  actionType: mec.action_type ?? null,
                  directInteraction:
                    mec.direct_interaction === 1
                      ? true
                      : mec.direct_interaction === 0
                        ? false
                        : null,
                  mechanismComment: mec.mechanism_comment ?? null,
                  mechanismRefs: (mec.mechanism_refs ?? [])
                    .filter((r) => Boolean(r.ref_id))
                    .slice(0, 3)
                    .map((r) => ({
                      refType: r.ref_type || 'Reference',
                      refId: r.ref_id || '',
                      refUrl: isSafeHttpUrl(r.ref_url),
                    })),
                  evidenceDatatypes: target.evidenceDatatypes.map((d) => d.label),
                  pathways: target.pathways.map((p) => p.pathwayName),
                  openTargetsUrl: target.sourceUrl,
                },
              });
            }
          }

          if (foundForTarget) {
            targetsWithDrugs += 1;
          }
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) {
            throw err;
          }
          warnings.push(
            `ChEMBL target lookup failed for ${target.approvedSymbol} (${target.uniprotId}): ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      })
    );
  }

  if (rawLinks.length === 0) {
    return {
      candidates: [],
      targetsQueried: targetsWithUniprot.length,
      targetsWithDrugs: 0,
      totalEdgesPreserved: 0,
      warnings,
    };
  }

  // Group all retrieved edges by chemblId and deduplicate edges by composite edgeId
  const groupedByChemblId = new Map<
    string,
    {
      edgesById: Map<string, DrugTargetEdge>;
      bestTargetRank: number;
      maxMechanismPhase: number | null;
    }
  >();

  for (const link of rawLinks) {
    let group = groupedByChemblId.get(link.chemblId);
    if (!group) {
      group = {
        edgesById: new Map<string, DrugTargetEdge>(),
        bestTargetRank: link.edge.targetAssociationRank,
        maxMechanismPhase: link.mechanismMaxPhase,
      };
      groupedByChemblId.set(link.chemblId, group);
    }

    if (link.edge.targetAssociationRank < group.bestTargetRank) {
      group.bestTargetRank = link.edge.targetAssociationRank;
    }
    if (
      link.mechanismMaxPhase !== null &&
      (group.maxMechanismPhase === null || link.mechanismMaxPhase > group.maxMechanismPhase)
    ) {
      group.maxMechanismPhase = link.mechanismMaxPhase;
    }

    const existingEdge = group.edgesById.get(link.edge.edgeId);
    if (!existingEdge) {
      group.edgesById.set(link.edge.edgeId, link.edge);
    } else if (link.edge.mechanismRefs.length > existingEdge.mechanismRefs.length) {
      // Preserve richer citation refs if duplicate edgeId appears across ChEMBL target aliases
      group.edgesById.set(link.edge.edgeId, {
        ...existingEdge,
        mechanismRefs: link.edge.mechanismRefs,
      });
    }
  }

  // Sort candidate molecules: prefer higher clinical phase, then best Open Targets rank, then edge count
  throwIfAborted(signal);
  const allMoleculeIds = Array.from(groupedByChemblId.keys());
  const moleculeMap = await fetchMoleculeDetailsBatch(allMoleculeIds, signal);

  const enriched = allMoleculeIds
    .map((molId) => {
      const group = groupedByChemblId.get(molId)!;
      const mol = moleculeMap.get(molId);
      const drugName = mol?.pref_name?.trim();
      if (!drugName) return null; // Skip unnamed screening compounds without preferred drug names

      const edges = Array.from(group.edgesById.values()).sort((a, b) => {
        if (a.targetAssociationRank !== b.targetAssociationRank) {
          return a.targetAssociationRank - b.targetAssociationRank;
        }
        const symDiff = a.targetSymbol.localeCompare(b.targetSymbol);
        if (symDiff !== 0) return symDiff;
        return a.mechanismOfAction.localeCompare(b.mechanismOfAction);
      });

      const targetCount = new Set(edges.map((e) => e.targetEnsg)).size;
      const mechanismCount = new Set(
        edges.map((e) => e.mechanismOfAction.toLowerCase())
      ).size;

      const maxPhase = parsePhase(mol?.max_phase) ?? group.maxMechanismPhase;
      return {
        molId,
        mol,
        drugName,
        edges,
        targetCount,
        mechanismCount,
        bestTargetRank: group.bestTargetRank,
        maxPhase: maxPhase ?? 0,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      if (b.maxPhase !== a.maxPhase) return b.maxPhase - a.maxPhase;
      if (a.bestTargetRank !== b.bestTargetRank) return a.bestTargetRank - b.bestTargetRank;
      return b.targetCount - a.targetCount;
    });

  // Select a diverse set of top candidates (at most 2 drugs per primary target initially, then fill up to maxCandidates)
  const selected: typeof enriched = [];
  const perTargetCount = new Map<string, number>();

  for (const item of enriched) {
    if (selected.length >= maxCandidates) break;
    const primarySym = item.edges[0]?.targetSymbol ?? '';
    const count = perTargetCount.get(primarySym) ?? 0;
    if (count < 2) {
      selected.push(item);
      perTargetCount.set(primarySym, count + 1);
    }
  }

  if (selected.length < maxCandidates) {
    const selectedIds = new Set(selected.map((s) => s.molId));
    for (const item of enriched) {
      if (selected.length >= maxCandidates) break;
      if (!selectedIds.has(item.molId)) {
        selected.push(item);
        selectedIds.add(item.molId);
      }
    }
  }

  throwIfAborted(signal);
  const selectedIds = selected.map((s) => s.molId);
  const indicationsMap = await fetchDrugIndicationsBatch(selectedIds, signal);

  const candidates: ChemblCandidateRecord[] = selected.map(
    ({ molId, mol, drugName, edges, targetCount, mechanismCount, maxPhase }) => ({
      moleculeChemblId: molId,
      drugName,
      moleculeType: mol?.molecule_type || 'Small molecule',
      maxPhase: maxPhase > 0 ? maxPhase : null,
      firstApprovalYear: mol?.first_approval ?? null,
      isApprovedDrug: maxPhase >= 4,
      blackBoxWarning: mol?.black_box_warning === 1,
      withdrawnFlag: Boolean(mol?.withdrawn_flag),
      withdrawnReason: mol?.withdrawn_reason ?? null,
      oral: Boolean(mol?.oral),
      parenteral: Boolean(mol?.parenteral),
      atcClassifications: mol?.atc_classifications ?? [],
      chemblUrl: `${config.apis.chemblWebBaseUrl}/compound_report_card/${encodeURIComponent(molId)}/`,
      edges,
      targetCount,
      mechanismCount,
      knownIndications: indicationsMap.get(molId) ?? [],
    })
  );

  const totalEdgesPreserved = candidates.reduce((sum, c) => sum + c.edges.length, 0);

  return {
    candidates,
    targetsQueried: targetsWithUniprot.length,
    targetsWithDrugs,
    totalEdgesPreserved,
    warnings,
  };
}
