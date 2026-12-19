/**
 * Frontend API client for DrugNova.
 *
 * Strictly communicates with DrugNova's Express /api/* endpoints.
 * Never calls external biomedical APIs or Gemini directly from the browser.
 */

import type {
  AlphaFoldStructureMetadata,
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

const clientAlphaFoldCache = new Map<string, AlphaFoldStructureMetadata>();

/**
 * Fetches AlphaFold DB v6 target structure metadata on demand from DrugNova's
 * server proxy (/api/targets/:uniprotId/alphafold), cached per UniProt ID in-memory.
 */
export async function fetchAlphaFoldStructureApi(
  uniprotId: string,
  signal?: AbortSignal
): Promise<AlphaFoldStructureMetadata> {
  const key = uniprotId.trim().toUpperCase();
  const cached = clientAlphaFoldCache.get(key);
  if (cached) {
    return { ...cached, cached: true };
  }

  const response = await fetch(
    `/api/targets/${encodeURIComponent(key)}/alphafold`,
    { signal }
  );

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    return {
      available: false,
      uniprotAccession: key,
      entryId: null,
      modelEntityId: null,
      sequenceStart: null,
      sequenceEnd: null,
      globalMetricValue: null,
      pdbUrl: null,
      cifUrl: null,
      entryUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(key)}`,
      unavailableReason:
        errPayload?.error ||
        `AlphaFold DB v6 lookup unavailable (HTTP ${response.status}).`,
    };
  }

  const data = (await response.json()) as AlphaFoldStructureMetadata;
  clientAlphaFoldCache.set(key, data);
  return data;
}

export interface AlphaFoldStructureFilePayload {
  format: 'pdb' | 'cif';
  content: string;
  entryId: string | null;
}

const clientStructureFileCache = new Map<string, AlphaFoldStructureFilePayload>();

/**
 * Fetches verified AlphaFold PDB or mmCIF coordinate text strictly through
 * DrugNova's allowlisted backend proxy (/api/targets/:uniprotId/alphafold/structure).
 * Never fetches raw third-party structure URLs from the browser.
 */
export async function fetchAlphaFoldStructureFileApi(
  uniprotId: string,
  preferredFormat: 'pdb' | 'cif' = 'pdb',
  signal?: AbortSignal
): Promise<AlphaFoldStructureFilePayload> {
  const key = uniprotId.trim().toUpperCase();
  const cacheKey = `${key}:${preferredFormat}`;
  const cached = clientStructureFileCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const response = await fetch(
    `/api/targets/${encodeURIComponent(key)}/alphafold/structure?format=${encodeURIComponent(
      preferredFormat
    )}`,
    { signal }
  );

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      errPayload?.error ||
        `Structure file unavailable via DrugNova proxy (HTTP ${response.status}).`
    );
  }

  const headerFormat = response.headers.get('x-structure-format')?.toLowerCase();
  const format: 'pdb' | 'cif' = headerFormat === 'cif' ? 'cif' : 'pdb';
  const entryId = response.headers.get('x-structure-entry-id');
  const content = await response.text();

  if (!content.trim()) {
    throw new Error('AlphaFold structure file returned empty coordinate data.');
  }

  const payload: AlphaFoldStructureFilePayload = { format, content, entryId };
  // Keep client-side structure file cache bounded to 10 entries
  if (clientStructureFileCache.size >= 10) {
    const oldestKey = clientStructureFileCache.keys().next().value;
    if (oldestKey) clientStructureFileCache.delete(oldestKey);
  }
  clientStructureFileCache.set(cacheKey, payload);
  return payload;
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
