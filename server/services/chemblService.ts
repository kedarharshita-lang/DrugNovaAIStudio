/**
 * ChEMBL REST API service.
 *
 * Maps human protein targets (via UniProt SwissProt accession) to ChEMBL target IDs,
 * retrieves verified drug mechanisms of action, molecule profiles, and approved/clinical
 * drug indications.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { fetchJsonWithRetry } from './httpClient.ts';
import type {
  BiologicalTarget,
  DrugIndicationRecord,
  DrugTargetMechanism,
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
  mechanism: DrugTargetMechanism;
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
  uniprotId: string
): Promise<Array<{ targetChemblId: string; prefName: string }>> {
  const url = `${config.apis.chemblBaseUrl}/target.json?target_components__accession=${encodeURIComponent(
    uniprotId
  )}&organism=Homo%20sapiens&limit=4&only=target_chembl_id,pref_name,target_type`;

  const data = await fetchJsonWithRetry<ChemblTargetResponse>({
    service: 'ChEMBL',
    url,
    timeoutMs: 10_000,
    maxRetries: 1,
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
  maxRecords = 20
): Promise<ChemblMechanismRecord[]> {
  const url = `${config.apis.chemblBaseUrl}/mechanism.json?target_chembl_id=${encodeURIComponent(
    targetChemblId
  )}&limit=${maxRecords}&offset=0`;

  const data = await fetchJsonWithRetry<ChemblMechanismResponse>({
    service: 'ChEMBL',
    url,
    timeoutMs: 10_000,
    maxRetries: 1,
  });

  return (data.mechanisms ?? []).slice(0, maxRecords);
}

async function fetchMoleculeDetailsBatch(
  moleculeIds: string[]
): Promise<Map<string, ChemblMoleculeRecord>> {
  const map = new Map<string, ChemblMoleculeRecord>();
  if (moleculeIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(moleculeIds));
  const chunkSize = 25;
  const fields =
    'molecule_chembl_id,pref_name,molecule_type,max_phase,first_approval,black_box_warning,withdrawn_flag,withdrawn_reason,oral,parenteral,atc_classifications';

  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const url = `${config.apis.chemblBaseUrl}/molecule.json?molecule_chembl_id__in=${encodeURIComponent(
      chunk.join(',')
    )}&limit=${chunk.length}&only=${fields}`;

    const data = await fetchJsonWithRetry<ChemblMoleculeResponse>({
      service: 'ChEMBL',
      url,
      timeoutMs: 12_000,
      maxRetries: 1,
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
  moleculeIds: string[]
): Promise<Map<string, DrugIndicationRecord[]>> {
  const map = new Map<string, DrugIndicationRecord[]>();
  if (moleculeIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(moleculeIds));
  const concurrency = 4;
  const fields =
    'molecule_chembl_id,efo_id,efo_term,mesh_heading,max_phase_for_ind';

  for (let i = 0; i < uniqueIds.length; i += concurrency) {
    const batch = uniqueIds.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (molId) => {
        const url = `${config.apis.chemblBaseUrl}/drug_indication.json?molecule_chembl_id=${encodeURIComponent(
          molId
        )}&order_by=-max_phase_for_ind&limit=40&only=${fields}`;

        try {
          const data = await fetchJsonWithRetry<ChemblIndicationResponse>({
            service: 'ChEMBL',
            url,
            timeoutMs: 10_000,
            maxRetries: 1,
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
  warnings: string[];
}

/**
 * Queries ChEMBL for known drugs/compounds acting on Open Targets biological targets.
 * Prioritizes approved (Phase 4) and late-stage clinical compounds with verified mechanisms.
 */
export async function fetchDrugCandidatesForTargets(
  targets: BiologicalTarget[],
  maxCandidates: number
): Promise<ChemblRepurposingResult> {
  const warnings: string[] = [];
  const rawLinks: Array<{
    moleculeChemblId: string;
    mechanism: DrugTargetMechanism;
    targetRank: number;
    mechanismMaxPhase: number | null;
  }> = [];

  const targetsWithUniprot = targets.filter((t) => Boolean(t.uniprotId));
  let targetsWithDrugs = 0;

  // Query targets with bounded concurrency (6 at a time) for faster response times
  const concurrency = 6;
  for (let i = 0; i < targetsWithUniprot.length; i += concurrency) {
    const batch = targetsWithUniprot.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (target) => {
        if (!target.uniprotId) return;
        try {
          const chemblTargets = await resolveHumanChemblTargets(target.uniprotId);
          if (chemblTargets.length === 0) return;

          let foundForTarget = false;
          for (const ct of chemblTargets) {
            const mechanisms = await fetchMechanismsForTarget(ct.targetChemblId, 20);
            if (mechanisms.length === 0) continue;
            foundForTarget = true;

            for (const mec of mechanisms) {
              const molId = mec.parent_molecule_chembl_id || mec.molecule_chembl_id;
              if (!molId) continue;

              rawLinks.push({
                moleculeChemblId: molId,
                targetRank: target.associationRank,
                mechanismMaxPhase: parsePhase(mec.max_phase),
                mechanism: {
                  targetChemblId: ct.targetChemblId,
                  targetPrefName: ct.prefName,
                  targetSymbol: target.approvedSymbol,
                  targetEnsemblId: target.ensemblId,
                  uniprotId: target.uniprotId,
                  mechanismOfAction: mec.mechanism_of_action || 'Unspecified mechanism of action',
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
                },
              });
            }
          }

          if (foundForTarget) {
            targetsWithDrugs += 1;
          }
        } catch (err) {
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
      warnings,
    };
  }

  // Deduplicate by molecule ID, keeping the link to the highest-ranked disease target
  const dedupedByMolecule = new Map<string, (typeof rawLinks)[number]>();
  for (const link of rawLinks) {
    const existing = dedupedByMolecule.get(link.moleculeChemblId);
    if (!existing || link.targetRank < existing.targetRank) {
      dedupedByMolecule.set(link.moleculeChemblId, link);
    }
  }

  // Sort candidate molecules: prefer higher clinical phase (repurposing relevance) and higher target rank,
  // while diversifying across targets so one target (e.g., OPRM1 opioids) doesn't crowd out the entire list.
  const allMoleculeIds = Array.from(dedupedByMolecule.keys());
  const moleculeMap = await fetchMoleculeDetailsBatch(allMoleculeIds);

  const enriched = allMoleculeIds
    .map((molId) => {
      const link = dedupedByMolecule.get(molId)!;
      const mol = moleculeMap.get(molId);
      const drugName = mol?.pref_name?.trim();
      if (!drugName) return null; // Skip unnamed screening compounds without preferred drug names

      const maxPhase = parsePhase(mol?.max_phase) ?? link.mechanismMaxPhase;
      return {
        molId,
        link,
        mol,
        drugName,
        maxPhase: maxPhase ?? 0,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      // Approved drugs first, then Phase 3/2, then by Open Targets disease-target rank
      if (b.maxPhase !== a.maxPhase) return b.maxPhase - a.maxPhase;
      return a.link.targetRank - b.link.targetRank;
    });

  // Select a diverse set of top candidates (at most 2 drugs per target initially, then fill up to maxCandidates)
  const selected: typeof enriched = [];
  const perTargetCount = new Map<string, number>();

  for (const item of enriched) {
    if (selected.length >= maxCandidates) break;
    const sym = item.link.mechanism.targetSymbol;
    const count = perTargetCount.get(sym) ?? 0;
    if (count < 2) {
      selected.push(item);
      perTargetCount.set(sym, count + 1);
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

  const selectedIds = selected.map((s) => s.molId);
  const indicationsMap = await fetchDrugIndicationsBatch(selectedIds);

  const candidates: ChemblCandidateRecord[] = selected.map(({ molId, link, mol, drugName, maxPhase }) => ({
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
    mechanism: link.mechanism,
    knownIndications: indicationsMap.get(molId) ?? [],
  }));

  return {
    candidates,
    targetsQueried: targetsWithUniprot.length,
    targetsWithDrugs,
    warnings,
  };
}
