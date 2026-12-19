/**
 * Lazy-loaded 3Dmol.js Apo Protein Structure Preview.
 *
 * Mounted ONLY when the user explicitly toggles "3D View (Apo)" inside the
 * secondary AlphaFold Structure (v6) card. Dynamically imports 3Dmol.js 3.0.0,
 * fetches verified PDB/mmCIF coordinates strictly via DrugNova's allowlisted
 * backend proxy (/api/targets/:uniprotId/alphafold/structure), applies cartoon
 * styling colored by per-residue AlphaFold pLDDT confidence (B-factor), and
 * disposes WebGL resources cleanly on collapse, target switch, or unmount.
 */

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { fetchAlphaFoldStructureFileApi } from '../services/apiClient.ts';

interface AlphaFold3DViewerProps {
  uniprotId: string;
  entryId?: string | null;
  preferredFormat: 'pdb' | 'cif';
  entryUrl: string;
  cifUrl: string | null;
  pdbUrl: string | null;
}

interface Minimal3DmolViewer {
  addModel?: (data: string, format: string) => unknown;
  setStyle?: (sel: Record<string, unknown>, style: Record<string, unknown>) => void;
  setBackgroundColor?: (color: string | number, alpha?: number) => void;
  zoomTo?: () => void;
  render?: () => void;
  resize?: () => void;
  clear?: () => void;
  destroy?: () => void;
}

interface Minimal3DmolModule {
  createViewer?: (
    element: HTMLElement,
    config?: Record<string, unknown>
  ) => Minimal3DmolViewer;
  default?: {
    createViewer?: (
      element: HTMLElement,
      config?: Record<string, unknown>
    ) => Minimal3DmolViewer;
  };
}

function isWebGLSupported(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    if (!gl) return false;
    const loseExt = (gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context');
    loseExt?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function getPlddtColor(atom: { b?: number }): string {
  const b = typeof atom?.b === 'number' ? atom.b : 50;
  if (b >= 90) return '#0053D6'; // Very high confidence
  if (b >= 70) return '#65CBF3'; // Confident
  if (b >= 50) return '#FFDB13'; // Low
  return '#FF7D45'; // Very low
}

function disposeViewerContainer(
  viewer: Minimal3DmolViewer | null,
  container: HTMLDivElement | null
): void {
  if (viewer) {
    try {
      viewer.clear?.();
    } catch {
      // Ignore cleanup errors
    }
    try {
      viewer.destroy?.();
    } catch {
      // Fallback for builds without destroy()
    }
  }

  if (container) {
    try {
      const canvases = container.querySelectorAll('canvas');
      canvases.forEach((canvas) => {
        try {
          const gl =
            canvas.getContext('webgl2') ||
            canvas.getContext('webgl') ||
            canvas.getContext('experimental-webgl');
          const loseExt = (gl as WebGLRenderingContext | null)?.getExtension?.(
            'WEBGL_lose_context'
          );
          loseExt?.loseContext();
        } catch {
          // Ignore already-lost context
        }
      });
    } catch {
      // Ignore DOM inspection errors
    }
    container.innerHTML = '';
  }
}

export function AlphaFold3DViewer({
  uniprotId,
  entryId,
  preferredFormat,
  entryUrl,
  cifUrl,
  pdbUrl,
}: AlphaFold3DViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Minimal3DmolViewer | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedFormat, setLoadedFormat] = useState<'pdb' | 'cif'>(preferredFormat);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const containerEl = containerRef.current;

    setStatus('loading');
    setErrorMsg(null);

    const mountViewer = async () => {
      if (!isWebGLSupported()) {
        throw new Error(
          'WebGL is unavailable or disabled in this browser context.'
        );
      }

      const [structure, rawModule] = await Promise.all([
        fetchAlphaFoldStructureFileApi(uniprotId, preferredFormat, controller.signal),
        import('3dmol') as Promise<Minimal3DmolModule>,
      ]);

      if (!active || controller.signal.aborted) return;

      const createViewer =
        rawModule?.createViewer ?? rawModule?.default?.createViewer;

      if (typeof createViewer !== 'function') {
        throw new Error('3Dmol.js createViewer API could not be initialized.');
      }

      if (!containerEl) {
        throw new Error('3D structure viewport container was not mounted.');
      }

      // Clean any prior canvas before creating a new WebGL context
      disposeViewerContainer(viewerRef.current, containerEl);
      viewerRef.current = null;

      const viewer = createViewer(containerEl, {
        backgroundColor: '#F8FAFC',
        antialias: true,
      });

      if (!viewer || typeof viewer.addModel !== 'function') {
        throw new Error('3Dmol.js viewer instance could not be created.');
      }

      viewerRef.current = viewer;

      // 3Dmol parses 'pdb' and 'cif' (mmCIF) natively
      viewer.addModel(structure.content, structure.format);
      viewer.setStyle?.(
        {},
        {
          cartoon: {
            colorfunc: getPlddtColor,
          },
        }
      );
      viewer.setBackgroundColor?.('#F8FAFC', 1);
      viewer.resize?.();
      viewer.zoomTo?.();
      viewer.render?.();

      if (active) {
        setLoadedFormat(structure.format);
        setStatus('ready');
      }
    };

    mountViewer().catch((err) => {
      if (!active || controller.signal.aborted || (err as Error)?.name === 'AbortError') {
        return;
      }
      disposeViewerContainer(viewerRef.current, containerEl);
      viewerRef.current = null;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to render 3D AlphaFold structure preview.'
      );
      setStatus('error');
    });

    return () => {
      active = false;
      controller.abort();
      disposeViewerContainer(viewerRef.current, containerEl);
      viewerRef.current = null;
    };
  }, [uniprotId, preferredFormat]);

  const handleResetView = () => {
    try {
      viewerRef.current?.zoomTo?.();
      viewerRef.current?.render?.();
    } catch {
      // Ignore reset errors if context lost
    }
  };

  return (
    <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
      {/* Explicit apo-structure scientific disclaimer bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
          <span>Predicted apo structure (no docked ligand/binding pose)</span>
        </span>
        {status === 'ready' && (
          <button
            type="button"
            onClick={handleResetView}
            title="Reset 3D camera"
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:border-cyan-300 hover:text-[#0E7490] cursor-pointer"
          >
            <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Sized 3Dmol WebGL viewport OR graceful fallback */}
      {status === 'error' ? (
        <div
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950 space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold text-amber-900">
                3D structure preview unavailable
              </p>
              <p className="text-[11px] leading-relaxed text-amber-900/90">
                {errorMsg ||
                  'WebGL rendering or coordinate proxy failed. Use the verified AlphaFold DB links below to inspect the structure.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <a
              href={entryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-cyan-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0E7490] hover:bg-cyan-50"
            >
              <span>AlphaFold DB Entry</span>
              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
            </a>
            {cifUrl && (
              <a
                href={cifUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-[#0E7490]"
              >
                <Download className="h-2.5 w-2.5" aria-hidden="true" />
                <span>CIF</span>
              </a>
            )}
            {pdbUrl && (
              <a
                href={pdbUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-[#0E7490]"
              >
                <Download className="h-2.5 w-2.5" aria-hidden="true" />
                <span>PDB</span>
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="relative h-[240px] w-full overflow-hidden rounded-md border border-slate-200 bg-[#F8FAFC]">
          <div
            ref={containerRef}
            className="h-full w-full relative"
            aria-label={`Interactive 3D AlphaFold predicted apo structure for ${
              entryId || uniprotId
            }`}
          />

          {status === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#F8FAFC]/90 text-xs text-slate-600">
              <Loader2
                className="h-5 w-5 animate-spin text-[#0E7490]"
                aria-hidden="true"
              />
              <span>
                Loading {preferredFormat.toUpperCase()} coordinates via DrugNova
                proxy…
              </span>
            </div>
          )}

          {status === 'ready' && (
            <div className="pointer-events-none absolute bottom-1.5 left-2 right-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
              <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono border border-slate-200/80">
                {entryId || uniprotId} · {loadedFormat.toUpperCase()} · Drag to
                rotate · Scroll to zoom
              </span>
            </div>
          )}
        </div>
      )}

      {/* AlphaFold pLDDT confidence color legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
        <span className="font-medium text-slate-600">pLDDT confidence:</span>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: '#0053D6' }}
              aria-hidden="true"
            />
            <span>&ge;90</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: '#65CBF3' }}
              aria-hidden="true"
            />
            <span>70–90</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: '#FFDB13' }}
              aria-hidden="true"
            />
            <span>50–70</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: '#FF7D45' }}
              aria-hidden="true"
            />
            <span>&lt;50</span>
          </span>
        </div>
      </div>
    </div>
  );
}
