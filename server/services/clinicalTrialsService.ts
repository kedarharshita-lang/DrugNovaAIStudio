/**
 * ClinicalTrials.gov API v2 Service (Zero-Auth Additive Enrichment).
 *
 * Queries GET https://clinicaltrials.gov/api/v2/studies?query.cond={diseaseName}&query.intr={drugName}&pageSize=5
 * to verify real-world clinical trial status for each candidate drug in the target disease.
 *
 * Scientific integrity & resilience:
 * - Strictly parses returned protocolSection fields without inventing NCT IDs or phases.
 * - Deduplicates studies by normalized NCT ID and handles empty/null arrays safely.
 * - Never throws unhandled errors into the main 4-stage pipeline; returns an explicit
 *   `status: 'unavailable'` summary when the external API fails or times out.
 */

import type {
  CandidateClinicalTrialsSummary,
  ClinicalTrialStudy,
} from '../../shared/types.ts';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  fetchJsonWithRetry,
  isAbortError,
  throwIfAborted,
} from './httpClient.ts';

interface CtGovStudyPayload {
  protocolSection?: {
    identificationModule?: {
      nctId?: string | null;
      briefTitle?: string | null;
      officialTitle?: string | null;
    } | null;
    statusModule?: {
      overallStatus?: string | null;
      startDateStruct?: {
        date?: string | null;
      } | null;
    } | null;
    designModule?: {
      phases?: Array<string | null> | null;
    } | null;
  } | null;
}

interface CtGovSearchResponse {
  studies?: CtGovStudyPayload[] | null;
}

const ACTIVE_STATUSES = new Set([
  'RECRUITING',
  'ACTIVE_NOT_RECRUITING',
  'ENROLLING_BY_INVITATION',
  'NOT_YET_RECRUITING',
  'AVAILABLE',
]);

const COMPLETED_STATUSES = new Set([
  'COMPLETED',
  'APPROVED_FOR_MARKETING',
]);

const TERMINATED_OR_WITHDRAWN_STATUSES = new Set([
  'TERMINATED',
  'WITHDRAWN',
  'SUSPENDED',
]);

const PHASE_RANK: Record<string, number> = {
  PHASE4: 5,
  PHASE3: 4,
  PHASE2: 3,
  PHASE1: 2,
  EARLY_PHASE1: 1,
  NA: 0,
};

function sanitizeQueryTerm(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
}

function buildSearchUrl(diseaseName: string, drugName: string): string {
  const params = new URLSearchParams({
    cond: diseaseName,
    intr: drugName,
  });
  return `https://clinicaltrials.gov/search?${params.toString()}`;
}

function computeHighestPhase(studies: ClinicalTrialStudy[]): string | null {
  let bestPhase: string | null = null;
  let bestRank = -1;

  for (const study of studies) {
    for (const rawPhase of study.phases) {
      const normalized = rawPhase.trim().toUpperCase();
      const rank = PHASE_RANK[normalized] ?? -1;
      if (rank > bestRank) {
        bestRank = rank;
        bestPhase = normalized;
      }
    }
  }

  return bestPhase;
}

/**
 * Fetches up to 5 ClinicalTrials.gov v2 studies matching a candidate drug + disease pair.
 * Fails gracefully with `status: 'unavailable'` on network timeout or API failure.
 */
export async function fetchCandidateClinicalTrials(
  diseaseName: string,
  drugName: string,
  signal?: AbortSignal
): Promise<CandidateClinicalTrialsSummary> {
  throwIfAborted(signal);
  const cleanDisease = sanitizeQueryTerm(diseaseName);
  const cleanDrug = sanitizeQueryTerm(drugName);
  const searchUrl = buildSearchUrl(cleanDisease, cleanDrug);

  if (!cleanDisease || !cleanDrug) {
    return {
      status: 'unavailable',
      studies: [],
      activeCount: 0,
      completedCount: 0,
      terminatedOrWithdrawnCount: 0,
      highestPhase: null,
      searchUrl,
      note: 'Missing disease or drug query term for ClinicalTrials.gov lookup.',
    };
  }

  const params = new URLSearchParams({
    'query.cond': cleanDisease,
    'query.intr': cleanDrug,
    pageSize: String(config.limits.clinicalTrialsPageSize),
  });
  const url = `${config.apis.clinicalTrialsBaseUrl}/studies?${params.toString()}`;

  try {
    const response = await fetchJsonWithRetry<CtGovSearchResponse>({
      service: 'ClinicalTrials.gov v2',
      url,
      timeoutMs: config.limits.enrichmentTimeoutMs,
      maxRetries: 1,
      signal,
    });

    const rawStudies = Array.isArray(response?.studies) ? response.studies : [];
    const deduped = new Map<string, ClinicalTrialStudy>();

    for (const entry of rawStudies) {
      const protocol = entry?.protocolSection;
      const rawNctId = protocol?.identificationModule?.nctId?.trim().toUpperCase() ?? '';
      if (!/^NCT\d{8}$/.test(rawNctId)) {
        continue;
      }
      if (deduped.has(rawNctId)) {
        continue;
      }

      const briefTitle =
        protocol?.identificationModule?.briefTitle?.trim() ||
        protocol?.identificationModule?.officialTitle?.trim() ||
        `ClinicalTrials.gov study ${rawNctId}`;

      const overallStatus =
        protocol?.statusModule?.overallStatus?.trim().toUpperCase() || 'UNKNOWN';

      const phases = Array.isArray(protocol?.designModule?.phases)
        ? protocol.designModule.phases
            .map((p) => (typeof p === 'string' ? p.trim().toUpperCase() : ''))
            .filter(Boolean)
        : [];

      const startDate = protocol?.statusModule?.startDateStruct?.date?.trim() || null;

      deduped.set(rawNctId, {
        nctId: rawNctId,
        briefTitle,
        overallStatus,
        phases,
        startDate,
        studyUrl: `${config.apis.clinicalTrialsWebBaseUrl}/${encodeURIComponent(rawNctId)}`,
      });
    }

    const studies = Array.from(deduped.values());
    let activeCount = 0;
    let completedCount = 0;
    let terminatedOrWithdrawnCount = 0;

    for (const study of studies) {
      if (ACTIVE_STATUSES.has(study.overallStatus)) {
        activeCount += 1;
      } else if (COMPLETED_STATUSES.has(study.overallStatus)) {
        completedCount += 1;
      } else if (TERMINATED_OR_WITHDRAWN_STATUSES.has(study.overallStatus)) {
        terminatedOrWithdrawnCount += 1;
      }
    }

    return {
      status: 'ok',
      studies,
      activeCount,
      completedCount,
      terminatedOrWithdrawnCount,
      highestPhase: computeHighestPhase(studies),
      searchUrl,
    };
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('clinicalTrialsService', 'ClinicalTrials.gov v2 lookup unavailable', {
      drugName: cleanDrug,
      diseaseName: cleanDisease,
      error: message,
    });
    return {
      status: 'unavailable',
      studies: [],
      activeCount: 0,
      completedCount: 0,
      terminatedOrWithdrawnCount: 0,
      highestPhase: null,
      searchUrl,
      note: 'ClinicalTrials.gov API v2 temporarily unavailable or timed out.',
    };
  }
}
