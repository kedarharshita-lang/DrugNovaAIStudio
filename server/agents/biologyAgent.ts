/**
 * Biology Agent (Workflow Stage 2).
 *
 * Queries the Open Targets Platform GraphQL API to verify the selected disease
 * ontology profile and retrieve associated human genes, UniProt mappings,
 * evidence datatypes, and Reactome pathways.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { throwIfAborted } from '../services/httpClient.ts';
import { fetchDiseaseAndTargets } from '../services/openTargetsService.ts';
import { fetchReactomePathwayEnrichment } from '../services/reactomeService.ts';
import type {
  BiologicalTarget,
  DataSourceAudit,
  DiseaseProfile,
  ReactomeEnrichmentSummary,
} from '../../shared/types.ts';

export interface BiologyAgentInput {
  diseaseName: string;
  diseaseId?: string;
  efoId?: string;
  mondoId?: string;
  maxTargets: number;
  signal?: AbortSignal;
}

export interface BiologyAgentOutput {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  reactomeEnrichment: ReactomeEnrichmentSummary;
  audit: DataSourceAudit;
  reactomeAudit: DataSourceAudit;
  warnings: string[];
}

export async function runBiologyAgent(
  input: BiologyAgentInput
): Promise<BiologyAgentOutput> {
  throwIfAborted(input.signal);
  const started = Date.now();
  logger.info('biologyAgent', 'Retrieving disease targets from Open Targets', {
    diseaseName: input.diseaseName,
    diseaseId: input.diseaseId,
    efoId: input.efoId,
    mondoId: input.mondoId,
    maxTargets: input.maxTargets,
  });

  const result = await fetchDiseaseAndTargets({
    diseaseName: input.diseaseName,
    diseaseId: input.diseaseId,
    efoId: input.efoId,
    mondoId: input.mondoId,
    maxTargets: input.maxTargets,
    signal: input.signal,
  });
  throwIfAborted(input.signal);

  const durationMs = Date.now() - started;
  const uniprotMapped = result.targets.filter((t) => Boolean(t.uniprotId)).length;

  const crossRefSummary =
    result.disease.ontologyResolution.crossRefs.length > 0
      ? ` Cross-referenced ${result.disease.ontologyResolution.crossRefs
          .map((r) => `${r.id} (${r.associationCount.toLocaleString()})`)
          .join(', ')}.`
      : '';

  const audit: DataSourceAudit = {
    source: 'Open Targets',
    status: result.targets.length > 0 ? 'ok' : 'partial',
    endpoint: config.apis.openTargetsGraphqlUrl,
    recordsRetrieved: result.targets.length,
    durationMs,
    note: `${result.disease.ontologyResolution.selectionReason}${crossRefSummary} Retrieved top ${result.targets.length} targets (${uniprotMapped} mapped to UniProt protein IDs).`,
  };

  // Additive non-blocking Reactome pathway over-representation enrichment
  const reactomeResult = await fetchReactomePathwayEnrichment(
    result.targets,
    input.signal
  );
  throwIfAborted(input.signal);
  const reactomeAudit: DataSourceAudit = {
    source: 'Reactome AnalysisService',
    status: reactomeResult.enrichment.status === 'ok' ? 'ok' : 'unavailable',
    endpoint: reactomeResult.endpoint,
    recordsRetrieved: reactomeResult.enrichment.pathways.length,
    durationMs: reactomeResult.durationMs,
    note:
      reactomeResult.enrichment.status === 'ok'
        ? `Submitted ${reactomeResult.enrichment.submittedIdentifiersCount} target identifiers; retrieved ${reactomeResult.enrichment.pathways.length} statistically over-represented Reactome pathways.`
        : reactomeResult.enrichment.note ||
          'Reactome AnalysisService unavailable during Stage 2 enrichment.',
  };

  return {
    disease: result.disease,
    targets: result.targets,
    reactomeEnrichment: reactomeResult.enrichment,
    audit,
    reactomeAudit,
    warnings: result.warnings,
  };
}
