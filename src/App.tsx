/**
 * DrugNova main application shell.
 *
 * Renders six focused, Open Targets-style views while sharing active disease
 * parameters, live SSE 4-stage workflow progress, and analysis report state:
 *   - Workspace: Capsule-nova hero search, compact pipeline status, executive
 *     summary, and jump-link summary cards (no stacked full tables)
 *   - Workflow: Connected 4-stage stepper + detailed stage execution log
 *   - Candidates: Deterministic 4-tier filterable drug candidate cards
 *   - Targets & Pathways: 6-dimension target evidence profiles & Reactome chips
 *   - Network: Interactive tripartite Disease -> Target -> Drug graph
 *   - Provenance: Ontology resolution + external API audit trail
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import type {
  AgentStageProgress,
  AlphaFoldStructureMetadata,
  AnalysisReport,
  CandidatePriorityTier,
} from '../shared/types.ts';
import {
  fetchDiseasePresets,
  runAnalysisStream,
  type DiseasePresetOption,
} from './services/apiClient.ts';
import {
  clearRunHistory,
  copyTextToClipboard,
  deleteRunFromHistory,
  downloadRunExportJson,
  loadRunHistoryIndex,
  loadSavedReport,
  saveRunToHistory,
  triggerPrintReport,
  type ExportFeedbackState,
  type SavedRunSummary,
} from './services/reportPersistence.ts';
import { DiseaseSearchPanel } from './components/DiseaseSearchPanel.tsx';
import { EvidenceNetworkView } from './components/EvidenceNetworkView.tsx';
import { ExecutiveSummaryPanel } from './components/ExecutiveSummaryPanel.tsx';
import { ExportFeedbackBanner } from './components/ExportFeedbackBanner.tsx';
import { Header, type AppViewId } from './components/Header.tsx';
import {
  CandidatesScreenView,
  ProvenanceScreenView,
  type TierFilter,
} from './components/ResultsDashboard.tsx';
import { RunHistoryMenu } from './components/RunHistoryMenu.tsx';
import { TargetLandscapeSection } from './components/TargetLandscapeSection.tsx';
import { WorkflowProgress } from './components/WorkflowProgress.tsx';

const DEFAULT_DISEASE = {
  diseaseName: 'Sickle Cell Anemia',
  primaryId: 'MONDO_0011382',
  efoId: 'EFO_0700066',
  mondoId: 'MONDO_0011382',
};

const INITIAL_STAGES: AgentStageProgress[] = [
  {
    stage: 'program_lead',
    label: 'Program Lead Agent',
    order: 1,
    status: 'pending',
    summary:
      'Coordinates workflow scope and compiles final evidence-grounded report',
  },
  {
    stage: 'biology',
    label: 'Biology Agent',
    order: 2,
    status: 'pending',
    summary:
      'Retrieves disease-associated genes, molecular targets, and pathways from Open Targets',
  },
  {
    stage: 'repurposing',
    label: 'Repurposing Agent',
    order: 3,
    status: 'pending',
    summary:
      'Retrieves known drugs, clinical phases, and mechanisms of action from ChEMBL',
  },
  {
    stage: 'evidence_critic',
    label: 'Evidence Critic Agent',
    order: 4,
    status: 'pending',
    summary:
      'Audits PubMed literature, applies transparent evidence categories, and surfaces risk flags',
  },
];

const VIEW_LABELS: Record<AppViewId, string> = {
  workspace: 'Workspace',
  workflow: 'Workflow',
  candidates: 'Candidates',
  targets: 'Targets & Pathways',
  network: 'Network',
  provenance: 'Provenance',
};

function EmptyViewState({
  viewTitle,
  description,
  diseaseName,
  isRunning,
  onRunAnalysis,
  onStopAnalysis,
  onGoWorkspace,
}: {
  viewTitle: string;
  description: string;
  diseaseName: string;
  isRunning: boolean;
  onRunAnalysis: () => void;
  onStopAnalysis: () => void;
  onGoWorkspace: () => void;
}) {
  if (isRunning) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 flex flex-col items-center justify-center text-center gap-3">
        <Loader2
          className="h-6 w-6 animate-spin text-cyan-700"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="font-display text-sm font-semibold text-slate-900">
            Retrieving live evidence for {diseaseName}
          </p>
          <p className="max-w-md text-xs leading-relaxed text-slate-500">
            The {viewTitle} screen will populate automatically as soon as the
            sequential 4-stage pipeline completes.
          </p>
        </div>
        <button
          type="button"
          onClick={onStopAnalysis}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 transition-colors cursor-pointer"
        >
          <Square className="h-3 w-3 fill-current" aria-hidden="true" />
          <span>Stop Analysis</span>
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
      <h2 className="font-display text-base font-semibold text-slate-900">
        No {viewTitle.toLowerCase()} loaded yet
      </h2>
      <p className="mx-auto max-w-lg text-xs leading-relaxed text-slate-500">
        {description}
      </p>
      <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onRunAnalysis}
          className="inline-flex items-center gap-2 rounded-lg bg-[#082F49] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors cursor-pointer"
        >
          <Play
            className="h-3 w-3 fill-current text-amber-400"
            aria-hidden="true"
          />
          <span>Run Analysis for {diseaseName}</span>
        </button>
        <button
          type="button"
          onClick={onGoWorkspace}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <span>Change disease in Workspace</span>
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [presets, setPresets] = useState<DiseasePresetOption[]>([]);
  const [diseaseName, setDiseaseName] = useState(DEFAULT_DISEASE.diseaseName);
  const [primaryId, setPrimaryId] = useState(DEFAULT_DISEASE.primaryId);
  const [efoId, setEfoId] = useState(DEFAULT_DISEASE.efoId);
  const [mondoId, setMondoId] = useState(DEFAULT_DISEASE.mondoId);
  const [maxTargets, setMaxTargets] = useState(12);
  const [maxCandidates, setMaxCandidates] = useState(8);

  const [stages, setStages] = useState<AgentStageProgress[]>(INITIAL_STAGES);
  const [isRunning, setIsRunning] = useState(false);
  const [runCancelled, setRunCancelled] = useState(false);
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] =
    useState<ExportFeedbackState | null>(null);

  const [activeView, setActiveView] = useState<AppViewId>('workspace');
  const [highlightedTargetEnsg, setHighlightedTargetEnsg] = useState<
    string | null
  >(null);
  const [candidateTierPreset, setCandidateTierPreset] =
    useState<TierFilter>('all');
  const [runHistory, setRunHistory] = useState<SavedRunSummary[]>(() =>
    loadRunHistoryIndex()
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunSeqRef = useRef<number>(0);
  const exportBlobUrlRef = useRef<string | null>(null);

  const revokeExportBlobUrl = useCallback(() => {
    if (exportBlobUrlRef.current) {
      URL.revokeObjectURL(exportBlobUrlRef.current);
      exportBlobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    fetchDiseasePresets()
      .then((list) => setPresets(list))
      .catch(() => {
        // Preset bar is optional; fallback default remains active
      });

    return () => {
      activeRunSeqRef.current += 1;
      abortControllerRef.current?.abort();
      revokeExportBlobUrl();
    };
  }, [revokeExportBlobUrl]);

  // Scroll to highlighted target card when jumping to Targets & Pathways
  useEffect(() => {
    if (activeView !== 'targets' || !highlightedTargetEnsg) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(
        `target-profile-${highlightedTargetEnsg}`
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeView, highlightedTargetEnsg]);

  const navigateToView = (view: AppViewId) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleInspectTargetProfile = (ensemblId: string) => {
    setHighlightedTargetEnsg(ensemblId);
    setActiveView('targets');
  };

  const handleInspectCandidates = (tier?: CandidatePriorityTier) => {
    setCandidateTierPreset(tier ?? 'all');
    navigateToView('candidates');
  };

  const handleSelectDisease = (selection: {
    diseaseName: string;
    primaryId: string;
    efoId?: string;
    mondoId?: string;
  }) => {
    setDiseaseName(selection.diseaseName);
    setPrimaryId(selection.primaryId);
    setEfoId(selection.efoId ?? '');
    setMondoId(selection.mondoId ?? '');
    setErrorMessage(null);
  };

  const handleChangeDiseaseName = (value: string) => {
    setDiseaseName(value);
    if (
      value.trim().toLowerCase() !== DEFAULT_DISEASE.diseaseName.toLowerCase()
    ) {
      setPrimaryId('');
      setEfoId('');
      setMondoId('');
    }
  };

  const handleResetDefault = () => {
    activeRunSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    revokeExportBlobUrl();
    setExportFeedback(null);
    setIsRunning(false);
    setRunCancelled(false);
    setDiseaseName(DEFAULT_DISEASE.diseaseName);
    setPrimaryId(DEFAULT_DISEASE.primaryId);
    setEfoId(DEFAULT_DISEASE.efoId);
    setMondoId(DEFAULT_DISEASE.mondoId);
    setMaxTargets(12);
    setMaxCandidates(8);
    setStages(INITIAL_STAGES);
    setReport(null);
    setErrorMessage(null);
    setHighlightedTargetEnsg(null);
    setCandidateTierPreset('all');
    setActiveView('workspace');
  };

  const handleStopAnalysis = () => {
    // Advance monotonic run sequence so any late SSE frames or promises are strictly ignored
    activeRunSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;

    setIsRunning(false);
    setRunCancelled(true);
    setErrorMessage(null);
    setStages((prev) =>
      prev.map((stage) =>
        stage.status === 'running'
          ? {
              ...stage,
              status: 'warning',
              completedAt: new Date().toISOString(),
              summary: 'Cancelled by user before stage completed.',
            }
          : stage
      )
    );
  };

  const handleRunAnalysis = async () => {
    const trimmedName = diseaseName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage('Please enter a disease name before starting an analysis.');
      setActiveView('workspace');
      return;
    }

    const thisRunSeq = activeRunSeqRef.current + 1;
    activeRunSeqRef.current = thisRunSeq;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    revokeExportBlobUrl();
    setExportFeedback(null);
    setIsRunning(true);
    setRunCancelled(false);
    setErrorMessage(null);
    setReport(null);
    setHighlightedTargetEnsg(null);
    setCandidateTierPreset('all');
    setStages(INITIAL_STAGES);

    try {
      const completedReport = await runAnalysisStream(
        {
          diseaseName: trimmedName,
          diseaseId: primaryId || undefined,
          efoId: efoId || undefined,
          mondoId: mondoId || undefined,
          maxTargets,
          maxCandidates,
        },
        (event) => {
          if (
            thisRunSeq !== activeRunSeqRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          if (event.type === 'stage') {
            setStages((prev) =>
              prev.map((item) =>
                item.stage === event.stage.stage ? event.stage : item
              )
            );
          }
        },
        controller.signal
      );

      if (
        thisRunSeq !== activeRunSeqRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      setReport(completedReport);
      setStages(completedReport.stages);
      setRunCancelled(false);
      setRunHistory(saveRunToHistory(completedReport));
    } catch (err) {
      if (
        thisRunSeq !== activeRunSeqRef.current ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while running the multi-agent workflow.'
      );
    } finally {
      if (thisRunSeq === activeRunSeqRef.current) {
        abortControllerRef.current = null;
        setIsRunning(false);
      }
    }
  };

  const handleSelectHistoryRun = (summary: SavedRunSummary) => {
    const saved = loadSavedReport(summary.storageKey);
    if (!saved) {
      setRunHistory(deleteRunFromHistory(summary.storageKey));
      return;
    }
    activeRunSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    revokeExportBlobUrl();
    setExportFeedback(null);
    setIsRunning(false);
    setRunCancelled(false);
    setErrorMessage(null);
    setDiseaseName(saved.disease.requestedName || saved.disease.resolvedName);
    setPrimaryId(saved.disease.ontologyResolution.primaryId);
    setEfoId(saved.disease.efoId ?? '');
    setMondoId(saved.disease.mondoId ?? '');
    setReport(saved);
    setStages(saved.stages);
    setHighlightedTargetEnsg(null);
    setCandidateTierPreset('all');
  };

  const handleDeleteHistoryRun = (storageKey: string) => {
    setRunHistory(deleteRunFromHistory(storageKey));
  };

  const handleClearHistory = () => {
    setRunHistory(clearRunHistory());
  };

  const handleExportJson = () => {
    revokeExportBlobUrl();
    const result = downloadRunExportJson(report);
    if (result.blobUrl) {
      exportBlobUrlRef.current = result.blobUrl;
    }
    setExportFeedback(result);
  };

  const handleCopyExportJson = async () => {
    if (!exportFeedback?.jsonText) return;
    const copied = await copyTextToClipboard(exportFeedback.jsonText);
    setExportFeedback((prev) =>
      prev
        ? {
            ...prev,
            copied,
            tone: copied ? 'success' : 'warning',
            message: copied
              ? `Copied ${prev.filename ?? 'drugnova-run-v2.json'} JSON snapshot to clipboard.`
              : 'Clipboard copy was blocked by the browser. Use the direct Download button instead.',
          }
        : prev
    );
  };

  const handleDismissExportFeedback = () => {
    revokeExportBlobUrl();
    setExportFeedback(null);
  };

  const handlePrintPdf = () => {
    // Invoke window.print() directly inside click handler (no window.open)
    const result = triggerPrintReport(report);
    revokeExportBlobUrl();
    setExportFeedback(result);
  };

  // Track inspected UniProt accessions so Provenance reflects live on-demand AlphaFold DB v6 calls
  const inspectedAlphaFoldRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    inspectedAlphaFoldRef.current = new Set();
  }, [report?.runId]);

  const handleAlphaFoldAudit = useCallback(
    (meta: AlphaFoldStructureMetadata, durationMs: number) => {
      inspectedAlphaFoldRef.current.add(meta.uniprotAccession);
      const count = inspectedAlphaFoldRef.current.size;

      setReport((prev) => {
        if (!prev) return prev;
        const nextAudits = prev.audits.map((audit) => {
          if (audit.source !== 'AlphaFold DB v6') return audit;
          const nextStatus: 'ok' | 'partial' | 'skipped' | 'unavailable' =
            meta.available
              ? 'ok'
              : audit.status === 'ok'
                ? 'partial'
                : 'unavailable';
          return {
            ...audit,
            status: nextStatus,
            recordsRetrieved: meta.available
              ? Math.max(audit.recordsRetrieved, count)
              : audit.recordsRetrieved,
            durationMs: Math.max(audit.durationMs, durationMs),
            note: meta.available
              ? `On-demand lookup retrieved AlphaFold DB v6 metadata for ${Array.from(
                  inspectedAlphaFoldRef.current
                ).join(', ')} (${meta.entryId ?? meta.uniprotAccession}).`
              : `On-demand lookup for ${meta.uniprotAccession} returned unavailable (${
                  meta.unavailableReason || 'not found / timeout'
                }).`,
          };
        });
        return { ...prev, audits: nextAudits };
      });
    },
    []
  );

  const workspaceJumpMetrics = useMemo(() => {
    if (!report) return null;
    const totalEdges = report.candidates.reduce(
      (sum, c) => sum + c.edges.length,
      0
    );
    const safetyFlaggedCount = report.candidates.filter(
      (c) => c.blackBoxWarning || c.withdrawnFlag
    ).length;
    const totalStageDurationMs = report.stages.reduce(
      (sum, s) => sum + (s.durationMs ?? 0),
      0
    );
    const verifiedAudits = report.audits.filter(
      (a) => a.status === 'ok'
    ).length;

    return {
      totalEdges,
      safetyFlaggedCount,
      totalStageDurationSec: (totalStageDurationMs / 1000).toFixed(1),
      verifiedAudits,
    };
  }, [report]);

  const activePrimaryBadge =
    report?.disease.ontologyResolution.primaryId ||
    mondoId ||
    efoId ||
    primaryId ||
    'Auto-resolve';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        isRunning={isRunning}
        hasReport={Boolean(report)}
        activeView={activeView}
        counts={
          report
            ? {
                candidates: report.candidates.length,
                targets: report.targets.length,
                audits: report.audits.length,
              }
            : undefined
        }
        onRunAnalysis={handleRunAnalysis}
        onStopAnalysis={handleStopAnalysis}
        onSelectView={navigateToView}
        onExportJson={handleExportJson}
        onPrintPdf={handlePrintPdf}
      />

      {/* Global Export JSON / Print PDF feedback banner (shown across all non-Provenance screens; Provenance shows inline) */}
      {exportFeedback && activeView !== 'provenance' && (
        <div className="border-b border-slate-200 bg-white/95 print-hidden">
          <div className="mx-auto max-w-[1360px] px-6 py-2.5">
            <ExportFeedbackBanner
              feedback={exportFeedback}
              onCopyJson={handleCopyExportJson}
              onDismiss={handleDismissExportFeedback}
              compact
            />
          </div>
        </div>
      )}

      <main className="flex-1">
        {/* Shared Active Disease Context Strip on focused non-Workspace screens */}
        {activeView !== 'workspace' && (
          <div className="border-b border-slate-200 bg-white">
            <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-6 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="font-display text-sm font-semibold text-slate-900">
                  {VIEW_LABELS[activeView]}
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  /
                </span>
                <span className="font-medium text-slate-700 truncate">
                  {report?.disease.resolvedName ?? diseaseName}
                </span>
                <span className="inline-flex items-center rounded-full border border-cyan-200/80 bg-cyan-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-900">
                  {activePrimaryBadge}
                </span>
                {isRunning && (
                  <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                    <Loader2
                      className="h-3 w-3 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Running pipeline</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => navigateToView('workspace')}
                className="inline-flex items-center gap-1 font-medium text-sky-800 hover:text-sky-950 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Switch disease in Workspace</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* SCREEN 1: WORKSPACE (Hero + Compact Pipeline + Executive Summary + Jump-Link Cards) */}
        {activeView === 'workspace' && (
          <>
            <DiseaseSearchPanel
              diseaseName={diseaseName}
              primaryId={primaryId}
              efoId={efoId}
              mondoId={mondoId}
              maxTargets={maxTargets}
              maxCandidates={maxCandidates}
              presets={presets}
              isRunning={isRunning}
              onSelectDisease={handleSelectDisease}
              onChangeDiseaseName={handleChangeDiseaseName}
              onChangeMaxTargets={setMaxTargets}
              onChangeMaxCandidates={setMaxCandidates}
              onRunAnalysis={handleRunAnalysis}
              onStopAnalysis={handleStopAnalysis}
              onResetDefault={handleResetDefault}
            />

            <div className="mx-auto max-w-[1360px] px-6 py-7 space-y-7">
              {/* Saved Analysis History Quick Bar (instant switching without re-querying APIs) */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs print-hidden">
                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  <span className="font-semibold text-slate-800">
                    Analysis History:
                  </span>
                  {runHistory.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {runHistory.slice(0, 4).map((item) => {
                        const isActive = report?.runId === item.runId;
                        return (
                          <button
                            key={item.storageKey}
                            type="button"
                            onClick={() => handleSelectHistoryRun(item)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                              isActive
                                ? 'border-cyan-300 bg-cyan-50 text-[#0E7490] font-semibold'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-cyan-300 hover:bg-white'
                            }`}
                          >
                            <span>{item.diseaseName}</span>
                            <span className="font-mono text-[10px] opacity-75">
                              {item.diseaseId}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <span className="text-slate-500">
                      Completed runs are automatically cached locally for
                      instant disease switching.
                    </span>
                  )}
                </div>

                <RunHistoryMenu
                  history={runHistory}
                  activeRunId={report?.runId}
                  onSelectRun={handleSelectHistoryRun}
                  onDeleteRun={handleDeleteHistoryRun}
                  onClearHistory={handleClearHistory}
                  align="right"
                />
              </div>

              <WorkflowProgress
                stages={stages}
                isRunning={isRunning}
                isCancelled={runCancelled}
                onInspectWorkflow={() => navigateToView('workflow')}
              />

              {/* Clean Cancelled Notice (preserves saved localStorage history) */}
              {runCancelled && !isRunning && !report && (
                <div
                  role="status"
                  className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <p className="font-semibold text-amber-900">
                        Analysis cancelled
                      </p>
                      <p className="leading-relaxed text-amber-900/90">
                        In-flight pipeline requests were stopped cleanly.
                        {runHistory.length > 0
                          ? ` Your ${runHistory.length} saved run${
                              runHistory.length === 1 ? '' : 's'
                            } in Analysis History remain intact.`
                          : ' You can start a new analysis at any time.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunAnalysis}
                    className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-lg bg-[#082F49] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play
                      className="h-3 w-3 fill-current text-amber-400"
                      aria-hidden="true"
                    />
                    <span>Run Again</span>
                  </button>
                </div>
              )}

              {/* Error state */}
              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/80 p-5 text-sm text-rose-900"
                >
                  <AlertCircle
                    className="mt-0.5 h-5 w-5 shrink-0 text-rose-700"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Analysis could not be completed
                    </p>
                    <p className="text-xs leading-relaxed text-rose-800">
                      {errorMessage}
                    </p>
                  </div>
                </div>
              )}

              {/* Active Loading State */}
              {isRunning && !report && (
                <div className="rounded-xl border border-slate-200 bg-white p-8 flex flex-col items-center justify-center text-center gap-3">
                  <Loader2
                    className="h-6 w-6 animate-spin text-cyan-700"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-display text-sm font-semibold text-slate-900">
                      Retrieving live biological evidence for {diseaseName}
                    </p>
                    <p className="max-w-md text-xs leading-relaxed text-slate-500">
                      Querying Open Targets GraphQL, ChEMBL REST mechanisms, and
                      NCBI PubMed E-utilities sequentially before running Gemini
                      grounded synthesis. Live multi-API queries typically take
                      25–50 seconds.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToView('workflow')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 hover:underline cursor-pointer"
                  >
                    <span>Inspect live stage execution log</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              )}

              {/* Empty / Pre-run Guidance State */}
              {!isRunning && !report && !errorMessage && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
                  <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
                    <div className="space-y-1.5">
                      <p className="font-mono text-xs text-cyan-700 font-medium">
                        01. Disease-to-Target Grounding
                      </p>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        Open Targets Ontology Verification
                      </h3>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Validates disease identifiers (such as{' '}
                        <span className="font-mono">MONDO_0011382</span> and{' '}
                        <span className="font-mono">EFO_0700066</span> for
                        Sickle Cell Anemia) and retrieves human protein targets,
                        UniProt mappings, 6-dimension evidence profiles, and
                        Reactome pathways.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-mono text-xs text-cyan-700 font-medium">
                        02. Target-to-Drug Mechanism Mapping
                      </p>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        ChEMBL Pharmacology & Indications
                      </h3>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Retrieves curated drug–target mechanisms of action,
                        clinical development phases, safety flags (black box or
                        withdrawn warnings), and approved indications to
                        separate existing precedent from repurposing hypotheses.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-mono text-xs text-cyan-700 font-medium">
                        03. Literature Audit & Synthesis
                      </p>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        PubMed Classification & Citation Guard
                      </h3>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Classifies PubMed records into direct disease-relevant
                        vs. off-disease papers, applies deterministic 4-tier
                        prioritization, and enforces a citation guard on every
                        Gemini claim.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Workspace Completed Overview: Concise Summary + Focused Screen Jump Cards */}
              {report && workspaceJumpMetrics && (
                <div className="space-y-7">
                  {report.warnings.length > 0 && (
                    <div
                      role="status"
                      className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-2 font-semibold text-amber-900">
                        <AlertTriangle
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {report.warnings.length} data retrieval notice
                          {report.warnings.length === 1 ? '' : 's'} logged
                          during this run.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToView('provenance')}
                        className="inline-flex items-center gap-1 font-medium text-amber-900 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Review in Provenance</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {/* Focused View Jump-Link Cards */}
                  <section aria-label="Focused evidence views">
                    <div className="mb-3 flex items-baseline justify-between gap-2">
                      <h2 className="font-display text-sm font-semibold text-slate-700">
                        Explore Focused Views
                      </h2>
                      <p className="text-xs text-slate-500">
                        Open dedicated screens for full candidate tables,
                        6-dimension target profiles, network graph, and audits
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
                      <button
                        type="button"
                        onClick={() => handleInspectCandidates()}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 border-t-[#0EA5E9] bg-white p-4 text-left transition-colors hover:border-cyan-300 hover:bg-cyan-50/20 cursor-pointer"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-900">
                            Candidates
                          </p>
                          <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                            {report.candidates.length}
                          </p>
                          <p className="text-[11px] leading-snug text-slate-500">
                            {workspaceJumpMetrics.totalEdges} edges
                            {workspaceJumpMetrics.safetyFlaggedCount > 0
                              ? ` · ${workspaceJumpMetrics.safetyFlaggedCount} safety flagged`
                              : ' · 4-tier evidence checklists'}
                          </p>
                        </div>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-800 group-hover:underline">
                          <span>Inspect drugs</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateToView('targets')}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 bg-white p-4 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/20 cursor-pointer"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-900">
                            Targets & Pathways
                          </p>
                          <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                            {report.targets.length}
                          </p>
                          <p className="text-[11px] leading-snug text-slate-500">
                            6-dimension evidence profiles & Reactome pathways
                          </p>
                        </div>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-800 group-hover:underline">
                          <span>Inspect targets</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateToView('network')}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 border-t-cyan-600 bg-white p-4 text-left transition-colors hover:border-cyan-300 hover:bg-cyan-50/20 cursor-pointer"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-900">
                            Network
                          </p>
                          <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                            {workspaceJumpMetrics.totalEdges}
                          </p>
                          <p className="text-[11px] leading-snug text-slate-500">
                            Interactive Disease → Target → Drug provenance graph
                          </p>
                        </div>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-800 group-hover:underline">
                          <span>Open graph</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateToView('workflow')}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 border-t-amber-500 bg-white p-4 text-left transition-colors hover:border-amber-300 hover:bg-amber-50/20 cursor-pointer"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-900">
                            Workflow
                          </p>
                          <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                            {workspaceJumpMetrics.totalStageDurationSec}s
                          </p>
                          <p className="text-[11px] leading-snug text-slate-500">
                            4 sequential stages with execution logs & timings
                          </p>
                        </div>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-800 group-hover:underline">
                          <span>View stages</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateToView('provenance')}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 border-t-slate-600 bg-white p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 cursor-pointer"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-900">
                            Provenance
                          </p>
                          <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                            {workspaceJumpMetrics.verifiedAudits}/
                            {report.audits.length}
                          </p>
                          <p className="text-[11px] leading-snug text-slate-500">
                            MONDO/EFO resolution & API execution audit trail
                          </p>
                        </div>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-800 group-hover:underline">
                          <span>View audits</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  </section>

                  {/* Executive Disease Profile, 4 KPIs, Retrieved vs Gemini Synthesis */}
                  <ExecutiveSummaryPanel report={report} />
                </div>
              )}
            </div>
          </>
        )}

        {/* SCREEN 2: WORKFLOW */}
        {activeView === 'workflow' && (
          <div className="mx-auto max-w-[1360px] px-6 py-7 space-y-6">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/80 p-5 text-sm text-rose-900"
              >
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-700"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Analysis could not be completed
                  </p>
                  <p className="text-xs leading-relaxed text-rose-800">
                    {errorMessage}
                  </p>
                </div>
              </div>
            )}

            {runCancelled && !isRunning && !report && (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-amber-900">
                      Analysis cancelled
                    </p>
                    <p className="leading-relaxed text-amber-900/90">
                      In-flight requests were aborted cleanly and saved Analysis
                      History remains intact.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRunAnalysis}
                  className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-lg bg-[#082F49] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0E7490] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play
                    className="h-3 w-3 fill-current text-amber-400"
                    aria-hidden="true"
                  />
                  <span>Run Again</span>
                </button>
              </div>
            )}

            <WorkflowProgress
              stages={stages}
              isRunning={isRunning}
              isCancelled={runCancelled}
              showDetails
            />

            {report && (
              <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  Run <span className="font-mono font-medium">{report.runId}</span>{' '}
                  completed for{' '}
                  <span className="font-semibold text-slate-900">
                    {report.disease.resolvedName}
                  </span>
                  .
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleInspectCandidates()}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-cyan-300 hover:text-sky-900 cursor-pointer"
                  >
                    Candidates ({report.candidates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView('targets')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-cyan-300 hover:text-sky-900 cursor-pointer"
                  >
                    Targets ({report.targets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView('network')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-cyan-300 hover:text-sky-900 cursor-pointer"
                  >
                    Network Graph
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView('provenance')}
                    className="rounded-lg bg-[#082F49] px-3 py-1.5 font-semibold text-white hover:bg-[#0E7490] cursor-pointer"
                  >
                    Data Provenance
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SCREEN 3: CANDIDATES */}
        {activeView === 'candidates' && (
          <div className="mx-auto max-w-[1360px] px-6 py-7">
            {report ? (
              <CandidatesScreenView
                report={report}
                initialTierFilter={candidateTierPreset}
                onInspectTargetProfile={handleInspectTargetProfile}
              />
            ) : (
              <EmptyViewState
                viewTitle="Drug Candidates"
                description="Run the 4-stage pipeline to retrieve ChEMBL drug–target mechanisms, deterministic 4-tier prioritization, PubMed evidence classifications, and clinical safety flags."
                diseaseName={diseaseName}
                isRunning={isRunning}
                onRunAnalysis={handleRunAnalysis}
                onStopAnalysis={handleStopAnalysis}
                onGoWorkspace={() => navigateToView('workspace')}
              />
            )}
          </div>
        )}

        {/* SCREEN 4: TARGETS & PATHWAYS */}
        {activeView === 'targets' && (
          <div className="mx-auto max-w-[1360px] px-6 py-7">
            {report ? (
              <TargetLandscapeSection
                disease={report.disease}
                targets={report.targets}
                reactomeEnrichment={report.reactomeEnrichment}
                highlightedTargetEnsg={highlightedTargetEnsg}
                onClearHighlight={() => setHighlightedTargetEnsg(null)}
                onAlphaFoldAudit={handleAlphaFoldAudit}
              />
            ) : (
              <EmptyViewState
                viewTitle="Targets & Pathways"
                description="Run the 4-stage pipeline to retrieve Open Targets disease-associated genes, 6-dimension target evidence profiles, Reactome pathways, and tractability flags."
                diseaseName={diseaseName}
                isRunning={isRunning}
                onRunAnalysis={handleRunAnalysis}
                onStopAnalysis={handleStopAnalysis}
                onGoWorkspace={() => navigateToView('workspace')}
              />
            )}
          </div>
        )}

        {/* SCREEN 5: NETWORK */}
        {activeView === 'network' && (
          <div className="mx-auto max-w-[1360px] px-6 py-7">
            {report ? (
              <EvidenceNetworkView
                report={report}
                onInspectTarget={handleInspectTargetProfile}
                onInspectCandidate={handleInspectCandidates}
                onAlphaFoldAudit={handleAlphaFoldAudit}
              />
            ) : (
              <EmptyViewState
                viewTitle="Evidence Network"
                description="Run the 4-stage pipeline to map the active disease ontology to Open Targets genes and curated ChEMBL drug–target edges in an interactive graph."
                diseaseName={diseaseName}
                isRunning={isRunning}
                onRunAnalysis={handleRunAnalysis}
                onStopAnalysis={handleStopAnalysis}
                onGoWorkspace={() => navigateToView('workspace')}
              />
            )}
          </div>
        )}

        {/* SCREEN 6: PROVENANCE */}
        {activeView === 'provenance' && (
          <div className="mx-auto max-w-[1360px] px-6 py-7">
            {report ? (
              <ProvenanceScreenView
                report={report}
                history={runHistory}
                exportFeedback={exportFeedback}
                onExportJson={handleExportJson}
                onPrintPdf={handlePrintPdf}
                onCopyExportJson={handleCopyExportJson}
                onDismissExportFeedback={handleDismissExportFeedback}
                onSelectHistoryRun={handleSelectHistoryRun}
                onDeleteHistoryRun={handleDeleteHistoryRun}
                onClearHistory={handleClearHistory}
              />
            ) : (
              <EmptyViewState
                viewTitle="Data Provenance"
                description="Run the 4-stage pipeline to inspect MONDO/EFO disease ontology resolution, cross-referenced ontology terms, and live Open Targets, ChEMBL, and PubMed API audits."
                diseaseName={diseaseName}
                isRunning={isRunning}
                onRunAnalysis={handleRunAnalysis}
                onStopAnalysis={handleStopAnalysis}
                onGoWorkspace={() => navigateToView('workspace')}
              />
            )}
          </div>
        )}
      </main>

      <footer className="mt-auto border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1360px] flex-col gap-2 px-6 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            DrugNova — Research prototype for hypothesis generation only. Not
            for clinical decision-making.
          </p>
          <p className="text-slate-400">
            Data sources: Open Targets Platform · EMBL-EBI ChEMBL · NCBI PubMed
            · ClinicalTrials.gov v2 · AlphaFold DB v6 · Reactome
          </p>
        </div>
      </footer>
    </div>
  );
}
