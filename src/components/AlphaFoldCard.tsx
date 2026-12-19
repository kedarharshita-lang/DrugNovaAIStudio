/**
 * Reusable On-Demand AlphaFold DB v6 Target Structure Metadata Card.
 *
 * Fetches GET /api/targets/:uniprotId/alphafold lazily when rendered,
 * displaying 2026 v6 metadata (entryId, sequenceStart–sequenceEnd,
 * mean pLDDT globalMetricValue, entry link, Download CIF / PDB links)
 * with a clean "Unavailable" fallback on 404 or timeout.
 */

import { useEffect, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import type { AlphaFoldStructureMetadata } from '../../shared/types.ts';
import { fetchAlphaFoldStructureApi } from '../services/apiClient.ts';
import { AlphaFold3DViewer } from './AlphaFold3DViewer.tsx';

interface AlphaFoldCardProps {
  uniprotId: string;
  targetSymbol?: string;
  compact?: boolean;
  onAuditUpdate?: (meta: AlphaFoldStructureMetadata, durationMs: number) => void;
}

function plddtBadgeStyle(score: number): { label: string; className: string } {
  if (score >= 90) {
    return {
      label: `pLDDT ${score.toFixed(1)} · Very High`,
      className: 'border-sky-300 bg-sky-50 text-sky-900',
    };
  }
  if (score >= 70) {
    return {
      label: `pLDDT ${score.toFixed(1)} · Confident`,
      className: 'border-cyan-200 bg-cyan-50 text-[#0E7490]',
    };
  }
  if (score >= 50) {
    return {
      label: `pLDDT ${score.toFixed(1)} · Low`,
      className: 'border-amber-200 bg-amber-50 text-amber-900',
    };
  }
  return {
    label: `pLDDT ${score.toFixed(1)} · Very Low`,
    className: 'border-rose-200 bg-rose-50 text-rose-800',
  };
}

export function AlphaFoldCard({
  uniprotId,
  targetSymbol,
  compact = false,
  onAuditUpdate,
}: AlphaFoldCardProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AlphaFoldStructureMetadata | null>(null);
  // Strictly collapsed by default and reset on every target switch (never auto-rendered)
  const [show3DView, setShow3DView] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const started = performance.now();
    setLoading(true);
    setData(null);
    setShow3DView(false);

    fetchAlphaFoldStructureApi(uniprotId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setLoading(false);
        onAuditUpdate?.(result, Math.round(performance.now() - started));
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') {
          return;
        }
        const fallback: AlphaFoldStructureMetadata = {
          available: false,
          uniprotAccession: uniprotId.trim().toUpperCase(),
          entryId: null,
          modelEntityId: null,
          sequenceStart: null,
          sequenceEnd: null,
          globalMetricValue: null,
          pdbUrl: null,
          cifUrl: null,
          entryUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(
            uniprotId.trim().toUpperCase()
          )}`,
          unavailableReason: 'AlphaFold DB v6 request failed or timed out.',
        };
        setData(fallback);
        setLoading(false);
        onAuditUpdate?.(fallback, Math.round(performance.now() - started));
      });

    return () => controller.abort();
  }, [uniprotId, onAuditUpdate]);

  const hasCoordinateFile = Boolean(data?.available && (data.pdbUrl || data.cifUrl));
  const preferredFormat: 'pdb' | 'cif' = data?.pdbUrl ? 'pdb' : 'cif';

  return (
    <div
      className={`rounded-lg border border-cyan-200/80 bg-gradient-to-br from-cyan-50/50 via-white to-slate-50/70 ${
        compact ? 'p-3 space-y-2' : 'p-4 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
          <Box className="h-3.5 w-3.5 text-[#0E7490]" aria-hidden="true" />
          <span>AlphaFold Structure (v6)</span>
          {targetSymbol && (
            <span className="font-mono text-[11px] font-medium text-slate-500">
              · {targetSymbol}
            </span>
          )}
        </div>
        <span className="font-mono text-[10.5px] text-slate-500">
          UniProt {uniprotId}
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 py-1 text-xs text-slate-500">
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-[#0E7490]"
            aria-hidden="true"
          />
          <span>Fetching AlphaFold DB v6 metadata on demand…</span>
        </div>
      )}

      {!loading && data && !data.available && (
        <div className="space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
              Unavailable
            </span>
            <span className="text-[11px] text-slate-500">
              {data.unavailableReason ||
                `No AlphaFold v6 structure available for ${data.uniprotAccession}.`}
            </span>
          </div>
          <a
            href={data.entryUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0E7490] hover:underline"
          >
            <span>Check AlphaFold DB entry</span>
            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
          </a>
        </div>
      )}

      {!loading && data && data.available && (
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {data.entryId && (
              <span className="font-mono text-[11px] font-semibold text-[#0F172A]">
                {data.entryId}
              </span>
            )}
            {data.sequenceStart !== null && data.sequenceEnd !== null && (
              <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                Residues {data.sequenceStart}–{data.sequenceEnd}
              </span>
            )}
            {data.globalMetricValue !== null && (
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
                  plddtBadgeStyle(data.globalMetricValue).className
                }`}
              >
                {plddtBadgeStyle(data.globalMetricValue).label}
              </span>
            )}
          </div>

          {data.modelEntityId && data.modelEntityId !== data.entryId && (
            <p className="font-mono text-[10.5px] text-slate-500">
              Model entity: {data.modelEntityId}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {hasCoordinateFile && (
              <button
                type="button"
                aria-expanded={show3DView}
                onClick={() => setShow3DView((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  show3DView
                    ? 'border-[#0E7490] bg-[#0E7490] text-white hover:bg-[#082F49]'
                    : 'border-cyan-300 bg-white text-[#0E7490] hover:bg-cyan-50'
                }`}
              >
                <Box className="h-3 w-3" aria-hidden="true" />
                <span>3D View (Apo)</span>
                {show3DView ? (
                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            )}

            <a
              href={data.entryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-cyan-200 bg-cyan-50/80 px-2.5 py-1 text-[11px] font-semibold text-[#0E7490] hover:bg-cyan-100 transition-colors"
            >
              <span>AlphaFold DB Entry</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>

            {data.cifUrl && (
              <a
                href={data.cifUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-cyan-300 hover:text-[#0E7490] transition-colors"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download CIF</span>
              </a>
            )}

            {data.pdbUrl && (
              <a
                href={data.pdbUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-cyan-300 hover:text-[#0E7490] transition-colors"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download PDB</span>
              </a>
            )}
          </div>

          {show3DView && hasCoordinateFile && (
            <AlphaFold3DViewer
              key={`${data.uniprotAccession}:${preferredFormat}`}
              uniprotId={data.uniprotAccession}
              entryId={data.entryId}
              preferredFormat={preferredFormat}
              entryUrl={data.entryUrl}
              cifUrl={data.cifUrl}
              pdbUrl={data.pdbUrl}
            />
          )}
        </div>
      )}
    </div>
  );
}
