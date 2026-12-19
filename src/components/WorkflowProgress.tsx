/**
 * Connected horizontal 4-stage sequential workflow stepper (01 -> 02 -> 03 -> 04).
 *
 * Enforces a strict 3-line hierarchy per stage with deduplicated stage numbering
 * (each stage number appears exactly once in its status header, never duplicated
 * inside the node circle or summary bar):
 *   Line 1: Status icon node + single stage numeral & semantic status label + connector
 *   Line 2: Agent name
 *   Line 3: 1 compact metric / duration chip
 */

import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Loader2,
  X,
} from 'lucide-react';
import type { AgentStageProgress } from '../../shared/types.ts';

interface WorkflowProgressProps {
  stages: AgentStageProgress[];
  isRunning: boolean;
  isCancelled?: boolean;
  showDetails?: boolean;
  onInspectWorkflow?: () => void;
}

function formatDuration(ms?: number): string | null {
  if (ms === undefined || ms === null) return null;
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Extracts a concise single-metric label from stage telemetry so each step
 * strictly stays within one compact chip on Line 3.
 */
function extractCompactMetric(stage: AgentStageProgress): string {
  const duration = formatDuration(stage.durationMs);

  if (stage.status === 'pending') {
    return 'Waiting in queue';
  }
  if (stage.status === 'running') {
    return duration ? `Active · ${duration}` : 'Executing live query...';
  }
  if (stage.status === 'error') {
    return duration ? `Error · ${duration}` : 'Stage failed';
  }
  if (stage.summary?.toLowerCase().startsWith('cancelled')) {
    return duration ? `Cancelled · ${duration}` : 'Cancelled';
  }

  const summary = stage.summary || '';
  let metric: string | null = null;

  if (stage.stage === 'biology') {
    const m = summary.match(/(\d+)\s+top targets/i);
    if (m) metric = `${m[1]} targets`;
  } else if (stage.stage === 'repurposing') {
    const m = summary.match(/(\d+)\s+named compounds\s*\((\d+)\s+drug/i);
    if (m) {
      metric = `${m[1]} drugs · ${m[2]} edges`;
    } else {
      const m2 = summary.match(/(\d+)\s+named compounds/i);
      if (m2) metric = `${m2[1]} drugs`;
    }
  } else if (stage.stage === 'evidence_critic') {
    const m = summary.match(/classified\s+(\d+)\s+PMIDs/i);
    if (m) metric = `${m[1]} PMIDs`;
  } else if (stage.stage === 'program_lead') {
    const m = summary.match(/(\d+)\s+(?:audited\s+)?candidates/i);
    if (m) metric = `${m[1]} candidates`;
  }

  if (metric && duration) return `${metric} · ${duration}`;
  if (metric) return metric;
  if (duration) return duration;
  return 'Completed';
}

function getStatusStyles(status: AgentStageProgress['status']) {
  switch (status) {
    case 'completed':
      return {
        label: 'Completed',
        nodeClass: 'border-emerald-500 bg-emerald-600 text-white',
        statusTextClass: 'text-emerald-700',
        connectorClass: 'bg-emerald-400/80',
        chipClass: 'border-emerald-200/80 bg-emerald-50/70 text-emerald-900',
      };
    case 'running':
      return {
        label: 'Running',
        nodeClass:
          'border-blue-600 bg-blue-50 text-blue-700 ring-4 ring-blue-100',
        statusTextClass: 'text-blue-700',
        connectorClass: 'bg-blue-400/80',
        chipClass: 'border-blue-200 bg-blue-50/80 text-blue-900',
      };
    case 'warning':
      return {
        label: 'Partial',
        nodeClass: 'border-amber-500 bg-amber-50 text-amber-800',
        statusTextClass: 'text-amber-700',
        connectorClass: 'bg-amber-300',
        chipClass: 'border-amber-200 bg-amber-50/80 text-amber-900',
      };
    case 'error':
      return {
        label: 'Failed',
        nodeClass: 'border-rose-600 bg-rose-600 text-white',
        statusTextClass: 'text-rose-700',
        connectorClass: 'bg-rose-300',
        chipClass: 'border-rose-200 bg-rose-50/80 text-rose-900',
      };
    default:
      return {
        label: 'Queued',
        nodeClass: 'border-slate-300 bg-white text-slate-400',
        statusTextClass: 'text-slate-500',
        connectorClass: 'bg-slate-200',
        chipClass: 'border-slate-200/80 bg-slate-50 text-slate-500',
      };
  }
}

const STAGE_DATA_SOURCE: Record<AgentStageProgress['stage'], string> = {
  program_lead: 'Open Targets Ontology · Workflow Coordinator',
  biology: 'Open Targets Platform GraphQL API',
  repurposing: 'EMBL-EBI ChEMBL REST API',
  evidence_critic: 'NCBI PubMed E-utilities · Gemini Grounded Synthesis',
};

export function WorkflowProgress({
  stages,
  isRunning,
  isCancelled = false,
  showDetails = false,
  onInspectWorkflow,
}: WorkflowProgressProps) {
  const orderedStages = [...stages].sort((a, b) => a.order - b.order);

  return (
    <section
      id="workflow-stages"
      aria-label="Multi-agent sequential workflow progress"
      className="space-y-5"
    >
      <div>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-700">
              Sequential 4-Stage Pipeline
            </h2>
            {isCancelled && !isRunning && (
              <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                Cancelled
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>
              {isRunning
                ? 'Executing live queries across Open Targets, ChEMBL, PubMed, and Gemini'
                : isCancelled
                  ? 'Run stopped by user — in-flight queries aborted'
                  : 'Live sequential execution across Open Targets, ChEMBL, PubMed, and Gemini'}
            </span>
            {onInspectWorkflow && (
              <button
                type="button"
                onClick={onInspectWorkflow}
                className="inline-flex items-center gap-1 font-medium text-sky-800 hover:text-sky-950 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Stage details</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-5 py-5 sm:px-6">
          <ol className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0">
            {orderedStages.map((stage, index) => {
              const styles = getStatusStyles(stage.status);
              const isStageCancelled =
                stage.status === 'warning' &&
                stage.summary?.toLowerCase().startsWith('cancelled');
              const statusLabel = isStageCancelled ? 'Cancelled' : styles.label;
              const isLast = index === orderedStages.length - 1;
              const compactMetric = extractCompactMetric(stage);
              const stepNum = `0${stage.order}`;

              return (
                <li
                  key={stage.stage}
                  title={stage.summary}
                  className={`relative flex flex-col gap-2 min-w-0 ${
                    !isLast ? 'lg:pr-6' : ''
                  }`}
                >
                  {/* Line 1: Semantic icon node + single stage numeral & status + connector */}
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`relative z-10 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${styles.nodeClass}`}
                      aria-hidden="true"
                    >
                      {stage.status === 'completed' ? (
                        <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                      ) : stage.status === 'running' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : stage.status === 'warning' ? (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      ) : stage.status === 'error' ? (
                        <X className="h-3.5 w-3.5 stroke-[2.5]" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                    </span>

                    <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                      <span className="font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                        {stepNum}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`text-xs font-semibold ${styles.statusTextClass}`}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    {/* Horizontal connector line to next stage on desktop */}
                    {!isLast && (
                      <div
                        aria-hidden="true"
                        className={`hidden lg:block h-[2px] flex-1 rounded-full transition-colors ${styles.connectorClass}`}
                      />
                    )}
                  </div>

                  {/* Line 2: Agent Name */}
                  <h3 className="font-display text-sm font-semibold text-slate-900 truncate pl-9.5 lg:pl-0">
                    {stage.label}
                  </h3>

                  {/* Line 3: 1 Compact Metric / Duration Chip */}
                  <div className="pl-9.5 lg:pl-0">
                    <span
                      className={`inline-flex max-w-full items-center truncate rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums ${styles.chipClass}`}
                    >
                      {compactMetric}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {/* Detailed Stage Breakdown (rendered exclusively on the dedicated Workflow screen) */}
      {showDetails && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 sm:px-6">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Stage Execution Log & Evidence Scope
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Sequential handoff records across all four deterministic stages and
              grounded Gemini interpretation.
            </p>
          </div>

          <ol className="divide-y divide-slate-100">
            {orderedStages.map((stage) => {
              const styles = getStatusStyles(stage.status);
              const isStageCancelled =
                stage.status === 'warning' &&
                stage.summary?.toLowerCase().startsWith('cancelled');
              const statusLabel = isStageCancelled ? 'Cancelled' : styles.label;
              const duration = formatDuration(stage.durationMs);

              return (
                <li
                  key={stage.stage}
                  className="px-5 py-4 sm:px-6 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                        Stage 0{stage.order}
                      </span>
                      <span className="font-display text-sm font-semibold text-slate-900">
                        {stage.label}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles.chipClass}`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700">
                      {stage.summary}
                    </p>
                    {stage.detail && (
                      <p className="text-xs leading-relaxed text-slate-500">
                        {stage.detail}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      Source: {STAGE_DATA_SOURCE[stage.stage]}
                    </p>
                  </div>

                  <div className="flex flex-row sm:flex-col items-end gap-1.5 font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                    <span>{duration ?? '—'}</span>
                    {stage.completedAt && (
                      <span className="text-slate-400">
                        {new Date(stage.completedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
