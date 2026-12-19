/**
 * Express API routes for DrugNova.
 *
 * All external biological API calls (Open Targets, ChEMBL, PubMed) and
 * Gemini AI synthesis remain strictly behind these server-side endpoints.
 */

import { Router, type Request, type Response } from 'express';
import { config, DEMO_DISEASE_PRESETS } from '../config.ts';
import { logger } from '../logger.ts';
import { runMultiAgentWorkflow } from '../agents/programLeadAgent.ts';
import {
  isValidDiseaseOntologyId,
  searchDiseases,
} from '../services/openTargetsService.ts';
import {
  fetchAlphaFoldStructureFile,
  fetchAlphaFoldStructureMetadata,
  normalizeAndValidateUniprotId,
  normalizeStructureFormat,
} from '../services/alphafoldService.ts';
import {
  fetchChembl2DStructureImage,
  validateChemblId,
} from '../services/chemblImageService.ts';
import { ExternalApiError, isAbortError } from '../services/httpClient.ts';
import type { AnalysisRequest, AnalysisStreamEvent } from '../../shared/types.ts';

export const analysisRouter = Router();

function createRequestAbortController(req: Request, res: Response): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const abortIfOpen = () => {
    if (!res.writableEnded && !controller.signal.aborted) {
      controller.abort();
    }
  };
  req.on('aborted', abortIfOpen);
  res.on('close', abortIfOpen);

  return {
    controller,
    cleanup: () => {
      req.off('aborted', abortIfOpen);
      res.off('close', abortIfOpen);
    },
  };
}

analysisRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'DrugNova API',
    geminiConfigured: Boolean(config.gemini.apiKey),
    timestamp: new Date().toISOString(),
  });
});

analysisRouter.get('/diseases/presets', (_req: Request, res: Response) => {
  res.json({ presets: DEMO_DISEASE_PRESETS });
});

analysisRouter.get('/diseases/search', async (req: Request, res: Response) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (rawQuery.length < 2) {
    res.json({ results: [] });
    return;
  }
  if (rawQuery.length > 120) {
    res.status(400).json({ error: 'Search query must be 120 characters or fewer.' });
    return;
  }

  const { controller, cleanup } = createRequestAbortController(req, res);
  try {
    const results = await searchDiseases(rawQuery, 8, controller.signal);
    if (!res.writableEnded) {
      res.json({ results });
    }
  } catch (err) {
    if (isAbortError(err) || controller.signal.aborted) {
      return;
    }
    const message = err instanceof Error ? err.message : 'Disease search failed';
    logger.error('analysisRoutes', 'Disease search endpoint error', { message });
    if (!res.writableEnded) {
      res.status(502).json({ error: message });
    }
  } finally {
    cleanup();
  }
});

analysisRouter.get(
  '/targets/:uniprotId/alphafold',
  async (req: Request, res: Response) => {
    const rawUniprotId =
      typeof req.params.uniprotId === 'string' ? req.params.uniprotId : '';
    const validId = normalizeAndValidateUniprotId(rawUniprotId);

    if (!validId) {
      res.status(400).json({
        error:
          'Invalid UniProt accession. Expected a standard UniProt ID such as P68871 or Q9Y6K9.',
      });
      return;
    }

    const { controller, cleanup } = createRequestAbortController(req, res);
    try {
      const metadata = await fetchAlphaFoldStructureMetadata(
        validId,
        controller.signal
      );
      if (!res.writableEnded) {
        res.json(metadata);
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'AlphaFold DB v6 lookup failed';
      logger.error('analysisRoutes', 'AlphaFold endpoint error', {
        uniprotId: validId,
        message,
      });
      if (!res.writableEnded) {
        res.status(502).json({ error: message });
      }
    } finally {
      cleanup();
    }
  }
);

analysisRouter.get(
  '/targets/:uniprotId/alphafold/structure',
  async (req: Request, res: Response) => {
    const rawUniprotId =
      typeof req.params.uniprotId === 'string' ? req.params.uniprotId : '';
    const validId = normalizeAndValidateUniprotId(rawUniprotId);

    if (!validId) {
      res.status(400).json({
        error:
          'Invalid UniProt accession. Expected a standard UniProt ID such as P68871 or Q9Y6K9.',
      });
      return;
    }

    const format = normalizeStructureFormat(req.query.format);
    if (!format) {
      res.status(400).json({
        error: 'Invalid structure format. Supported formats are "pdb" or "cif".',
      });
      return;
    }

    const { controller, cleanup } = createRequestAbortController(req, res);
    try {
      const structure = await fetchAlphaFoldStructureFile(
        validId,
        format,
        controller.signal
      );

      if (res.writableEnded) return;

      if (!structure) {
        res.status(404).json({
          error: `No AlphaFold DB v6 coordinate file available for UniProt ${validId}.`,
        });
        return;
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Structure-Format', structure.format);
      res.setHeader('X-Structure-UniProt', structure.uniprotAccession);
      if (structure.entryId) {
        res.setHeader('X-Structure-Entry-Id', structure.entryId);
      }
      res.setHeader('Cache-Control', 'private, max-age=1800');
      res.send(structure.content);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      const statusCode =
        err instanceof ExternalApiError && err.statusCode === 413 ? 413 : 502;
      const message =
        err instanceof Error
          ? err.message
          : 'AlphaFold DB v6 structure proxy failed';
      logger.warn('analysisRoutes', 'AlphaFold structure proxy error', {
        uniprotId: validId,
        format,
        message,
      });
      if (!res.writableEnded) {
        res.status(statusCode).json({ error: message });
      }
    } finally {
      cleanup();
    }
  }
);

analysisRouter.get(
  '/chembl/image/:chemblId',
  async (req: Request, res: Response) => {
    const rawChemblId =
      typeof req.params.chemblId === 'string' ? req.params.chemblId : '';
    const validChemblId = validateChemblId(rawChemblId);

    if (!validChemblId) {
      res.status(400).json({
        available: false,
        error: 'Invalid ChEMBL ID. Expected format matching /^CHEMBL\\d+$/ (e.g., CHEMBL25).',
      });
      return;
    }

    const { controller, cleanup } = createRequestAbortController(req, res);
    try {
      const result = await fetchChembl2DStructureImage(
        validChemblId,
        controller.signal
      );

      if (res.writableEnded) return;

      if (!result.available) {
        res.status(result.statusCode).json({
          available: false,
          chemblId: validChemblId,
          error: result.reason,
        });
        return;
      }

      res.setHeader('Content-Type', result.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; sandbox"
      );
      res.setHeader('Cache-Control', 'private, max-age=1800');
      res.setHeader('X-ChEMBL-Image-Cache', result.cached ? 'HIT' : 'MISS');
      res.send(result.data);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'ChEMBL 2D image proxy failed';
      logger.warn('analysisRoutes', 'ChEMBL 2D image endpoint error', {
        chemblId: validChemblId,
        message,
      });
      if (!res.writableEnded) {
        res.status(502).json({
          available: false,
          chemblId: validChemblId,
          error: message,
        });
      }
    } finally {
      cleanup();
    }
  }
);

function parseAnalysisRequest(body: unknown): {
  valid: true;
  data: AnalysisRequest;
} | {
  valid: false;
  error: string;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const diseaseName = typeof record.diseaseName === 'string' ? record.diseaseName.trim() : '';
  if (diseaseName.length < 2 || diseaseName.length > 160) {
    return {
      valid: false,
      error: 'Please enter a valid disease name between 2 and 160 characters.',
    };
  }

  const optionalId = (value: unknown, fieldName: string): string | undefined | { error: string } => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string') {
      return { error: `${fieldName} must be a string.` };
    }
    const trimmed = value.trim();
    if (!isValidDiseaseOntologyId(trimmed)) {
      return {
        error: `${fieldName} ("${trimmed}") is not a valid ontology identifier (expected e.g. MONDO_0011382 or EFO_0700066).`,
      };
    }
    return trimmed;
  };

  const diseaseId = optionalId(record.diseaseId, 'diseaseId');
  if (typeof diseaseId === 'object') return { valid: false, error: diseaseId.error };

  const efoId = optionalId(record.efoId, 'efoId');
  if (typeof efoId === 'object') return { valid: false, error: efoId.error };

  const mondoId = optionalId(record.mondoId, 'mondoId');
  if (typeof mondoId === 'object') return { valid: false, error: mondoId.error };

  const parseBoundedInt = (val: unknown, fallback: number, min: number, max: number): number => {
    if (val === undefined || val === null) return fallback;
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(Math.max(Math.round(num), min), max);
  };

  const maxTargets = parseBoundedInt(
    record.maxTargets,
    config.limits.defaultMaxTargets,
    3,
    config.limits.maxAllowedTargets
  );
  const maxCandidates = parseBoundedInt(
    record.maxCandidates,
    config.limits.defaultMaxCandidates,
    3,
    config.limits.maxAllowedCandidates
  );

  return {
    valid: true,
    data: {
      diseaseName,
      diseaseId,
      efoId,
      mondoId,
      maxTargets,
      maxCandidates,
    },
  };
}

analysisRouter.post('/analysis/run', async (req: Request, res: Response) => {
  const parsed = parseAnalysisRequest(req.body);
  if (!parsed.valid) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const wantsStream =
    req.headers.accept?.includes('text/event-stream') || req.query.stream === 'true';

  const { controller: runAbortController, cleanup } = createRequestAbortController(
    req,
    res
  );

  if (!wantsStream) {
    try {
      const report = await runMultiAgentWorkflow(parsed.data, {
        signal: runAbortController.signal,
      });
      if (!res.writableEnded) {
        res.json(report);
      }
    } catch (err) {
      if (isAbortError(err) || runAbortController.signal.aborted) {
        logger.info('analysisRoutes', 'Analysis run cancelled by client (JSON mode)', {
          diseaseName: parsed.data.diseaseName,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Multi-agent analysis failed';
      logger.error('analysisRoutes', 'Analysis run failed (JSON mode)', { message });
      if (!res.writableEnded) {
        res.status(502).json({ error: message });
      }
    } finally {
      cleanup();
    }
    return;
  }

  // Server-Sent Events mode for live sequential 4-stage progress tracking
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (payload: AnalysisStreamEvent) => {
    if (runAbortController.signal.aborted || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const report = await runMultiAgentWorkflow(parsed.data, {
      onStage: (stage) => sendEvent({ type: 'stage', stage }),
      onLog: (stage, message) => sendEvent({ type: 'log', stage, message }),
      signal: runAbortController.signal,
    });
    sendEvent({ type: 'complete', report });
  } catch (err) {
    if (isAbortError(err) || runAbortController.signal.aborted) {
      logger.info('analysisRoutes', 'Analysis run cancelled by client (SSE mode)', {
        diseaseName: parsed.data.diseaseName,
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Multi-agent analysis failed';
    logger.error('analysisRoutes', 'Analysis run failed (SSE mode)', { message });
    sendEvent({ type: 'error', message });
  } finally {
    cleanup();
    if (!res.writableEnded) {
      res.end();
    }
  }
});
