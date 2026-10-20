import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';

type GroupRoute = { Params: { groupId: string } };

type GroupCategoryRoute = { Params: { groupId: string; categoryId: string } };

const createGroupBodySchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();

const inviteTokenBodySchema = z.object({ token: z.string().min(20).max(100) }).strict();

export function registerGroupRoutes(app: FastifyInstance, store: Store): void {
  app.post('/api/groups', async request =>
    store.createGroup(request.userId, createGroupBodySchema.parse(request.body).name),
  );

  app.post('/api/invites/join', async request =>
    store.join(request.userId, inviteTokenBodySchema.parse(request.body).token),
  );

  app.get<GroupRoute>('/api/groups/:groupId/members', async request =>
    store.members(request.userId, id.parse(request.params.groupId)),
  );

  app.get<GroupRoute>('/api/groups/:groupId/categories', async request =>
    store.groupCategories(request.userId, id.parse(request.params.groupId)),
  );

  app.post<GroupRoute>('/api/groups/:groupId/categories', async request =>
    store.addGroupCategory(request.userId, id.parse(request.params.groupId), request.body),
  );

  app.put<GroupCategoryRoute>('/api/groups/:groupId/categories/:categoryId', async request =>
    store.updateGroupCategory(
      request.userId,
      id.parse(request.params.groupId),
      id.parse(request.params.categoryId),
      request.body,
    ),
  );

  app.post<GroupRoute>('/api/groups/:groupId/invites', async request =>
    store.invite(request.userId, id.parse(request.params.groupId)),
  );

  app.post<GroupRoute>('/api/groups/:groupId/invites/revoke', async request => {
    const body = inviteTokenBodySchema.parse(request.body);
    return store.revokeInvite(request.userId, id.parse(request.params.groupId), body.token);
  });

  app.post<GroupRoute>('/api/groups/:groupId/leave', async request => {
    store.leave(request.userId, id.parse(request.params.groupId));
    return { ok: true };
  });
}
