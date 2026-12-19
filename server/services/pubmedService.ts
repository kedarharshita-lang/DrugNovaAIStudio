/**
 * NCBI PubMed E-utilities service.
 *
 * Retrieves real scientific literature references (PMIDs, titles, authors, journals,
 * publication years, DOIs, direct PubMed URLs, and batched XML abstracts/publication
 * types via efetch.fcgi) with strict NCBI rate-limit pacing.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  fetchJsonWithRetry,
  fetchTextWithRetry,
  isAbortError,
  sleepWithAbort,
  throwIfAborted,
} from './httpClient.ts';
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

async function waitForRateLimit(signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  const now = Date.now();
  const elapsed = now - lastPubmedRequestAt;
  const delayNeeded = config.limits.pubmedRequestDelayMs - elapsed;
  if (delayNeeded > 0) {
    await sleepWithAbort(delayNeeded, signal);
  }
  lastPubmedRequestAt = Date.now();
}

function buildEutilsParams(
  extra: Record<string, string>,
  retmode: 'json' | 'xml' = 'json'
): string {
  const params = new URLSearchParams({
    db: 'pubmed',
    retmode,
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

function extractPublicationYear(pubDate: string): string {
  const match = pubDate.match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : 'Unknown';
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10))
    );
}

function stripXmlTags(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PubmedAbstractMetadata {
  abstractText: string | null;
  publicationTypes: string[];
}

/**
 * Parses PubMed efetch XML into a map of PMID -> { abstractText, publicationTypes }.
 */
function parsePubmedEfetchXml(xml: string): Map<string, PubmedAbstractMetadata> {
  const map = new Map<string, PubmedAbstractMetadata>();
  const articleRegex = /<PubmedArticle>([\s\S]*?)<\/PubmedArticle>/g;
  let articleMatch: RegExpExecArray | null;

  while ((articleMatch = articleRegex.exec(xml)) !== null) {
    const block = articleMatch[1];

    // Match the primary MedlineCitation PMID (avoiding ReferenceList PMIDs)
    const citationMatch = block.match(
      /<MedlineCitation\b[^>]*>[\s\S]*?<PMID[^>]*>(\d+)<\/PMID>/
    );
    const pmid = citationMatch?.[1];
    if (!pmid) continue;

    // Extract structured or unstructured abstract sections
    let abstractText: string | null = null;
    const abstractSectionMatch = block.match(/<Abstract>([\s\S]*?)<\/Abstract>/);
    if (abstractSectionMatch) {
      const abstractParts: string[] = [];
      const textRegex =
        /<AbstractText(?:\s+[^>]*?Label="([^"]+)")?[^>]*>([\s\S]*?)<\/AbstractText>/g;
      let partMatch: RegExpExecArray | null;
      while ((partMatch = textRegex.exec(abstractSectionMatch[1])) !== null) {
        const label = partMatch[1]?.trim();
        const body = stripXmlTags(partMatch[2] || '');
        if (!body) continue;
        abstractParts.push(label ? `${label}: ${body}` : body);
      }
      if (abstractParts.length > 0) {
        const joined = abstractParts.join(' ').trim();
        abstractText = joined.length > 1800 ? `${joined.slice(0, 1800)}…` : joined;
      }
    }

    // Extract publication types (e.g., Randomized Controlled Trial, Review, Case Reports)
    const publicationTypes: string[] = [];
    const pubTypeListMatch = block.match(
      /<PublicationTypeList>([\s\S]*?)<\/PublicationTypeList>/
    );
    if (pubTypeListMatch) {
      const pubTypeRegex = /<PublicationType[^>]*>([\s\S]*?)<\/PublicationType>/g;
      let ptMatch: RegExpExecArray | null;
      while ((ptMatch = pubTypeRegex.exec(pubTypeListMatch[1])) !== null) {
        const cleanType = stripXmlTags(ptMatch[1] || '');
        if (cleanType && !publicationTypes.includes(cleanType)) {
          publicationTypes.push(cleanType);
        }
      }
    }

    map.set(pmid, { abstractText, publicationTypes });
  }

  return map;
}

/**
 * Fetches abstracts and publication types in a single batched efetch.fcgi XML
 * request across all retrieved PMIDs to minimize NCBI traffic and latency.
 */
export async function fetchPubMedAbstractsByPmids(
  pmids: string[],
  signal?: AbortSignal
): Promise<Map<string, PubmedAbstractMetadata>> {
  const uniquePmids = Array.from(
    new Set(pmids.filter((id) => /^\d+$/.test(id.trim())))
  );
  const resultMap = new Map<string, PubmedAbstractMetadata>();
  if (uniquePmids.length === 0) return resultMap;

  const batchSize = 40;
  for (let i = 0; i < uniquePmids.length; i += batchSize) {
    throwIfAborted(signal);
    const batch = uniquePmids.slice(i, i + batchSize);
    try {
      await waitForRateLimit(signal);
      const efetchUrl = `${config.apis.pubmedBaseUrl}/efetch.fcgi?${buildEutilsParams(
        { id: batch.join(',') },
        'xml'
      )}`;
      const xml = await fetchTextWithRetry({
        service: 'PubMed',
        url: efetchUrl,
        signal,
      });
      const parsed = parsePubmedEfetchXml(xml);
      for (const [pmid, meta] of parsed.entries()) {
        resultMap.set(pmid, meta);
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw err;
      }
      logger.warn('pubmedService', 'Batched PubMed efetch abstract retrieval failed', {
        batchCount: batch.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return resultMap;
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
  signal?: AbortSignal;
}): Promise<PubmedLiteratureResult> {
  const { signal } = params;
  throwIfAborted(signal);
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

  await waitForRateLimit(signal);
  const esearchUrl = `${config.apis.pubmedBaseUrl}/esearch.fcgi?${buildEutilsParams({
    term: directQuery,
    retmax: String(maxRefs),
    sort: 'relevance',
  })}`;

  const searchData = await fetchJsonWithRetry<ESearchResponse>({
    service: 'PubMed',
    url: esearchUrl,
    signal,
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
      await waitForRateLimit(signal);
      const targetSearchUrl = `${config.apis.pubmedBaseUrl}/esearch.fcgi?${buildEutilsParams({
        term: targetQuery,
        retmax: String(Math.min(2, maxRefs)),
        sort: 'relevance',
      })}`;
      const targetData = await fetchJsonWithRetry<ESearchResponse>({
        service: 'PubMed',
        url: targetSearchUrl,
        signal,
      });
      const targetPmids = (targetData.esearchresult?.idlist ?? []).filter((id) => /^\d+$/.test(id));
      if (targetPmids.length > 0) {
        pmids = targetPmids;
        queryScope = 'target_and_disease';
        queryUsed = targetQuery;
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw err;
      }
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

  await waitForRateLimit(signal);
  const esummaryUrl = `${config.apis.pubmedBaseUrl}/esummary.fcgi?${buildEutilsParams({
    id: pmids.join(','),
  })}`;

  const summaryData = await fetchJsonWithRetry<ESummaryResponse>({
    service: 'PubMed',
    url: esummaryUrl,
    signal,
  });

  const retrievedReferences: LiteratureReference[] = [];
  for (const pmid of pmids) {
    const record = summaryData.result?.[pmid];
    if (!record || Array.isArray(record)) continue;

    const doiEntry = record.articleids?.find((a) => a.idtype === 'doi');
    const pubDate = record.pubdate || 'Date unavailable';
    retrievedReferences.push({
      pmid,
      title: (record.title || 'Untitled PubMed record').replace(/\s+/g, ' ').trim(),
      authors: (record.authors ?? []).slice(0, 4).map((a) => a.name),
      journal: record.source || 'Unknown Journal',
      pubDate,
      year: extractPublicationYear(pubDate),
      doi: doiEntry?.value ?? null,
      pubmedUrl: `${config.apis.pubmedWebBaseUrl}/${encodeURIComponent(pmid)}/`,
      queryScope,
      abstractText: null,
      publicationTypes: [],
    });
  }

  return {
    totalDrugDiseaseHits: totalHits,
    retrievedReferences,
    pubmedSearchUrl,
    queryUsed,
  };
}
