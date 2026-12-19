/**
 * Reproducible Research Report Export (schemaVersion: "drugnova.run.v2")
 * and localStorage Analysis History persistence (P2.3).
 *
 * Stores completed runs strictly in browser localStorage keyed by
 * runId / diseaseId + timestamp so switching between previously analyzed
 * diseases is instant without re-querying external APIs.
 */

import { buildSessionKG } from '../../shared/sessionKgBuilder.ts';
import type {
  AnalysisReport,
  BiologicalTarget,
  DataSourceAudit,
  DiseaseProfile,
  ExecutiveSummary,
  OntologyResolution,
  RepurposingCandidate,
  SessionKnowledgeGraph,
  AgentStageProgress,
} from '../../shared/types.ts';

export const DRUGNOVA_EXPORT_SCHEMA_VERSION = 'drugnova.run.v2' as const;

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
 * Triggers a client-side JSON file download of the full reproducible run bundle.
 */
export function downloadRunExportJson(report: AnalysisReport): void {
  const bundle = buildRunExportBundle(report);
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const slug = report.disease.resolvedName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const diseaseId = report.disease.ontologyResolution.primaryId.replace(
    /[^A-Za-z0-9_-]+/g,
    '_'
  );
  const shortRun = report.runId.slice(0, 8);
  const filename = `drugnova-${slug || 'report'}-${diseaseId}-${shortRun}.json`;

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  let existing = loadRunHistoryIndex().filter(
    (item) => item.runId !== report.runId && item.storageKey !== storageKey
  );

  const payload = JSON.stringify(report);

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
