import { Hono } from 'hono';
import type { ParticipantKind } from '@lid/protocol';
import type { LidService } from '../service.js';

export function createTaskRoutes(service: LidService): Hono {
  const app = new Hono();

  app.get('/open', (c) => {
    const capability = c.req.query('capability');
    const participantKind = c.req.query('participantKind') as ParticipantKind | undefined;
    const orgId = c.req.query('orgId');
    const roleSlug = c.req.query('roleSlug');
    const tasks = service.listOpenTasks({ capability, participantKind, orgId, roleSlug });
    return c.json({ tasks });
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const task = service.getScopedTask(id);
    return c.json({ task });
  });

  app.post('/:id/claim', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();
    const idempotencyKey = c.req.header('idempotency-key');
    const result = service.claimTask(id, {
      ...body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return c.json(result, 201);
  });

  app.post('/:id/submit', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();
    const idempotencyKey = c.req.header('idempotency-key');
    const result = service.submitTask(id, {
      ...body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return c.json(result, 201);
  });

  app.post('/:id/approve', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const idempotencyKey = c.req.header('idempotency-key');
    const body = await c.req.json().catch(() => ({}));
    const result = await service.approveTask(id, principalAuthToken, {
      ...body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return c.json(result);
  });

  app.post('/:id/reject', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const body = await c.req.json();
    const result = service.rejectTask(id, principalAuthToken, body);
    return c.json(result);
  });

  app.post('/:id/dispute', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const idempotencyKey = c.req.header('idempotency-key');
    const body = await c.req.json();
    const result = service.disputeTask(id, principalAuthToken, {
      ...body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return c.json(result, 201);
  });

  app.post('/:id/dispute/resolve', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const idempotencyKey = c.req.header('idempotency-key');
    const body = await c.req.json();
    const result = service.resolveDispute(id, principalAuthToken, {
      ...body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return c.json(result);
  });

  app.post('/:id/rate', async (c) => {
    const id = c.req.param('id');
    const principalAuthToken = c.req.header('x-principal-token');
    const body = await c.req.json();
    const result = service.rateTaskParticipant(id, principalAuthToken, body);
    return c.json(result, 201);
  });

  return app;
}
