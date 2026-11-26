import { Hono } from 'hono';
import type { LidService } from '../service.js';

export function createPrincipalRoutes(service: LidService): Hono {
  const app = new Hono();

  app.post('/', async (c) => {
    const body = await c.req.json();
    const result = service.createPrincipal(body);
    return c.json(result, 201);
  });

  // Passwordless Wallet Sign-In = Principal Account (SIWE / EIP-1271)
  app.post('/wallet-auth/nonce', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? 'lid-v01.onrender.com';
    const result = service.createWalletAuthChallenge({
      walletAddress: typeof body.walletAddress === 'string' ? body.walletAddress : undefined,
      domain: typeof body.domain === 'string' && body.domain.trim() ? body.domain.trim() : host,
    });
    return c.json(result, 201);
  });

  app.post('/wallet-auth/verify', async (c) => {
    const body = await c.req.json();
    const result = await service.authenticateWithWalletSignature(body);
    return c.json(result, 200);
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
