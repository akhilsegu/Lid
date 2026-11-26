import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createLidApp } from './index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.LID_API_PORT ?? process.env.PORT ?? 3001);
const dbPath = process.env.LID_DB_PATH ?? './lid.db';
const sweepIntervalMs = Number(process.env.LID_SWEEP_INTERVAL_MS ?? 30_000);

if (dbPath !== ':memory:') {
  mkdirSync(dirname(resolve(dbPath)), { recursive: true });
}

const { app, service, db } = createLidApp({ dbPath });

// Serve built Thin Web UI bundle when present (unified single-container deployment)
const webDistDir = resolve(
  process.env.LID_WEB_DIST_DIR ?? resolve(__dirname, '../../web/dist'),
);
const indexHtmlPath = resolve(webDistDir, 'index.html');

if (existsSync(indexHtmlPath)) {
  const staticRoot = relative(process.cwd(), webDistDir) || '.';
  app.use('/assets/*', serveStatic({ root: staticRoot }));
  app.use('/favicon.ico', serveStatic({ root: staticRoot }));

  const indexHtml = readFileSync(indexHtmlPath, 'utf8');
  for (const spaRoute of ['/', '/worker', '/worker/*', '/tasks', '/create']) {
    app.get(spaRoute, (c) => {
      c.header(
        'Link',
        '</llms.txt>; rel="alternate"; type="text/markdown", </openapi.json>; rel="describedby"; type="application/json", </.well-known/agent.json>; rel="agent-card"; type="application/json", </.well-known/lid.json>; rel="manifest"; type="application/json"',
      );
      return c.html(indexHtml);
    });
  }
}

const sweepTimer = setInterval(() => {
  try {
    service.runMaintenanceSweep();
  } catch (err) {
    console.error('[LID Sweeper Error]', err);
  }
}, sweepIntervalMs);
sweepTimer.unref();

const server = serve({ fetch: app.fetch, port }, (info) => {
  const uiStatus = existsSync(indexHtmlPath) ? ` + Web UI (${webDistDir})` : '';
  console.log(
    `LID v0.1 server listening on http://0.0.0.0:${info.port} (db: ${dbPath})${uiStatus}`,
  );
});

const shutdown = (signal: string) => {
  console.log(`\n[LID] Received ${signal}; flushing SQLite WAL and shutting down...`);
  clearInterval(sweepTimer);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore if already closed
    }
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
