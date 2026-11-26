import { Hono } from 'hono';
import type { LidService } from '../service.js';

export function createParticipantRoutes(service: LidService): Hono {
  const app = new Hono();

  app.post('/', async (c) => {
    const body = await c.req.json();
    const participant = service.createParticipant(body);
    return c.json({ participant }, 201);
  });

  app.get('/', (c) => {
    return c.json({ participants: service.listParticipants() });
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    return c.json({
      participant: service.getParticipant(id),
      reputation: service.getParticipantReputation(id),
    });
  });

  app.get('/:id/reputation', (c) => {
    const id = c.req.param('id');
    return c.json({ reputation: service.getParticipantReputation(id) });
  });

  return app;
}
