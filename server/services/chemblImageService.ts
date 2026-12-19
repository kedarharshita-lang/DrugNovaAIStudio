/**
 * On-demand ChEMBL 2D Chemical Structure Image Proxy Service.
 *
 * Fetches 2D SVG/PNG depictions strictly on demand from the fixed ChEMBL REST endpoint:
 *   https://www.ebi.ac.uk/chembl/api/data/image/{chemblId}.svg
 *
 * Security & Reliability:
 * - Strictly validates chemblId against /^CHEMBL\d+$/ before any outbound request.
 * - Never accepts client-supplied URLs and verifies final response host stays on *.ebi.ac.uk.
 * - Enforces a short request timeout, caller AbortSignal propagation, Content-Type
 *   verification (image/svg+xml or image/png), and a strict 512 KB response size cap.
 * - Backed by a bounded in-memory cache so repeated toggles do not re-hit ChEMBL.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';
import {
  ExternalApiError,
  RequestAbortedError,
  throwIfAborted,
} from './httpClient.ts';

export const CHEMBL_ID_REGEX = /^CHEMBL\d+$/;

const MAX_CACHE_SIZE = 150;
const MAX_IMAGE_BYTES = 512 * 1024; // 512 KB ceiling for 2D molecular depictions
const IMAGE_FETCH_TIMEOUT_MS = 6_000;
const SUCCESS_TTL_MS = 30 * 60 * 1000; // 30 minutes
const NOT_FOUND_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ERROR_TTL_MS = 60 * 1000; // 1 minute

type ChemblImagePayload =
  | {
      available: true;
      chemblId: string;
      contentType: 'image/svg+xml; charset=utf-8' | 'image/png';
      data: Buffer;
    }
  | {
      available: false;
      chemblId: string;
      statusCode: 404 | 413 | 502;
      reason: string;
    };

export type ChemblImageResult = ChemblImagePayload & { cached: boolean };

interface CacheEntry {
  result: ChemblImagePayload;
  expiresAt: number;
}

const imageCache = new Map<string, CacheEntry>();

/**
 * Strictly validates a ChEMBL molecule identifier against /^CHEMBL\d+$/.
 */
export function validateChemblId(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 24) {
    return null;
  }
  return CHEMBL_ID_REGEX.test(raw) ? raw : null;
}

function setCache(
  key: string,
  result: ChemblImagePayload,
  ttlMs: number
): void {
  if (imageCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = imageCache.keys().next().value;
    if (oldestKey) {
      imageCache.delete(oldestKey);
    }
  }
  imageCache.set(key, {
    result,
    expiresAt: Date.now() + ttlMs,
  });
}

function normalizeAllowedImageContentType(
  rawHeader: string | null
): 'image/svg+xml; charset=utf-8' | 'image/png' | null {
  if (!rawHeader) return null;
  const mime = rawHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'image/svg+xml') {
    return 'image/svg+xml; charset=utf-8';
  }
  if (mime === 'image/png') {
    return 'image/png';
  }
  return null;
}

function isAllowedEbiUrl(rawUrl: string): boolean {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'www.ebi.ac.uk' || host.endsWith('.ebi.ac.uk');
  } catch {
    return false;
  }
}

async function readResponseBufferBounded(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new ExternalApiError(
        'ChEMBL Image',
        `ChEMBL image exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`,
        { statusCode: 413 }
      );
    }
  }

  if (!response.body) {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      throw new ExternalApiError(
        'ChEMBL Image',
        `ChEMBL image exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`,
        { statusCode: 413 }
      );
    }
    return Buffer.from(arrayBuffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ExternalApiError(
          'ChEMBL Image',
          `ChEMBL image exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`,
          { statusCode: 413 }
        );
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/**
 * Checks whether a returned ChEMBL SVG actually contains a 2D structure rather than
 * an empty canvas or ChEMBL's "No structure available" placeholder graphic.
 */
function isUsableChemblSvg(buffer: Buffer): boolean {
  const text = buffer.toString('utf8');
  if (!/<svg[\s>]/i.test(text)) {
    return false;
  }
  if (/no\s+structure\s+available/i.test(text) || /image\s+not\s+available/i.test(text)) {
    return false;
  }
  return true;
}

/**
 * Fetches a 2D chemical structure SVG/PNG from ChEMBL on demand with bounded caching.
 * Never throws for 404 or upstream outages — returns a structured `{ available: false }` result.
 */
export async function fetchChembl2DStructureImage(
  rawChemblId: string,
  signal?: AbortSignal
): Promise<ChemblImageResult> {
  const chemblId = validateChemblId(rawChemblId);
  if (!chemblId) {
    throw new Error('Invalid ChEMBL ID format. Expected /^CHEMBL\\d+$/.');
  }

  throwIfAborted(signal);

  const cached = imageCache.get(chemblId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.result,
      cached: true,
    } as ChemblImageResult;
  }

  const targetUrl = `${config.apis.chemblBaseUrl}/image/${chemblId}.svg`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);

  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'image/svg+xml, image/png;q=0.9',
        'User-Agent': 'DrugNova/0.1 (Biomedical Repurposing Research Platform)',
      },
      signal: controller.signal,
    });

    if (response.url && !isAllowedEbiUrl(response.url)) {
      const blocked: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: 502,
        reason: 'Upstream redirect outside allowlisted EBI host was rejected.',
      };
      setCache(chemblId, blocked, ERROR_TTL_MS);
      return { ...blocked, cached: false };
    }

    if (!response.ok) {
      const isMissing = response.status === 404 || response.status === 400;
      const unavailable: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: isMissing ? 404 : 502,
        reason: isMissing
          ? `No 2D chemical structure available in ChEMBL for ${chemblId}.`
          : `ChEMBL 2D structure service returned HTTP ${response.status}.`,
      };
      setCache(
        chemblId,
        unavailable,
        isMissing ? NOT_FOUND_TTL_MS : ERROR_TTL_MS
      );
      return { ...unavailable, cached: false };
    }

    const contentType = normalizeAllowedImageContentType(
      response.headers.get('content-type')
    );
    if (!contentType) {
      const unavailable: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: 404,
        reason: `No 2D chemical structure image returned by ChEMBL for ${chemblId}.`,
      };
      setCache(chemblId, unavailable, NOT_FOUND_TTL_MS);
      return { ...unavailable, cached: false };
    }

    const data = await readResponseBufferBounded(response, MAX_IMAGE_BYTES);
    if (data.byteLength === 0) {
      const unavailable: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: 404,
        reason: `ChEMBL returned an empty 2D structure image for ${chemblId}.`,
      };
      setCache(chemblId, unavailable, NOT_FOUND_TTL_MS);
      return { ...unavailable, cached: false };
    }

    if (contentType.startsWith('image/svg+xml') && !isUsableChemblSvg(data)) {
      const unavailable: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: 404,
        reason: `No 2D chemical structure available in ChEMBL for ${chemblId} (e.g., biologic or polymer).`,
      };
      setCache(chemblId, unavailable, NOT_FOUND_TTL_MS);
      return { ...unavailable, cached: false };
    }

    const success: ChemblImagePayload = {
      available: true,
      chemblId,
      contentType,
      data,
    };
    setCache(chemblId, success, SUCCESS_TTL_MS);
    return { ...success, cached: false };
  } catch (error) {
    if (signal?.aborted) {
      throw new RequestAbortedError();
    }
    if (error instanceof ExternalApiError && error.statusCode === 413) {
      const tooLarge: ChemblImagePayload = {
        available: false,
        chemblId,
        statusCode: 413,
        reason: error.message,
      };
      setCache(chemblId, tooLarge, NOT_FOUND_TTL_MS);
      return { ...tooLarge, cached: false };
    }

    logger.warn('chemblImageService', 'ChEMBL 2D structure fetch failed', {
      chemblId,
      error: error instanceof Error ? error.message : String(error),
    });

    const unavailable: ChemblImagePayload = {
      available: false,
      chemblId,
      statusCode: 502,
      reason: 'ChEMBL 2D structure service temporarily unavailable or timed out.',
    };
    setCache(chemblId, unavailable, ERROR_TTL_MS);
    return { ...unavailable, cached: false };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
