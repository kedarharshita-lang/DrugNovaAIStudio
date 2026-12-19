/**
 * Live 4-stage sequential workflow progress tracker.
 *
 * Displays the real-time execution status of:
 *   1. Program Lead Agent
 *   2. Biology Agent (Open Targets)
 *   3. Repurposing Agent (ChEMBL)
 *   4. Evidence Critic Agent (PubMed + Risk Audit)
 */

import { AlertTriangle, CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import type { AgentStageProgress } from '../../shared/types.ts';

interface WorkflowProgressProps {
  stages: AgentStageProgress[];
  isRunning: boolean;
}

function formatDuration(ms?: number): string | null {
  if (ms === undefined || ms === null) return null;
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function StatusIndicator({ status }: { status: AgentStageProgress['status'] }) {
  switch (status) {
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-800">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
          <span>Running</span>
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Completed</span>
        </span>
      );
    case 'warning':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Partial</span>
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700">
          <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Failed</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
          <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Queued</span>
        </span>
      );
  }
}

export function WorkflowProgress({ stages, isRunning }: WorkflowProgressProps) {
  const orderedStages = [...stages].sort((a, b) => a.order - b.order);

  return (
    <section
      id="workflow-stages"
      aria-label="Multi-agent sequential workflow progress"
      className="mx-auto max-w-[1360px] px-6 pt-7"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Sequential Research Workflow
        </h2>
        <p className="text-xs text-slate-500">
          {isRunning
            ? 'Executing live queries against Open Targets, ChEMBL, PubMed, and Gemini'
            : 'Four deterministic stages coordinated by the Program Lead Agent'}
        </p>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white md:grid-cols-2 md:divide-y-0 lg:grid-cols-4 lg:divide-x">
        {orderedStages.map((stage) => {
          const duration = formatDuration(stage.durationMs);
          const isActive = stage.status === 'running';

          return (
            <div
              key={stage.stage}
              className={`flex flex-col justify-between gap-3 p-4 transition-colors md:border-b md:border-slate-200 lg:border-b-0 ${
                isActive ? 'bg-sky-50/50' : 'bg-white'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                    Stage 0{stage.order}
                  </span>
                  <StatusIndicator status={stage.status} />
                </div>

                <h3 className="font-display text-sm font-semibold text-slate-900">
                  {stage.label}
                </h3>

                <p className="text-xs leading-relaxed text-slate-600">
                  {stage.summary}
                </p>
              </div>

              {(stage.detail || duration) && (
                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                  <span className="truncate font-mono text-[11px] text-slate-500">
                    {stage.detail || ' '}
                  </span>
                  {duration && (
                    <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                      {duration}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
