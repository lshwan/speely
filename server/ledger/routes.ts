import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Store } from '../store';
import { id } from '../route-params';
import { logEvent } from '../telemetry/server-logger';
import { requestSessionHash } from '../auth/session-cookie';
import { hasLiveSession } from '../auth/sessions';
import type { JevCategories } from '../model/jev-category';
import { duplicateResolutionsSchema } from '../../domain/duplicates';
import {
  categorySchema,
  querySchema,
  transactionInputSchema,
  transactionSaveLimit,
  type Transaction,
} from '../../domain/contracts';
import { selectTransactions, summarize } from '../../domain/ledger';

function logTransactionUpdate(
  request: FastifyRequest,
  transaction: Pick<Transaction, 'id' | 'groupId' | 'revision'>,
  change: 'category' | 'people',
): void {
  logEvent(request.log, {
    event: 'transaction.updated',
    accountId: request.userId,
    ledgerId: transaction.groupId,
    transactionId: transaction.id,
    change,
    revision: transaction.revision,
  });
}

export function registerLedgerRoutes(
  app: FastifyInstance,
  store: Store,
  categories: JevCategories,
): void {
  app.post(
    '/api/categories/suggest',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async req =>
      categories.classify(req.userId, req.body, () =>
        hasLiveSession(store.db, { tokenHash: requestSessionHash(req), userId: req.userId }),
      ),
  );
  app.post(
    '/api/categories/feedback',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async req => {
      categories.recordFeedback(req.body);
      return { ok: true };
    },
  );
  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/transactions', async req =>
    store.transactions(req.userId, id.parse(req.params.groupId)),
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/transactions', async req => {
    const body = z
      .object({
        transactions: z.array(transactionInputSchema).min(1).max(transactionSaveLimit),
        resolutions: duplicateResolutionsSchema.optional(),
      })
      .strict()
      .parse(req.body);

    const ledgerId = id.parse(req.params.groupId);
    const saved = await store.import(
      req.userId,
      ledgerId,
      body.transactions,
      body.resolutions ?? [],
    );
    const duplicates = saved.filter(result => result.duplicate);
    logEvent(req.log, {
      event: 'transactions.saved',
      accountId: req.userId,
      ledgerId,
      rowCount: saved.length,
      savedCount: saved.length - duplicates.length,
      duplicateCount: duplicates.length,
      resolutionCount: body.resolutions?.length ?? 0,
      savedTransactionIds: saved
        .filter(result => !result.duplicate)
        .map(result => result.transaction.id),
      duplicateTransactionIds: duplicates.map(result => result.transaction.id),
    });
    return saved;
  });

  app.patch<{ Params: { groupId: string; transactionId: string } }>(
    '/api/groups/:groupId/transactions/:transactionId',
    async req => {
      const body = z
        .object({
          revision: z.number().int().positive(),
          category: categorySchema,
          payerId: z.uuid().nullable().optional(),
          consumerId: z.uuid().nullable().optional(),
          groupCategoryId: z.uuid().nullable().optional(),
        })
        .strict()
        .parse(req.body);

      const confirmed = await store.confirm(
        req.userId,
        id.parse(req.params.groupId),
        id.parse(req.params.transactionId),
        body.revision,
        body.category,
        {
          ...(body.payerId !== undefined ? { payerId: body.payerId } : {}),
          ...(body.consumerId !== undefined ? { consumerId: body.consumerId } : {}),
          ...(body.groupCategoryId !== undefined ? { groupCategoryId: body.groupCategoryId } : {}),
        },
      );
      logTransactionUpdate(req, confirmed, 'category');
      return confirmed;
    },
  );

  app.put<{ Params: { groupId: string; transactionId: string } }>(
    '/api/groups/:groupId/transactions/:transactionId/people',
    async req => {
      const body = z
        .object({
          revision: z.number().int().positive(),
          payerId: z.uuid().nullable(),
          consumerId: z.uuid().nullable(),
        })
        .strict()
        .parse(req.body);
      const updated = await store.updatePeople(
        req.userId,
        id.parse(req.params.groupId),
        id.parse(req.params.transactionId),
        body.revision,
        { payerId: body.payerId, consumerId: body.consumerId },
      );
      logTransactionUpdate(req, updated, 'people');
      return updated;
    },
  );

  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req =>
    store.rules(req.userId, id.parse(req.params.groupId)),
  );
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req => {
    const ledgerId = id.parse(req.params.groupId);
    const rule = await store.addRule(req.userId, ledgerId, req.body);
    logEvent(req.log, { event: 'rule.added', accountId: req.userId, ledgerId, ruleId: rule.id });
    return rule;
  });

  app.delete<{ Params: { groupId: string; ruleId: string } }>(
    '/api/groups/:groupId/rules/:ruleId',
    async req => {
      const groupId = id.parse(req.params.groupId);
      await store.member(req.userId, groupId);

      const ruleId = id.parse(req.params.ruleId);
      await store.deleteRule(req.userId, groupId, ruleId);
      logEvent(req.log, {
        event: 'rule.deleted',
        accountId: req.userId,
        ledgerId: groupId,
        ruleId,
      });
      return { ok: true };
    },
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/query', async req => {
    const query = querySchema.parse(req.body);
    const groupId = id.parse(req.params.groupId);

    await store.member(req.userId, groupId);
    if (query.ownerId) await store.member(query.ownerId, groupId);

    const rows = selectTransactions(await store.transactions(req.userId, groupId), query);
    return { summary: summarize(rows), transactions: rows };
  });
}
