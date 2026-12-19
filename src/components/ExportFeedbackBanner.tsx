/**
 * Export status feedback banner surfaced in both Header and Provenance screens.
 *
 * Shows success, sandboxed-iframe fallback, or error feedback for Export JSON
 * (`drugnova-run-v2.json`) and Print / Save PDF, including one-click Copy JSON
 * and direct manual download link controls when JSON export runs.
 */

import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  X,
} from 'lucide-react';
import type { ExportFeedbackState } from '../services/reportPersistence.ts';

interface ExportFeedbackBannerProps {
  feedback: ExportFeedbackState;
  onCopyJson: () => void;
  onDismiss: () => void;
  compact?: boolean;
}

export function ExportFeedbackBanner({
  feedback,
  onCopyJson,
  onDismiss,
  compact = false,
}: ExportFeedbackBannerProps) {
  const toneClasses =
    feedback.tone === 'success'
      ? 'border-emerald-200 bg-emerald-50/90 text-emerald-950'
      : feedback.tone === 'warning'
        ? 'border-amber-200 bg-amber-50/90 text-amber-950'
        : 'border-rose-200 bg-rose-50/90 text-rose-950';

  const Icon =
    feedback.tone === 'success'
      ? CheckCircle2
      : feedback.tone === 'warning'
        ? AlertTriangle
        : AlertCircle;

  const iconClass =
    feedback.tone === 'success'
      ? 'text-emerald-700'
      : feedback.tone === 'warning'
        ? 'text-amber-700'
        : 'text-rose-700';

  return (
    <div
      role="status"
      className={`rounded-xl border text-xs print-hidden ${toneClasses} ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <Icon
            className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`}
            aria-hidden="true"
          />
          <p className="leading-relaxed">{feedback.message}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {feedback.kind === 'json' && feedback.blobUrl && feedback.filename && (
            <a
              href={feedback.blobUrl}
              download={feedback.filename}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:border-cyan-400 hover:text-[#0E7490] transition-colors whitespace-nowrap"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download {feedback.filename}</span>
            </a>
          )}

          {feedback.kind === 'json' && feedback.jsonText && (
            <button
              type="button"
              onClick={onCopyJson}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:border-cyan-400 hover:text-[#0E7490] transition-colors whitespace-nowrap cursor-pointer"
            >
              {feedback.copied ? (
                <>
                  <Check
                    className="h-3 w-3 text-emerald-600"
                    aria-hidden="true"
                  />
                  <span>Copied JSON</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy JSON</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss export status notice"
            className="inline-flex items-center justify-center rounded-md p-1 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
