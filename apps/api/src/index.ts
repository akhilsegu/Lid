import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { LidError } from '@lid/protocol';
import {
  createLidDatabase,
  type LidDatabase,
  type PostgresSyncBridge,
} from '@lid/db';
import { LidService } from './service.js';
import { createPrincipalRoutes } from './routes/principals.js';
import { createParticipantRoutes } from './routes/participants.js';
import { createOrgRoutes } from './routes/orgs.js';
import { createTaskRoutes } from './routes/tasks.js';
import { createMaintenanceRoutes } from './routes/maintenance.js';
import { registerRemoteMcpAndDiscovery } from './routes/mcp.js';
import { registerAgentDiscoverySuite } from './routes/discovery.js';
import {
  getBaseDefiConfig,
  type BaseUsdcVerifierFn,
  type WalletSignatureVerifierFn,
} from './defi.js';

export * from './service.js';
export * from './gates.js';
export * from './demo-seed.js';
export * from './defi.js';

export interface StorageStatusInfo {
  mode: 'POSTGRES_SYNC' | 'SQLITE_LOCAL';
  persistent: boolean;
}

export interface CreateLidAppOptions {
  db?: LidDatabase;
  dbPath?: string;
  now?: () => Date;
  verifyUsdcTransfer?: BaseUsdcVerifierFn;
  verifyWalletSignature?: WalletSignatureVerifierFn;
  pgSync?: PostgresSyncBridge;
  storageInfo?: StorageStatusInfo;
}

export function createLidApp(options: CreateLidAppOptions = {}) {
  const dbPath = options.dbPath ?? ':memory:';
  const db = options.db ?? createLidDatabase(dbPath);
  const service = new LidService({
    db,
    now: options.now,
    verifyUsdcTransfer: options.verifyUsdcTransfer,
    verifyWalletSignature: options.verifyWalletSignature,
  });

  const pgSync = options.pgSync;
  const storageInfo: StorageStatusInfo = options.storageInfo ?? {
    mode: pgSync ? 'POSTGRES_SYNC' : 'SQLITE_LOCAL',
    persistent: Boolean(pgSync) || (!dbPath.startsWith('/tmp') && dbPath !== ':memory:'),
  };

  const app = new Hono();
  app.use('*', cors());
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  // Durably flush committed mutations to PostgreSQL BEFORE returning HTTP responses
  if (pgSync) {
    app.use('/v1/*', async (c, next) => {
      await next();
      if (db.mutationVersion !== pgSync.lastSyncedVersion) {
        await pgSync.flush(db);
      }
    });
    app.use('/mcp', async (c, next) => {
      await next();
      if (db.mutationVersion !== pgSync.lastSyncedVersion) {
        await pgSync.flush(db);
      }
    });
  }

  app.use(
    '/v1/*',
    bodyLimit({
      maxSize: 1024 * 1024, // 1 MiB max JSON body
      onError: (c) =>
        c.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Request payload exceeds 1 MiB limit' } },
          413,
        ),
    }),
  );

  app.onError((err, c) => {
    if (err instanceof LidError) {
      return c.json(err.toJSON(), err.httpStatus as 400 | 401 | 403 | 404 | 409 | 500);
    }
    if (err instanceof SyntaxError) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON request body' } },
        400,
      );
    }
    console.error('[LID API Error]', err);
    return c.json(
      { error: { code: 'INTERNAL_ERROR', message: err.message || 'Internal server error' } },
      500,
    );
  });

  app.get('/health', (c) =>
    c.json({
      status: 'ok',
      protocol: 'LID',
      version: '0.1.0',
      storage: storageInfo,
      now: service.now().toISOString(),
    }),
  );

  app.route('/v1/principals', createPrincipalRoutes(service));
  app.route('/v1/participants', createParticipantRoutes(service));
  app.route('/v1/orgs', createOrgRoutes(service));
  app.route('/v1/tasks', createTaskRoutes(service));
  app.route('/v1/maintenance', createMaintenanceRoutes(service));

  // Claims release endpoint
  app.post('/v1/claims/:id/release', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();
    const result = service.releaseClaim(id, String(body.participantId ?? ''));
    return c.json(result);
  });

  // 1-Tap Human Worker Task Link endpoint (strictly scoped per-task context)
  app.get('/v1/worker-links/:token', (c) => {
    const token = c.req.param('token');
    const task = service.getTaskByWorkerLinkToken(token);
    return c.json({ task });
  });

  // Base Mainnet DeFi configuration (Chain ID 8453 + official USDC)
  app.get('/v1/defi/config', (c) => c.json({ defi: getBaseDefiConfig() }));

  // Remote Streamable HTTP MCP endpoint (/mcp) & /.well-known/lid.json agent manifest
  registerRemoteMcpAndDiscovery(app);

  // Agent-Readable Discovery Suite (/llms.txt, /openapi.json, /.well-known/agent.json, /robots.txt, /sitemap.xml)
  registerAgentDiscoverySuite(app);

  return { app, service, db };
}
