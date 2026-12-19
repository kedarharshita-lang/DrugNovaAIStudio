/**
 * Reactome AnalysisService Pathway Enrichment Service (Zero-Auth Additive Enrichment).
 *
 * Submits the current run's top target gene symbols / UniProt IDs as plain text
 * (one identifier per line) to:
 *   POST https://reactome.org/AnalysisService/identifiers/projection?pageSize=10
 *
 * Extracts statistically over-represented pathways (stId, name, entities.found,
 * entities.total, entities.pValue, entities.fdr) and degrades gracefully if Reactome
 * times out or returns an error.
 */

import type {
  BiologicalTarget,
  ReactomeEnrichedPathway,
  ReactomeEnrichmentSummary,
} from '../../shared/types.ts';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  fetchJsonWithRetry,
  isAbortError,
  throwIfAborted,
} from './httpClient.ts';

interface ReactomePathwayRow {
  stId?: string | null;
  name?: string | null;
  entities?: {
    found?: number | null;
    total?: number | null;
    pValue?: number | null;
    fdr?: number | null;
  } | null;
}

interface ReactomeAnalysisResponse {
  pathways?: ReactomePathwayRow[] | null;
}

function parseOptionalNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function extractTargetIdentifiers(targets: BiologicalTarget[]): string[] {
  const seen = new Set<string>();
  const identifiers: string[] = [];

  for (const target of targets) {
    // Prefer canonical gene symbol (and also include UniProt ID if symbol is missing)
    const symbol = target.approvedSymbol?.trim();
    const uniprot = target.uniprotId?.trim();
    const candidateId = symbol || uniprot || '';
    if (candidateId && !seen.has(candidateId.toUpperCase())) {
      seen.add(candidateId.toUpperCase());
      identifiers.push(candidateId);
    }
  }

  return identifiers.slice(0, 25);
}

/**
 * Runs Reactome identifier over-representation projection on the retrieved target list.
 * Fails gracefully without blocking Stage 2 if Reactome is unavailable.
 */
export async function fetchReactomePathwayEnrichment(
  targets: BiologicalTarget[],
  signal?: AbortSignal
): Promise<{
  enrichment: ReactomeEnrichmentSummary;
  durationMs: number;
  endpoint: string;
}> {
  throwIfAborted(signal);
  const startedAt = Date.now();
  const endpoint = `${config.apis.reactomeAnalysisUrl}?pageSize=${config.limits.reactomePageSize}`;
  const identifiers = extractTargetIdentifiers(targets);

  if (identifiers.length === 0) {
    return {
      enrichment: {
        status: 'unavailable',
        submittedIdentifiersCount: 0,
        pathways: [],
        note: 'No target gene symbols or UniProt accessions available to submit to Reactome.',
      },
      durationMs: Date.now() - startedAt,
      endpoint,
    };
  }

  try {
    const payload = await fetchJsonWithRetry<ReactomeAnalysisResponse>({
      service: 'Reactome AnalysisService',
      url: endpoint,
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        Accept: 'application/json',
      },
      body: identifiers.join('\n'),
      timeoutMs: config.limits.enrichmentTimeoutMs,
      maxRetries: 1,
      signal,
    });

    const rawPathways = Array.isArray(payload?.pathways) ? payload.pathways : [];
    const seenStIds = new Set<string>();
    const pathways: ReactomeEnrichedPathway[] = [];

    for (const row of rawPathways) {
      const stId = row?.stId?.trim();
      const name = row?.name?.trim();
      if (!stId || !name || seenStIds.has(stId)) {
        continue;
      }
      seenStIds.add(stId);

      const found =
        typeof row?.entities?.found === 'number' && Number.isFinite(row.entities.found)
          ? row.entities.found
          : 0;
      const total =
        typeof row?.entities?.total === 'number' && Number.isFinite(row.entities.total)
          ? row.entities.total
          : 0;

      pathways.push({
        stId,
        name,
        found,
        total,
        pValue: parseOptionalNumber(row?.entities?.pValue),
        fdr: parseOptionalNumber(row?.entities?.fdr),
        reactomeUrl: `${config.apis.reactomeWebBaseUrl}/${encodeURIComponent(stId)}`,
      });

      if (pathways.length >= config.limits.reactomePageSize) {
        break;
      }
    }

    return {
      enrichment: {
        status: 'ok',
        submittedIdentifiersCount: identifiers.length,
        pathways,
      },
      durationMs: Date.now() - startedAt,
      endpoint,
    };
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('reactomeService', 'Reactome pathway enrichment unavailable', {
      identifierCount: identifiers.length,
      error: message,
    });

    return {
      enrichment: {
        status: 'unavailable',
        submittedIdentifiersCount: identifiers.length,
        pathways: [],
        note: 'Reactome AnalysisService temporarily unavailable or timed out.',
      },
      durationMs: Date.now() - startedAt,
      endpoint,
    };
  }
}
