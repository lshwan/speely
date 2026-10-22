import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';
import { logEvent } from '../telemetry/server-logger';

type GroupRoute = { Params: { groupId: string } };

type GroupCategoryRoute = { Params: { groupId: string; categoryId: string } };

const createGroupBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine(name => !name.includes('\u0000')),
  })
  .strict();

const inviteTokenBodySchema = z.object({ token: z.string().min(20).max(100) }).strict();

export function registerGroupRoutes(app: FastifyInstance, store: Store): void {
  app.post('/api/groups', async request => {
    const group = await store.createGroup(
      request.userId,
      createGroupBodySchema.parse(request.body).name,
    );
    logEvent(request.log, {
      event: 'ledger.created',
      accountId: request.userId,
      ledgerId: String(group.id),
    });
    return group;
  });

  app.post('/api/invites/join', async request => {
    const joined = await store.join(
      request.userId,
      inviteTokenBodySchema.parse(request.body).token,
    );
    logEvent(request.log, {
      event: 'ledger.member_joined',
      accountId: request.userId,
      ledgerId: joined.groupId,
    });
    return joined;
  });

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
    const ledgerId = id.parse(request.params.groupId);
    await store.leave(request.userId, ledgerId);
    logEvent(request.log, { event: 'ledger.member_left', accountId: request.userId, ledgerId });
    return { ok: true };
  });
}
