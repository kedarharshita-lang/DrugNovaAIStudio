/**
 * AlphaFold DB v6 Target Structure Metadata & Allowlisted Structure File Proxy Service.
 *
 * Fetches GET https://alphafold.ebi.ac.uk/api/prediction/{uniprotId} strictly on demand
 * when a user inspects a UniProt-mapped target, backed by a bounded in-memory cache.
 * Also provides an allowlisted server-side structure file proxy (PDB / mmCIF) so the
 * optional collapsed-by-default 3Dmol.js apo preview never fetches raw third-party URLs
 * directly from the browser.
 *
 * 2026 API v6 Schema Compliance:
 * - Uses ONLY current v6 fields: entryId, uniprotAccession, sequenceStart, sequenceEnd,
 *   globalMetricValue, pdbUrl, cifUrl, modelEntityId.
 * - Never references deprecated/removed fields (uniprotStart, uniprotEnd, uniprotSequence,
 *   isReviewed, paeImageUrl).
 *
 * Security:
 * - Strictly validates UniProt accession format and structure format ('pdb' | 'cif').
 * - Derives structure file URLs strictly from verified AlphaFold DB v6 metadata and
 *   validates against https://*.ebi.ac.uk allowlist (never accepts client-supplied URLs).
 * - Enforces a strict 12 MB response size ceiling on proxied structure files.
 */

import type { AlphaFoldStructureMetadata } from '../../shared/types.ts';
import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  ExternalApiError,
  fetchJsonWithRetry,
  fetchTextWithRetry,
  isAbortError,
} from './httpClient.ts';

interface AlphaFoldV6PredictionRecord {
  entryId?: string | null;
  modelEntityId?: string | null;
  uniprotAccession?: string | null;
  sequenceStart?: number | null;
  sequenceEnd?: number | null;
  globalMetricValue?: number | null;
  pdbUrl?: string | null;
  cifUrl?: string | null;
}

interface CacheEntry {
  data: AlphaFoldStructureMetadata;
  expiresAt: number;
}

export type AlphaFoldStructureFormat = 'pdb' | 'cif';

export interface AlphaFoldStructureFileResult {
  uniprotAccession: string;
  entryId: string | null;
  format: AlphaFoldStructureFormat;
  content: string;
  cached: boolean;
}

interface StructureTextCacheEntry {
  result: Omit<AlphaFoldStructureFileResult, 'cached'>;
  expiresAt: number;
}

const UNIPROT_ACCESSION_REGEX =
  /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})(?:-\d{1,3})?$/;

const MAX_CACHE_SIZE = 250;
const MAX_STRUCTURE_TEXT_CACHE_SIZE = 20;
const MAX_STRUCTURE_FILE_BYTES = 12 * 1024 * 1024; // 12 MB ceiling
const STRUCTURE_FETCH_TIMEOUT_MS = 12_000;
const SUCCESS_TTL_MS = 30 * 60 * 1000; // 30 minutes
const NOT_FOUND_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ERROR_TTL_MS = 60 * 1000; // 1 minute for transient outages

const structureCache = new Map<string, CacheEntry>();
const structureTextCache = new Map<string, StructureTextCacheEntry>();

export function normalizeAndValidateUniprotId(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned.length > 16) {
    return null;
  }
  return UNIPROT_ACCESSION_REGEX.test(cleaned) ? cleaned : null;
}

export function normalizeStructureFormat(
  raw: unknown
): AlphaFoldStructureFormat | null {
  if (raw === undefined || raw === null || raw === '') {
    return 'pdb';
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'pdb' || normalized === 'cif') {
    return normalized;
  }
  return null;
}

function sanitizeDownloadUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'alphafold.ebi.ac.uk' && !host.endsWith('.ebi.ac.uk')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseOptionalFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function setCache(key: string, data: AlphaFoldStructureMetadata, ttlMs: number): void {
  if (structureCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = structureCache.keys().next().value;
    if (oldestKey) {
      structureCache.delete(oldestKey);
    }
  }
  structureCache.set(key, {
    data,
    expiresAt: Date.now() + ttlMs,
  });
}

function setStructureTextCache(
  key: string,
  result: Omit<AlphaFoldStructureFileResult, 'cached'>,
  ttlMs: number
): void {
  if (structureTextCache.size >= MAX_STRUCTURE_TEXT_CACHE_SIZE) {
    const oldestKey = structureTextCache.keys().next().value;
    if (oldestKey) {
      structureTextCache.delete(oldestKey);
    }
  }
  structureTextCache.set(key, {
    result,
    expiresAt: Date.now() + ttlMs,
  });
}

/**
 * Fetches AlphaFold DB v6 metadata for a single validated UniProt accession on demand.
 * Never throws for 404 or upstream timeouts — returns an explicit `{ available: false }` object.
 */
export async function fetchAlphaFoldStructureMetadata(
  rawUniprotId: string,
  signal?: AbortSignal
): Promise<AlphaFoldStructureMetadata> {
  const uniprotId = normalizeAndValidateUniprotId(rawUniprotId);
  if (!uniprotId) {
    throw new Error('Invalid UniProt accession format.');
  }

  const entryUrl = `${config.apis.alphafoldWebBaseUrl}/${encodeURIComponent(uniprotId)}`;
  const cached = structureCache.get(uniprotId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.data,
      cached: true,
    };
  }

  const url = `${config.apis.alphafoldBaseUrl}/${encodeURIComponent(uniprotId)}`;

  try {
    const payload = await fetchJsonWithRetry<
      AlphaFoldV6PredictionRecord[] | AlphaFoldV6PredictionRecord
    >({
      service: 'AlphaFold DB v6',
      url,
      timeoutMs: config.limits.enrichmentTimeoutMs,
      maxRetries: 1,
      signal,
    });

    const records = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object'
        ? [payload]
        : [];

    const primary =
      records.find(
        (rec) =>
          rec?.uniprotAccession?.trim().toUpperCase() === uniprotId ||
          Boolean(rec?.entryId)
      ) ?? records[0];

    if (!primary || (!primary.entryId && !primary.modelEntityId && !primary.uniprotAccession)) {
      const unavailable: AlphaFoldStructureMetadata = {
        available: false,
        uniprotAccession: uniprotId,
        entryId: null,
        modelEntityId: null,
        sequenceStart: null,
        sequenceEnd: null,
        globalMetricValue: null,
        pdbUrl: null,
        cifUrl: null,
        entryUrl,
        unavailableReason: `No AlphaFold DB v6 structure record returned for ${uniprotId}.`,
      };
      setCache(uniprotId, unavailable, NOT_FOUND_TTL_MS);
      return unavailable;
    }

    const resolvedAccession =
      primary.uniprotAccession?.trim().toUpperCase() || uniprotId;

    const result: AlphaFoldStructureMetadata = {
      available: true,
      uniprotAccession: resolvedAccession,
      entryId: primary.entryId?.trim() || null,
      modelEntityId: primary.modelEntityId?.trim() || null,
      sequenceStart: parseOptionalFiniteNumber(primary.sequenceStart),
      sequenceEnd: parseOptionalFiniteNumber(primary.sequenceEnd),
      globalMetricValue: parseOptionalFiniteNumber(primary.globalMetricValue),
      pdbUrl: sanitizeDownloadUrl(primary.pdbUrl),
      cifUrl: sanitizeDownloadUrl(primary.cifUrl),
      entryUrl: `${config.apis.alphafoldWebBaseUrl}/${encodeURIComponent(resolvedAccession)}`,
      cached: false,
    };

    setCache(uniprotId, result, SUCCESS_TTL_MS);
    return result;
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    const isNotFound = error instanceof ExternalApiError && error.statusCode === 404;
    const reason = isNotFound
      ? `No AlphaFold DB v6 predicted structure found for UniProt ${uniprotId} (HTTP 404).`
      : 'AlphaFold DB v6 API temporarily unavailable or timed out.';

    logger.warn('alphafoldService', 'AlphaFold DB v6 lookup unavailable', {
      uniprotId,
      isNotFound,
      error: error instanceof Error ? error.message : String(error),
    });

    const unavailable: AlphaFoldStructureMetadata = {
      available: false,
      uniprotAccession: uniprotId,
      entryId: null,
      modelEntityId: null,
      sequenceStart: null,
      sequenceEnd: null,
      globalMetricValue: null,
      pdbUrl: null,
      cifUrl: null,
      entryUrl,
      cached: false,
      unavailableReason: reason,
    };

    setCache(uniprotId, unavailable, isNotFound ? NOT_FOUND_TTL_MS : ERROR_TTL_MS);
    return unavailable;
  }
}

/**
 * Fetches verified AlphaFold PDB or mmCIF structure coordinates via the allowlisted
 * EBI HTTPS host derived strictly from verified AlphaFold DB v6 metadata.
 */
export async function fetchAlphaFoldStructureFile(
  rawUniprotId: string,
  preferredFormat: AlphaFoldStructureFormat = 'pdb',
  signal?: AbortSignal
): Promise<AlphaFoldStructureFileResult | null> {
  const uniprotId = normalizeAndValidateUniprotId(rawUniprotId);
  if (!uniprotId) {
    throw new Error('Invalid UniProt accession format.');
  }

  const metadata = await fetchAlphaFoldStructureMetadata(uniprotId, signal);
  if (!metadata.available) {
    return null;
  }

  // Pick verified allowlisted URL strictly from metadata (fallback to alternate format if needed)
  let selectedFormat: AlphaFoldStructureFormat = preferredFormat;
  let targetUrl =
    preferredFormat === 'pdb' ? metadata.pdbUrl : metadata.cifUrl;

  if (!targetUrl) {
    selectedFormat = preferredFormat === 'pdb' ? 'cif' : 'pdb';
    targetUrl =
      selectedFormat === 'pdb' ? metadata.pdbUrl : metadata.cifUrl;
  }

  const verifiedUrl = sanitizeDownloadUrl(targetUrl);
  if (!verifiedUrl) {
    return null;
  }

  const cacheKey = `${metadata.uniprotAccession}:${selectedFormat}`;
  const cached = structureTextCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.result,
      cached: true,
    };
  }

  const content = await fetchTextWithRetry({
    service: 'AlphaFold DB v6 Structure File',
    url: verifiedUrl,
    headers: {
      Accept: 'text/plain, chemical/x-pdb, chemical/x-mmcif;q=0.9',
    },
    timeoutMs: STRUCTURE_FETCH_TIMEOUT_MS,
    maxRetries: 1,
    maxBytes: MAX_STRUCTURE_FILE_BYTES,
    signal,
  });

  if (!content.trim()) {
    throw new ExternalApiError(
      'AlphaFold DB v6 Structure File',
      'AlphaFold DB returned an empty structure coordinate file.'
    );
  }

  const result: Omit<AlphaFoldStructureFileResult, 'cached'> = {
    uniprotAccession: metadata.uniprotAccession,
    entryId: metadata.entryId,
    format: selectedFormat,
    content,
  };

  setStructureTextCache(cacheKey, result, SUCCESS_TTL_MS);

  return {
    ...result,
    cached: false,
  };
}
