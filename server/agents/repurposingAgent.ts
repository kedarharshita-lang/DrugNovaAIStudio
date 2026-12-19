/**
 * Repurposing Agent (Workflow Stage 3).
 *
 * Queries the ChEMBL REST API to map disease-associated biological targets to
 * established drug-target mechanisms of action, molecule profiles, and known
 * clinical indications.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  fetchDrugCandidatesForTargets,
  type ChemblCandidateRecord,
} from '../services/chemblService.ts';
import { throwIfAborted } from '../services/httpClient.ts';
import type { BiologicalTarget, DataSourceAudit } from '../../shared/types.ts';

export interface RepurposingAgentInput {
  targets: BiologicalTarget[];
  maxCandidates: number;
  signal?: AbortSignal;
}

export interface RepurposingAgentOutput {
  candidates: ChemblCandidateRecord[];
  targetsQueried: number;
  targetsWithDrugs: number;
  totalEdgesPreserved: number;
  audit: DataSourceAudit;
  warnings: string[];
}

export async function runRepurposingAgent(
  input: RepurposingAgentInput
): Promise<RepurposingAgentOutput> {
  throwIfAborted(input.signal);
  const started = Date.now();
  logger.info('repurposingAgent', 'Querying ChEMBL for target-linked drugs', {
    targetCount: input.targets.length,
    maxCandidates: input.maxCandidates,
  });

  if (input.targets.length === 0) {
    return {
      candidates: [],
      targetsQueried: 0,
      targetsWithDrugs: 0,
      totalEdgesPreserved: 0,
      warnings: ['No disease targets were available to query in ChEMBL.'],
      audit: {
        source: 'ChEMBL',
        status: 'partial',
        endpoint: config.apis.chemblBaseUrl,
        recordsRetrieved: 0,
        durationMs: Date.now() - started,
        note: 'Skipped ChEMBL mechanism lookup because Open Targets returned zero targets.',
      },
    };
  }

  const result = await fetchDrugCandidatesForTargets(
    input.targets,
    input.maxCandidates,
    input.signal
  );
  throwIfAborted(input.signal);
  const durationMs = Date.now() - started;

  const audit: DataSourceAudit = {
    source: 'ChEMBL',
    status: result.warnings.length > 0 && result.candidates.length === 0 ? 'unavailable' : result.warnings.length > 0 ? 'partial' : 'ok',
    endpoint: config.apis.chemblBaseUrl,
    recordsRetrieved: result.totalEdgesPreserved,
    durationMs,
    note: `Queried ${result.targetsQueried} UniProt-mapped targets; found established drug mechanisms on ${result.targetsWithDrugs} targets and preserved ${result.totalEdgesPreserved} deduplicated drug–target edges across ${result.candidates.length} named compounds.`,
  };

  return {
    candidates: result.candidates,
    targetsQueried: result.targetsQueried,
    targetsWithDrugs: result.targetsWithDrugs,
    totalEdgesPreserved: result.totalEdgesPreserved,
    audit,
    warnings: result.warnings,
  };
}
