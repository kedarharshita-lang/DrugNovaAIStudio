/**
 * Frontend API client for DrugNova.
 *
 * Strictly communicates with DrugNova's Express /api/* endpoints.
 * Never calls external biomedical APIs or Gemini directly from the browser.
 */

import type {
  AnalysisReport,
  AnalysisRequest,
  AnalysisStreamEvent,
  DiseaseSearchOption,
} from '../../shared/types.ts';

export interface DiseasePresetOption {
  name: string;
  primaryId: string;
  efoId?: string;
  mondoId?: string;
  description: string;
}

export async function fetchDiseasePresets(): Promise<DiseasePresetOption[]> {
  const response = await fetch('/api/diseases/presets');
  if (!response.ok) {
    throw new Error(`Failed to load disease presets (HTTP ${response.status}).`);
  }
  const data = (await response.json()) as { presets: DiseasePresetOption[] };
  return data.presets ?? [];
}

export async function searchDiseasesApi(
  query: string,
  signal?: AbortSignal
): Promise<DiseaseSearchOption[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const response = await fetch(
    `/api/diseases/search?q=${encodeURIComponent(trimmed)}`,
    { signal }
  );

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errPayload?.error || `Disease search failed (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as { results: DiseaseSearchOption[] };
  return data.results ?? [];
}

/**
 * Executes the sequential 4-stage multi-agent workflow via Server-Sent Events
 * so the dashboard displays live progress as each agent completes.
 */
export async function runAnalysisStream(
  request: AnalysisRequest,
  onEvent: (event: AnalysisStreamEvent) => void,
  signal?: AbortSignal
): Promise<AnalysisReport> {
  const response = await fetch('/api/analysis/run?stream=true', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errPayload?.error || `Analysis request failed (HTTP ${response.status}).`);
  }

  if (!response.body) {
    throw new Error('Server did not return a readable progress stream.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalReport: AnalysisReport | null = null;
  let streamError: string | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const dataLines = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      if (dataLines.length === 0) continue;

      try {
        const parsed = JSON.parse(dataLines.join('\n')) as AnalysisStreamEvent;
        onEvent(parsed);
        if (parsed.type === 'complete') {
          finalReport = parsed.report;
        } else if (parsed.type === 'error') {
          streamError = parsed.message;
        }
      } catch {
        // Ignore malformed partial SSE chunks
      }
    }
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finalReport) {
    throw new Error('Analysis stream ended before the final report was received.');
  }

  return finalReport;
}
