/**
 * Collapsed-by-default 2D Chemical Structure toggle backed by DrugNova's
 * on-demand backend proxy (`GET /api/chembl/image/:chemblId`).
 *
 * Never auto-fetches during the main pipeline run or graph node selection.
 * Renders the verified SVG/PNG inside a sandboxed `<img>` element (never
 * raw HTML/SVG injection) with a graceful fallback for biologics/antibodies/
 * cell or gene therapies that have no 2D small-molecule structure.
 */

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Hexagon, Loader2 } from 'lucide-react';

interface Chembl2DStructureToggleProps {
  chemblId: string;
  drugName: string;
  compact?: boolean;
}

type FetchStatus = 'idle' | 'loading' | 'loaded' | 'unavailable';

const CLIENT_CHEMBL_ID_REGEX = /^CHEMBL\d+$/;

export function Chembl2DStructureToggle({
  chemblId,
  drugName,
  compact = false,
}: Chembl2DStructureToggleProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState<FetchStatus>('idle');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  // Always reset to collapsed when switching drugs (e.g., Network inspector selection)
  useEffect(() => {
    setIsOpen(false);
    setStatus('idle');
    setObjectUrl(null);
  }, [chemblId]);

  useEffect(() => {
    if (!isOpen) return;

    if (!CLIENT_CHEMBL_ID_REGEX.test(chemblId)) {
      setStatus('unavailable');
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    setStatus('loading');
    setObjectUrl(null);

    fetch(`/api/chembl/image/${encodeURIComponent(chemblId)}`, {
      method: 'GET',
      headers: {
        Accept: 'image/svg+xml, image/png;q=0.9',
      },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const contentType = (response.headers.get('content-type') || '')
          .split(';')[0]
          ?.trim()
          .toLowerCase();
        if (contentType !== 'image/svg+xml' && contentType !== 'image/png') {
          throw new Error('Unexpected content type');
        }
        const blob = await response.blob();
        if (blob.size === 0) {
          throw new Error('Empty image');
        }
        return blob;
      })
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
        setStatus('loaded');
      })
      .catch((err) => {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setObjectUrl(null);
        setStatus('unavailable');
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isOpen, chemblId]);

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2'}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className={`inline-flex items-center gap-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer print-hidden ${
          isOpen
            ? 'border-cyan-300 bg-cyan-50 text-[#0E7490]'
            : 'border-slate-200 bg-white text-slate-600 hover:border-cyan-300 hover:text-slate-900'
        } ${compact ? 'px-2 py-1' : 'px-2.5 py-1'}`}
      >
        <Hexagon className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>2D Structure</span>
        {isOpen ? (
          <ChevronUp className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        )}
      </button>

      {isOpen && (
        <div
          className={`rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2 ${
            compact ? 'w-full' : 'max-w-xs'
          }`}
        >
          {status === 'loading' && (
            <div className="flex items-center justify-center gap-2 rounded-md bg-white p-4 text-xs text-slate-500 border border-slate-100">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7490]" aria-hidden="true" />
              <span>Loading 2D structure…</span>
            </div>
          )}

          {status === 'loaded' && objectUrl && (
            <div className="space-y-1.5">
              <div className="bg-white rounded-md p-2 border border-slate-200/80 flex items-center justify-center">
                <img
                  src={objectUrl}
                  alt={`2D chemical structure of ${drugName} (${chemblId})`}
                  onError={() => setStatus('unavailable')}
                  className={`mx-auto w-auto object-contain ${
                    compact ? 'max-h-36' : 'max-h-40'
                  }`}
                />
              </div>
              <p className="text-center text-[10.5px] text-slate-500">
                2D chemical structure (ChEMBL)
              </p>
            </div>
          )}

          {status === 'unavailable' && (
            <div className="rounded-md bg-white p-3 border border-slate-200/80 text-center space-y-1">
              <p className="text-[11px] font-medium text-slate-600">
                No 2D structure available (e.g., biologic/cell therapy)
              </p>
              <p className="font-mono text-[10px] text-slate-400">
                {chemblId}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
