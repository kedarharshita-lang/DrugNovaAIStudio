/**
 * Resilient HTTP client for external biomedical APIs.
 *
 * Enforces request timeouts via AbortController, propagates caller AbortSignal
 * cancellations immediately without retrying, enforces optional response byte
 * limits, and applies bounded exponential backoff on transient 429/5xx errors.
 */

import { config } from '../config.ts';
import { logger } from '../logger.ts';

export class RequestAbortedError extends Error {
  constructor(message = 'Request cancelled by client.') {
    super(message);
    this.name = 'AbortError';
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof RequestAbortedError) return true;
  if (error instanceof Error) {
    return (
      error.name === 'AbortError' ||
      error.message.toLowerCase().includes('aborted') ||
      error.message.toLowerCase().includes('cancelled by client')
    );
  }
  return false;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RequestAbortedError();
  }
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return Promise.resolve();
  }
  if (signal?.aborted) {
    return Promise.reject(new RequestAbortedError());
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestAbortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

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

export interface FetchJsonOptions {
  service: string;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  maxBytes?: number;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function linkAbortController(
  timeoutMs: number,
  callerSignal?: AbortSignal
): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

async function readResponseTextBounded(
  response: Response,
  service: string,
  maxBytes?: number
): Promise<string> {
  if (!maxBytes) {
    return response.text();
  }

  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new ExternalApiError(
        service,
        `${service} response exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        { statusCode: 413 }
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new ExternalApiError(
        service,
        `${service} response exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        { statusCode: 413 }
      );
    }
    return text;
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
          service,
          `${service} response exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
          { statusCode: 413 }
        );
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export async function fetchJsonWithRetry<T>(options: FetchJsonOptions): Promise<T> {
  const timeoutMs = options.timeoutMs ?? config.limits.httpTimeoutMs;
  const maxRetries = options.maxRetries ?? config.limits.httpMaxRetries;

  let lastError: ExternalApiError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfAborted(options.signal);
    const { controller, cleanup } = linkAbortController(timeoutMs, options.signal);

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
          await sleepWithAbort(backoffMs, options.signal);
          continue;
        }

        throw err;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('json') && !contentType.includes('text/plain')) {
        const rawText = await readResponseTextBounded(response, options.service, options.maxBytes);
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
      if (options.signal?.aborted || error instanceof RequestAbortedError) {
        throw new RequestAbortedError();
      }
      if (error instanceof ExternalApiError) {
        throw error;
      }

      const isTimeoutAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));

      lastError = new ExternalApiError(
        options.service,
        isTimeoutAbort
          ? `${options.service} request timed out after ${timeoutMs}ms`
          : `${options.service} network request failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
        { isTimeout: isTimeoutAbort, cause: error }
      );

      if (attempt < maxRetries) {
        const backoffMs = 450 * Math.pow(2, attempt);
        logger.warn('httpClient', `Retrying ${options.service} after transport error`, {
          attempt: attempt + 1,
          isTimeout: isTimeoutAbort,
          backoffMs,
        });
        await sleepWithAbort(backoffMs, options.signal);
        continue;
      }

      throw lastError;
    } finally {
      cleanup();
    }
  }

  throw lastError ?? new ExternalApiError(options.service, `${options.service} request failed`);
}

export async function fetchTextWithRetry(options: FetchJsonOptions): Promise<string> {
  const timeoutMs = options.timeoutMs ?? config.limits.httpTimeoutMs;
  const maxRetries = options.maxRetries ?? config.limits.httpMaxRetries;

  let lastError: ExternalApiError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfAborted(options.signal);
    const { controller, cleanup } = linkAbortController(timeoutMs, options.signal);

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
          await sleepWithAbort(backoffMs, options.signal);
          continue;
        }

        throw err;
      }

      return await readResponseTextBounded(response, options.service, options.maxBytes);
    } catch (error) {
      if (options.signal?.aborted || error instanceof RequestAbortedError) {
        throw new RequestAbortedError();
      }
      if (error instanceof ExternalApiError) {
        throw error;
      }

      const isTimeoutAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));

      lastError = new ExternalApiError(
        options.service,
        isTimeoutAbort
          ? `${options.service} request timed out after ${timeoutMs}ms`
          : `${options.service} network request failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
        { isTimeout: isTimeoutAbort, cause: error }
      );

      if (attempt < maxRetries) {
        const backoffMs = 450 * Math.pow(2, attempt);
        logger.warn('httpClient', `Retrying ${options.service} text request after transport error`, {
          attempt: attempt + 1,
          isTimeout: isTimeoutAbort,
          backoffMs,
        });
        await sleepWithAbort(backoffMs, options.signal);
        continue;
      }

      throw lastError;
    } finally {
      cleanup();
    }
  }

  throw lastError ?? new ExternalApiError(options.service, `${options.service} request failed`);
}
