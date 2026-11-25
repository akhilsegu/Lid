import { Hono } from 'hono';
import type { LidService } from '../service.js';
import { seedBurstPipeScenario } from '../demo-seed.js';

export function createMaintenanceRoutes(service: LidService): Hono {
  const app = new Hono();

  app.post('/sweep', (c) => {
    const report = service.runMaintenanceSweep();
    return c.json({ report });
  });

  app.post('/seed-burst-pipe', (c) => {
    const seeded = seedBurstPipeScenario(service);
    return c.json(seeded, 201);
  });

  return app;
}
