/**
 * DrugNova Express server entry point.
 *
 * Serves backend API routes under /api/* and mounts Vite middleware in
 * development (or static dist/ assets in production) on port 3000.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './server/config.ts';
import { logger } from './server/logger.ts';
import { analysisRouter } from './server/routes/analysisRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Mount API routes strictly before SPA fallback
  app.use('/api', analysisRouter);

  // Unknown API routes return structured JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const isProd = config.server.nodeEnv === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      logger.warn('server', 'dist/ directory not found in production mode');
    }
  }

  app.listen(config.server.port, '0.0.0.0', () => {
    logger.info('server', `DrugNova server listening on port ${config.server.port}`, {
      mode: config.server.nodeEnv,
      geminiConfigured: Boolean(config.gemini.apiKey),
    });
  });
}

startServer().catch((err) => {
  logger.error('server', 'Fatal startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
