/**
 * NCBI PubMed E-utilities service.
 *
 * Retrieves real scientific literature references (PMIDs, titles, authors, journals,
 * publication dates, DOIs, and direct PubMed URLs) with rate-limit pacing.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import { fetchJsonWithRetry } from './httpClient.ts';
import type { LiteratureReference } from '../../shared/types.ts';

interface ESearchResponse {
  esearchresult?: {
    count?: string;
    idlist?: string[];
    querytranslation?: string;
  };
}

interface ESummaryArticle {
  uid: string;
  title?: string;
  source?: string;
  pubdate?: string;
  authors?: Array<{ name: string }>;
  articleids?: Array<{ idtype: string; value: string }>;
}

interface ESummaryResponse {
  result?: {
    uids?: string[];
    [pmid: string]: ESummaryArticle | string[] | undefined;
  };
}

let lastPubmedRequestAt = 0;

async function waitForRateLimit(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastPubmedRequestAt;
  const delayNeeded = config.limits.pubmedRequestDelayMs - elapsed;
  if (delayNeeded > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayNeeded));
  }
  lastPubmedRequestAt = Date.now();
}

function buildEutilsParams(extra: Record<string, string>): string {
  const params = new URLSearchParams({
    db: 'pubmed',
    retmode: 'json',
    tool: config.apis.pubmedToolName,
    ...extra,
  });
  if (config.apis.ncbiApiKey) {
    params.set('api_key', config.apis.ncbiApiKey);
  }
  return params.toString();
}

function sanitizeSearchTerm(term: string): string {
  return term.replace(/["<>\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface PubmedLiteratureResult {
  totalDrugDiseaseHits: number;
  retrievedReferences: LiteratureReference[];
  pubmedSearchUrl: string;
  queryUsed: string;
}

/**
 * Searches PubMed for literature directly linking a candidate drug to the selected disease.
 * If no direct drug+disease hits exist, optionally checks target+disease literature while
 * clearly labeling queryScope so target-only papers are never mistaken for drug efficacy proof.
 */
export async function searchCandidateLiterature(params: {
  drugName: string;
  targetSymbol: string;
  diseaseName: string;
  alternateDiseaseName?: string;
  maxRefs?: number;
}): Promise<PubmedLiteratureResult> {
  const maxRefs = params.maxRefs ?? config.limits.pubmedMaxRefsPerCandidate;
  const cleanDrug = sanitizeSearchTerm(params.drugName);
  const cleanDisease = sanitizeSearchTerm(params.diseaseName);
  const cleanAltDisease = params.alternateDiseaseName
    ? sanitizeSearchTerm(params.alternateDiseaseName)
    : '';

  const diseaseClause =
    cleanAltDisease && cleanAltDisease.toLowerCase() !== cleanDisease.toLowerCase()
      ? `("${cleanDisease}"[Title/Abstract] OR "${cleanAltDisease}"[Title/Abstract])`
      : `"${cleanDisease}"[Title/Abstract]`;

  const directQuery = `"${cleanDrug}"[Title/Abstract] AND ${diseaseClause}`;
  const pubmedSearchUrl = `${config.apis.pubmedWebBaseUrl}/?term=${encodeURIComponent(directQuery)}`;

  await waitForRateLimit();
  const esearchUrl = `${config.apis.pubmedBaseUrl}/esearch.fcgi?${buildEutilsParams({
    term: directQuery,
    retmax: String(maxRefs),
    sort: 'relevance',
  })}`;

  const searchData = await fetchJsonWithRetry<ESearchResponse>({
    service: 'PubMed',
    url: esearchUrl,
  });

  const totalHits = Number(searchData.esearchresult?.count || '0');
  let pmids = (searchData.esearchresult?.idlist ?? []).filter((id) => /^\d+$/.test(id));
  let queryScope: 'drug_and_disease' | 'target_and_disease' = 'drug_and_disease';
  let queryUsed = directQuery;

  // If no direct drug+disease literature exists, search target+disease biological literature
  // and explicitly label those citations as target_and_disease context only.
  if (pmids.length === 0 && params.targetSymbol) {
    const cleanTarget = sanitizeSearchTerm(params.targetSymbol);
    const targetQuery = `"${cleanTarget}"[Title/Abstract] AND ${diseaseClause}`;
    try {
      await waitForRateLimit();
      const targetSearchUrl = `${config.apis.pubmedBaseUrl}/esearch.fcgi?${buildEutilsParams({
        term: targetQuery,
        retmax: String(Math.min(2, maxRefs)),
        sort: 'relevance',
      })}`;
      const targetData = await fetchJsonWithRetry<ESearchResponse>({
        service: 'PubMed',
        url: targetSearchUrl,
      });
      const targetPmids = (targetData.esearchresult?.idlist ?? []).filter((id) => /^\d+$/.test(id));
      if (targetPmids.length > 0) {
        pmids = targetPmids;
        queryScope = 'target_and_disease';
        queryUsed = targetQuery;
      }
    } catch (err) {
      logger.warn('pubmedService', 'Fallback target+disease PubMed lookup failed', {
        targetSymbol: params.targetSymbol,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (pmids.length === 0) {
    return {
      totalDrugDiseaseHits: totalHits,
      retrievedReferences: [],
      pubmedSearchUrl,
      queryUsed: directQuery,
    };
  }

  await waitForRateLimit();
  const esummaryUrl = `${config.apis.pubmedBaseUrl}/esummary.fcgi?${buildEutilsParams({
    id: pmids.join(','),
  })}`;

  const summaryData = await fetchJsonWithRetry<ESummaryResponse>({
    service: 'PubMed',
    url: esummaryUrl,
  });

  const retrievedReferences: LiteratureReference[] = [];
  for (const pmid of pmids) {
    const record = summaryData.result?.[pmid];
    if (!record || Array.isArray(record)) continue;

    const doiEntry = record.articleids?.find((a) => a.idtype === 'doi');
    retrievedReferences.push({
      pmid,
      title: (record.title || 'Untitled PubMed record').replace(/\s+/g, ' ').trim(),
      authors: (record.authors ?? []).slice(0, 4).map((a) => a.name),
      journal: record.source || 'Unknown Journal',
      pubDate: record.pubdate || 'Date unavailable',
      doi: doiEntry?.value ?? null,
      pubmedUrl: `${config.apis.pubmedWebBaseUrl}/${encodeURIComponent(pmid)}/`,
      queryScope,
    });
  }

  return {
    totalDrugDiseaseHits: totalHits,
    retrievedReferences,
    pubmedSearchUrl,
    queryUsed,
  };
}
