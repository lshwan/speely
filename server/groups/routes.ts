import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store';
import { id } from '../route-params';
import { logEvent } from '../telemetry/server-logger';
import {
  addGroupCategory,
  addLedger,
  cancelInvite,
  createInvite,
  InviteRefusedError,
  joinLedger,
  leaveLedger,
  listGroupCategories,
  listLedgerMembers,
  listPendingInvites,
  type InviteToCancel,
  updateGroupCategory,
} from './service';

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

const inviteToCancelBodySchema = z
  .union([z.object({ inviteId: z.string().min(1).max(64) }).strict(), inviteTokenBodySchema])
  .transform((body): InviteToCancel =>
    'inviteId' in body
      ? { type: 'id', inviteId: body.inviteId }
      : { type: 'code', token: body.token },
  );

export function registerGroupRoutes(app: FastifyInstance, store: Store): void {
  app.post('/api/groups', async request => {
    const group = await addLedger(
      store,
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
    const { token } = inviteTokenBodySchema.parse(request.body);
    const joined = await joinLedger(store, request.userId, token).catch((error: unknown) => {
      if (error instanceof InviteRefusedError)
        logEvent(request.log, {
          event: 'ledger.join_refused',
          accountId: request.userId,
          reason: error.reason,
        });
      throw error;
    });
    logEvent(request.log, {
      event: 'ledger.member_joined',
      accountId: request.userId,
      ledgerId: joined.groupId,
    });
    return joined;
  });

  app.get<GroupRoute>('/api/groups/:groupId/members', async request =>
    listLedgerMembers(store, request.userId, id.parse(request.params.groupId)),
  );

  app.get<GroupRoute>('/api/groups/:groupId/categories', async request =>
    listGroupCategories(store, request.userId, id.parse(request.params.groupId)),
  );

  app.post<GroupRoute>('/api/groups/:groupId/categories', async request => {
    const ledgerId = id.parse(request.params.groupId);
    const category = await addGroupCategory(
      store,
      { accountId: request.userId, ledgerId },
      request.body,
    );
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
    const category = await updateGroupCategory(
      store,
      { accountId: request.userId, ledgerId, categoryId: id.parse(request.params.categoryId) },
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

  app.get<GroupRoute>('/api/groups/:groupId/invites', async request =>
    listPendingInvites(store, request.userId, id.parse(request.params.groupId)),
  );

  app.post<GroupRoute>('/api/groups/:groupId/invites', async request => {
    const ledgerId = id.parse(request.params.groupId);
    const invite = await createInvite(store, request.userId, ledgerId);
    logEvent(request.log, { event: 'ledger.invite_created', accountId: request.userId, ledgerId });
    return invite;
  });

  app.post<GroupRoute>('/api/groups/:groupId/invites/revoke', async request => {
    const invite = inviteToCancelBodySchema.parse(request.body);
    const ledgerId = id.parse(request.params.groupId);
    await cancelInvite(store, { accountId: request.userId, ledgerId, invite });
    logEvent(request.log, { event: 'ledger.invite_revoked', accountId: request.userId, ledgerId });
    return { ok: true };
  });

  app.post<GroupRoute>('/api/groups/:groupId/leave', async request => {
    const ledgerId = id.parse(request.params.groupId);
    await leaveLedger(store, request.userId, ledgerId);
    logEvent(request.log, { event: 'ledger.member_left', accountId: request.userId, ledgerId });
    return { ok: true };
  });
}
