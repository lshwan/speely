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

  app.post<GroupRoute>('/api/groups/:groupId/categories', async request => {
    const ledgerId = id.parse(request.params.groupId);
    const category = await store.addGroupCategory(request.userId, ledgerId, request.body);
    logEvent(request.log, {
      event: 'ledger.category_added',
      accountId: request.userId,
      ledgerId,
      categoryId: category.id,
    });
    return category;
  });

  app.put<GroupCategoryRoute>('/api/groups/:groupId/categories/:categoryId', async request => {
    const ledgerId = id.parse(request.params.groupId);
    const category = await store.updateGroupCategory(
      request.userId,
      ledgerId,
      id.parse(request.params.categoryId),
      request.body,
    );
    logEvent(request.log, {
      event: 'ledger.category_updated',
      accountId: request.userId,
      ledgerId,
      categoryId: category.id,
    });
    return category;
  });

  app.post<GroupRoute>('/api/groups/:groupId/invites', async request => {
    const ledgerId = id.parse(request.params.groupId);
    const invite = await store.invite(request.userId, ledgerId);
    logEvent(request.log, { event: 'ledger.invite_created', accountId: request.userId, ledgerId });
    return invite;
  });

  app.post<GroupRoute>('/api/groups/:groupId/invites/revoke', async request => {
    const body = inviteTokenBodySchema.parse(request.body);
    const ledgerId = id.parse(request.params.groupId);
    const revoked = await store.revokeInvite(request.userId, ledgerId, body.token);
    logEvent(request.log, { event: 'ledger.invite_revoked', accountId: request.userId, ledgerId });
    return revoked;
  });

  app.post<GroupRoute>('/api/groups/:groupId/leave', async request => {
    const ledgerId = id.parse(request.params.groupId);
    await store.leave(request.userId, ledgerId);
    logEvent(request.log, { event: 'ledger.member_left', accountId: request.userId, ledgerId });
    return { ok: true };
  });
}
