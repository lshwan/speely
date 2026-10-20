import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';

export function registerGroupRoutes(app: FastifyInstance, store: Store): void {
  app.post('/api/groups', async req =>
    store.createGroup(
      req.userId,
      z
        .object({ name: z.string().trim().min(1).max(60) })
        .strict()
        .parse(req.body).name,
    ),
  );
  app.post('/api/invites/join', async req =>
    store.join(
      req.userId,
      z
        .object({ token: z.string().min(20).max(100) })
        .strict()
        .parse(req.body).token,
    ),
  );
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/members', async req =>
    store.members(req.userId, id.parse(req.params.groupId)),
  );
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/categories', async req =>
    store.groupCategories(req.userId, id.parse(req.params.groupId)),
  );
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/categories', async req =>
    store.addGroupCategory(req.userId, id.parse(req.params.groupId), req.body),
  );
  app.put<{ Params: { groupId: string; categoryId: string } }>(
    '/api/groups/:groupId/categories/:categoryId',
    async req =>
      store.updateGroupCategory(
        req.userId,
        id.parse(req.params.groupId),
        id.parse(req.params.categoryId),
        req.body,
      ),
  );
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/invites', async req =>
    store.invite(req.userId, id.parse(req.params.groupId)),
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/invites/revoke', async req => {
    const body = z
      .object({ token: z.string().min(20).max(100) })
      .strict()
      .parse(req.body);
    return store.revokeInvite(req.userId, id.parse(req.params.groupId), body.token);
  });

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/leave', async req => {
    store.leave(req.userId, id.parse(req.params.groupId));
    return { ok: true };
  });
}
