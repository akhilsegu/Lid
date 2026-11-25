import { Hono } from 'hono';
import type { OrgStatus } from '@lid/protocol';
import type { LidService } from '../service.js';

export function createOrgRoutes(service: LidService): Hono {
  const app = new Hono();

  app.post('/', async (c) => {
    const body = await c.req.json();
    const principalAuthToken = c.req.header('x-principal-token');
    const idempotencyKey = c.req.header('idempotency-key');
    const org = service.createOrg(body, { principalAuthToken, idempotencyKey });
    return c.json({ organization: org }, 201);
  });

  app.get('/', (c) => {
    const principalId = c.req.query('principalId');
    const status = c.req.query('status') as OrgStatus | undefined;
    const organizations = service.listOrgs({ principalId, status });
    return c.json({ organizations });
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const organization = service.getOrg(id, { principalAuthToken });
    return c.json({ organization });
  });

  app.get('/:id/ledger', (c) => {
    const id = c.req.param('id');
    return c.json(service.getOrgLedger(id));
  });

  app.get('/:id/audit', (c) => {
    const id = c.req.param('id');
    return c.json({ auditEvents: service.getOrgAudit(id) });
  });

  app.post('/:id/close', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const idempotencyKey = c.req.header('idempotency-key');
    const body = await c.req.json().catch(() => ({}));
    const result = service.closeOrg(id, {
      principalAuthToken,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      idempotencyKey: idempotencyKey ?? body.idempotencyKey,
    });
    return c.json(result);
  });

  return app;
}
