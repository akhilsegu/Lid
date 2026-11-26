import { Hono } from 'hono';
import type { LidService } from '../service.js';

export function createPrincipalRoutes(service: LidService): Hono {
  const app = new Hono();

  app.post('/', async (c) => {
    const body = await c.req.json();
    const result = service.createPrincipal(body);
    return c.json(result, 201);
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const result = service.getPrincipal(id);
    const orgs = service.listOrgs({ principalId: id });
    return c.json({ ...result, organizations: orgs });
  });

  app.post('/:id/verify', (c) => {
    const id = c.req.param('id');
    const token = c.req.header('x-principal-token');
    const result = service.verifyPrincipalCredentials(id, token);
    const orgs = service.listOrgs({ principalId: id });
    return c.json({ ...result, verified: true, organizations: orgs });
  });

  app.patch('/:id/budget', async (c) => {
    const id = c.req.param('id');
    const token = c.req.header('x-principal-token');
    const body = await c.req.json();
    const result = service.updatePrincipalBudget(id, token, body);
    return c.json(result);
  });

  return app;
}
