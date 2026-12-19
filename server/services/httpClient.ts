/**
 * Resilient HTTP client for external biomedical APIs.
 *
 * Enforces request timeouts via AbortController, bounded exponential backoff
 * retries on transient network / 429 / 5xx errors, and typed error reporting.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';

export class ExternalApiError extends Error {
  public readonly service: string;
  public readonly statusCode: number | null;
  public readonly isTimeout: boolean;

  constructor(
    service: string,
    message: string,
    options?: { statusCode?: number | null; isTimeout?: boolean; cause?: unknown }
  ) {
    super(message);
    this.name = 'ExternalApiError';
    this.service = service;
    this.statusCode = options?.statusCode ?? null;
    this.isTimeout = options?.isTimeout ?? false;
    if (options?.cause) {
      this.cause = options.cause;
    }
  }
}

interface FetchJsonOptions {
  service: string;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export async function fetchJsonWithRetry<T>(options: FetchJsonOptions): Promise<T> {
  const timeoutMs = options.timeoutMs ?? config.limits.httpTimeoutMs;
  const maxRetries = options.maxRetries ?? config.limits.httpMaxRetries;

  let lastError: ExternalApiError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(options.url, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DrugNova/0.1 (Biomedical Repurposing Research Platform)',
          ...(options.headers ?? {}),
        },
        body: options.body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyPreview = (await response.text().catch(() => '')).slice(0, 240);
        const err = new ExternalApiError(
          options.service,
          `${options.service} returned HTTP ${response.status}: ${bodyPreview || response.statusText}`,
          { statusCode: response.status }
        );

        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          lastError = err;
          const backoffMs = 450 * Math.pow(2, attempt);
          logger.warn('httpClient', `Retrying ${options.service} after HTTP ${response.status}`, {
            attempt: attempt + 1,
            backoffMs,
          });
          await sleep(backoffMs);
          continue;
        }

        throw err;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('json') && !contentType.includes('text/plain')) {
        const rawText = await response.text();
        try {
          return JSON.parse(rawText) as T;
        } catch (parseErr) {
          throw new ExternalApiError(
            options.service,
            `${options.service} returned non-JSON response (${contentType})`,
            { statusCode: response.status, cause: parseErr }
          );
        }
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof ExternalApiError) {
        throw error;
      }

      const isAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));

      lastError = new ExternalApiError(
        options.service,
        isAbort
          ? `${options.service} request timed out after ${timeoutMs}ms`
          : `${options.service} network request failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
        { isTimeout: isAbort, cause: error }
      );

      if (attempt < maxRetries) {
        const backoffMs = 450 * Math.pow(2, attempt);
        logger.warn('httpClient', `Retrying ${options.service} after transport error`, {
          attempt: attempt + 1,
          isTimeout: isAbort,
          backoffMs,
        });
        await sleep(backoffMs);
        continue;
      }

      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new ExternalApiError(options.service, `${options.service} request failed`);
}

export async function fetchTextWithRetry(options: FetchJsonOptions): Promise<string> {
  const timeoutMs = options.timeoutMs ?? config.limits.httpTimeoutMs;
  const maxRetries = options.maxRetries ?? config.limits.httpMaxRetries;

  let lastError: ExternalApiError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(options.url, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/xml, text/xml, text/plain;q=0.9',
          'User-Agent': 'DrugNova/0.1 (Biomedical Repurposing Research Platform)',
          ...(options.headers ?? {}),
        },
        body: options.body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyPreview = (await response.text().catch(() => '')).slice(0, 240);
        const err = new ExternalApiError(
          options.service,
          `${options.service} returned HTTP ${response.status}: ${bodyPreview || response.statusText}`,
          { statusCode: response.status }
        );

        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          lastError = err;
          const backoffMs = 450 * Math.pow(2, attempt);
          logger.warn('httpClient', `Retrying ${options.service} text request after HTTP ${response.status}`, {
            attempt: attempt + 1,
            backoffMs,
          });
          await sleep(backoffMs);
          continue;
        }

        throw err;
      }

      return await response.text();
    } catch (error) {
      if (error instanceof ExternalApiError) {
        throw error;
      }

      const isAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));

      lastError = new ExternalApiError(
        options.service,
        isAbort
          ? `${options.service} request timed out after ${timeoutMs}ms`
          : `${options.service} network request failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
        { isTimeout: isAbort, cause: error }
      );

      if (attempt < maxRetries) {
        const backoffMs = 450 * Math.pow(2, attempt);
        logger.warn('httpClient', `Retrying ${options.service} text request after transport error`, {
          attempt: attempt + 1,
          isTimeout: isAbort,
          backoffMs,
        });
        await sleep(backoffMs);
        continue;
      }

      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new ExternalApiError(options.service, `${options.service} request failed`);
}

