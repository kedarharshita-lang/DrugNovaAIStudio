/**
 * Reproducible Research Report Export (schemaVersion: "drugnova.run.v2")
 * and localStorage Analysis History persistence (P2.3).
 *
 * - Safely serializes a sanitized drugnova.run.v2 JSON snapshot (stripping
 *   circular references and non-serializable values) to filename
 *   `drugnova-run-v2.json`, returning a fallback download URL + JSON text
 *   for clipboard copy if a sandboxed iframe restricts programmatic downloads.
 * - Invokes `window.print()` directly inside user click handlers (no window.open)
 *   and returns explicit status feedback if print is blocked or unsupported.
 * - Stores completed runs strictly in browser localStorage keyed by
 *   runId / diseaseId + timestamp so switching between previously analyzed
 *   diseases is instant without re-querying external APIs.
 */

import { buildSessionKG } from '../../shared/sessionKgBuilder.ts';
import type {
  AgentStageProgress,
  AnalysisReport,
  BiologicalTarget,
  DataSourceAudit,
  DiseaseProfile,
  ExecutiveSummary,
  OntologyResolution,
  ReactomeEnrichmentSummary,
  RepurposingCandidate,
  SessionKnowledgeGraph,
} from '../../shared/types.ts';

export const DRUGNOVA_EXPORT_SCHEMA_VERSION = 'drugnova.run.v2' as const;
export const DRUGNOVA_EXPORT_FILENAME = 'drugnova-run-v2.json' as const;

const HISTORY_INDEX_KEY = 'drugnova.history.index.v1';
const RUN_KEY_PREFIX = 'drugnova.run.';
const MAX_SAVED_RUNS = 12;

export interface DrugNovaRunExportBundle {
  schemaVersion: typeof DRUGNOVA_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  runId: string;
  generatedAt: string;
  disease: DiseaseProfile;
  ontologyResolution: OntologyResolution;
  targetProfiles: BiologicalTarget[];
  candidateAssessments: RepurposingCandidate[];
  reactomeEnrichment?: ReactomeEnrichmentSummary;
  executiveSummary: ExecutiveSummary;
  sessionKG: SessionKnowledgeGraph;
  provenance: {
    stages: AgentStageProgress[];
    audits: DataSourceAudit[];
    warnings: string[];
  };
}

export interface SavedRunSummary {
  storageKey: string;
  runId: string;
  diseaseId: string;
  diseaseName: string;
  requestedName: string;
  efoId?: string;
  mondoId?: string;
  generatedAt: string;
  targetCount: number;
  candidateCount: number;
  edgeCount: number;
  directPmidCount: number;
}

export interface ExportFeedbackState {
  kind: 'json' | 'pdf';
  tone: 'success' | 'warning' | 'error';
  message: string;
  filename?: string;
  blobUrl?: string | null;
  jsonText?: string | null;
  copied?: boolean;
}

/**
 * Safely serializes an object to pretty JSON, stripping circular references,
 * functions, symbols, and non-finite edge cases without throwing.
 */
export function safeSerializeJson(value: unknown): string {
  const seen = new WeakSet<object>();

  return JSON.stringify(
    value,
    (_key, val: unknown) => {
      if (typeof val === 'function' || typeof val === 'symbol') {
        return undefined;
      }
      if (typeof val === 'bigint') {
        return val.toString();
      }
      if (typeof val === 'number' && !Number.isFinite(val)) {
        return null;
      }
      if (val !== null && typeof val === 'object') {
        if (seen.has(val)) {
          return undefined;
        }
        seen.add(val);
      }
      return val;
    },
    2
  );
}

/**
 * Validates that an AnalysisReport has the minimum required structure for export.
 */
function isExportableReport(report: AnalysisReport | null | undefined): report is AnalysisReport {
  return Boolean(
    report &&
      typeof report.runId === 'string' &&
      report.runId.trim().length > 0 &&
      report.disease &&
      report.disease.ontologyResolution &&
      Array.isArray(report.targets) &&
      Array.isArray(report.candidates)
  );
}

/**
 * Builds the complete, reproducible JSON export bundle (schemaVersion: "drugnova.run.v2").
 */
export function buildRunExportBundle(
  report: AnalysisReport
): DrugNovaRunExportBundle {
  return {
    schemaVersion: DRUGNOVA_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    runId: report.runId,
    generatedAt: report.generatedAt,
    disease: report.disease,
    ontologyResolution: report.disease.ontologyResolution,
    targetProfiles: report.targets,
    candidateAssessments: report.candidates,
    ...(report.reactomeEnrichment
      ? { reactomeEnrichment: report.reactomeEnrichment }
      : {}),
    executiveSummary: report.executiveSummary,
    sessionKG: buildSessionKG(report),
    provenance: {
      stages: report.stages,
      audits: report.audits,
      warnings: report.warnings,
    },
  };
}

/**
 * Safely serializes the sanitized drugnova.run.v2 snapshot, triggers a Blob
 * download named `drugnova-run-v2.json`, and returns a structured feedback
 * object with blobUrl & jsonText so callers can show a manual download link
 * and Copy JSON fallback if an embedded preview blocks programmatic clicks.
 */
export function downloadRunExportJson(
  report: AnalysisReport | null | undefined
): ExportFeedbackState {
  if (!isExportableReport(report)) {
    return {
      kind: 'json',
      tone: 'error',
      message:
        'Cannot export JSON: no completed analysis report is currently loaded.',
    };
  }

  let jsonText: string;
  try {
    const bundle = buildRunExportBundle(report);
    jsonText = safeSerializeJson(bundle);
    if (!jsonText || jsonText.length < 2) {
      throw new Error('Serialized export payload was empty.');
    }
  } catch (err) {
    return {
      kind: 'json',
      tone: 'error',
      message: `Failed to serialize drugnova.run.v2 snapshot: ${
        err instanceof Error ? err.message : 'unexpected serialization error'
      }.`,
    };
  }

  let blobUrl: string | null = null;
  try {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    blobUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = DRUGNOVA_EXPORT_FILENAME;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    const sizeKb = Math.max(1, Math.round(blob.size / 1024));
    return {
      kind: 'json',
      tone: 'success',
      filename: DRUGNOVA_EXPORT_FILENAME,
      blobUrl,
      jsonText,
      message: `Exported ${DRUGNOVA_EXPORT_FILENAME} (${sizeKb} KB, schema drugnova.run.v2). If your browser preview blocked automatic download, use the direct link or Copy JSON.`,
    };
  } catch {
    return {
      kind: 'json',
      tone: 'warning',
      filename: DRUGNOVA_EXPORT_FILENAME,
      blobUrl,
      jsonText,
      message: `Automatic download of ${DRUGNOVA_EXPORT_FILENAME} was blocked in this preview. Use Copy JSON or the direct download link.`,
    };
  }
}

/**
 * Copies text to clipboard using the modern Clipboard API with a textarea
 * fallback for sandboxed iframes.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Triggers browser Print / Save PDF directly inside the user click handler
 * (avoiding window.open per iframe constraints) and surfaces clear status
 * feedback if printing is unsupported or suppressed in an embedded preview.
 */
export function triggerPrintReport(
  report: AnalysisReport | null | undefined
): ExportFeedbackState {
  if (!isExportableReport(report)) {
    return {
      kind: 'pdf',
      tone: 'error',
      message:
        'Cannot print report: run an analysis or load a saved run first.',
    };
  }

  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    return {
      kind: 'pdf',
      tone: 'warning',
      message:
        'Browser print is unavailable in this environment. Use Export JSON to save the full drugnova.run.v2 report.',
    };
  }

  let beforePrintFired = false;
  const onBeforePrint = () => {
    beforePrintFired = true;
  };

  try {
    window.addEventListener('beforeprint', onBeforePrint, { once: true });
    window.print();
    window.removeEventListener('beforeprint', onBeforePrint);

    if (beforePrintFired) {
      return {
        kind: 'pdf',
        tone: 'success',
        message:
          'Print dialog opened — select "Save as PDF" in your browser destination menu.',
      };
    }

    return {
      kind: 'pdf',
      tone: 'warning',
      message:
        'Print command sent. If this embedded preview blocked the print dialog, press Ctrl/Cmd+P directly or use Export JSON.',
    };
  } catch {
    window.removeEventListener('beforeprint', onBeforePrint);
    return {
      kind: 'pdf',
      tone: 'warning',
      message:
        'Browser print dialog was blocked in this preview frame. Press Ctrl/Cmd+P or use Export JSON instead.',
    };
  }
}

/**
 * Builds the deterministic localStorage key using runId, diseaseId, and timestamp.
 */
export function makeRunStorageKey(report: AnalysisReport): string {
  const diseaseId = report.disease.ontologyResolution.primaryId;
  const ts = report.generatedAt;
  return `${RUN_KEY_PREFIX}${report.runId}::${diseaseId}::${ts}`;
}

export function loadRunHistoryIndex(): SavedRunSummary[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedRunSummary =>
        Boolean(item) &&
        typeof item.storageKey === 'string' &&
        typeof item.runId === 'string' &&
        typeof item.diseaseId === 'string' &&
        typeof item.diseaseName === 'string'
    );
  } catch {
    return [];
  }
}

function writeRunHistoryIndex(items: SavedRunSummary[]): void {
  window.localStorage.setItem(HISTORY_INDEX_KEY, JSON.stringify(items));
}

/**
 * Saves a completed AnalysisReport to localStorage keyed by runId/diseaseId+timestamp
 * and returns the updated history index (newest first).
 */
export function saveRunToHistory(report: AnalysisReport): SavedRunSummary[] {
  const storageKey = makeRunStorageKey(report);
  const totalEdges = report.candidates.reduce(
    (sum, c) => sum + c.edges.length,
    0
  );
  const totalDirectPmids = report.candidates.reduce(
    (sum, c) => sum + c.literature.directDiseaseRelevantCount,
    0
  );

  const summary: SavedRunSummary = {
    storageKey,
    runId: report.runId,
    diseaseId: report.disease.ontologyResolution.primaryId,
    diseaseName: report.disease.resolvedName,
    requestedName: report.disease.requestedName,
    efoId: report.disease.efoId,
    mondoId: report.disease.mondoId,
    generatedAt: report.generatedAt,
    targetCount: report.targets.length,
    candidateCount: report.candidates.length,
    edgeCount: totalEdges,
    directPmidCount: totalDirectPmids,
  };

  const existing = loadRunHistoryIndex().filter(
    (item) => item.runId !== report.runId && item.storageKey !== storageKey
  );

  const payload = safeSerializeJson(report);

  // Attempt write; evict oldest entries gracefully if storage quota is tight
  const tryPersist = (): boolean => {
    try {
      window.localStorage.setItem(storageKey, payload);
      return true;
    } catch {
      return false;
    }
  };

  let persisted = tryPersist();
  while (!persisted && existing.length > 0) {
    const oldest = existing.pop();
    if (oldest) {
      try {
        window.localStorage.removeItem(oldest.storageKey);
      } catch {
        // Ignore cleanup errors
      }
    }
    persisted = tryPersist();
  }

  if (!persisted) {
    return loadRunHistoryIndex();
  }

  const updated = [summary, ...existing];
  // Enforce bounded cache size
  while (updated.length > MAX_SAVED_RUNS) {
    const evicted = updated.pop();
    if (evicted) {
      try {
        window.localStorage.removeItem(evicted.storageKey);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  try {
    writeRunHistoryIndex(updated);
  } catch {
    // Ignore index serialization failure
  }

  return updated;
}

/**
 * Loads a previously persisted AnalysisReport from localStorage without API calls.
 */
export function loadSavedReport(storageKey: string): AnalysisReport | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AnalysisReport;
    if (!parsed || typeof parsed.runId !== 'string' || !parsed.disease) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Removes a single run from localStorage history and returns the updated index.
 */
export function deleteRunFromHistory(storageKey: string): SavedRunSummary[] {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore
  }
  const remaining = loadRunHistoryIndex().filter(
    (item) => item.storageKey !== storageKey
  );
  try {
    writeRunHistoryIndex(remaining);
  } catch {
    // Ignore
  }
  return remaining;
}

/**
 * Clears all persisted DrugNova runs from localStorage.
 */
export function clearRunHistory(): SavedRunSummary[] {
  const existing = loadRunHistoryIndex();
  for (const item of existing) {
    try {
      window.localStorage.removeItem(item.storageKey);
    } catch {
      // Ignore
    }
  }
  try {
    window.localStorage.removeItem(HISTORY_INDEX_KEY);
  } catch {
    // Ignore
  }
  return [];
}
