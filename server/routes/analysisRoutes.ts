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
import type { AnalysisRequest, AnalysisStreamEvent } from '../../shared/types.ts';

export const analysisRouter = Router();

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

  try {
    const results = await searchDiseases(rawQuery, 8);
    res.json({ results });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Disease search failed';
    logger.error('analysisRoutes', 'Disease search endpoint error', { message });
    res.status(502).json({ error: message });
  }
});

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

  if (!wantsStream) {
    try {
      const report = await runMultiAgentWorkflow(parsed.data);
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Multi-agent analysis failed';
      logger.error('analysisRoutes', 'Analysis run failed (JSON mode)', { message });
      res.status(502).json({ error: message });
    }
    return;
  }

  // Server-Sent Events mode for live sequential 4-stage progress tracking
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
    }
  });

  const sendEvent = (payload: AnalysisStreamEvent) => {
    if (closed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const report = await runMultiAgentWorkflow(parsed.data, {
      onStage: (stage) => sendEvent({ type: 'stage', stage }),
      onLog: (stage, message) => sendEvent({ type: 'log', stage, message }),
    });
    sendEvent({ type: 'complete', report });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Multi-agent analysis failed';
    logger.error('analysisRoutes', 'Analysis run failed (SSE mode)', { message });
    sendEvent({ type: 'error', message });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});
