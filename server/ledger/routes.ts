import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Store } from '../store';
import { ledgerIdSchema, requestAccountId, ruleIdSchema, transactionIdSchema } from '../ids';
import { logEvent } from '../telemetry/server-logger';
import { requestSessionHash } from '../auth/session-cookie';
import { hasLiveSession } from '../auth/sessions';
import { hasCategoryConsent } from '../account/category-consents';
import { requireLedgerMember } from '../groups/service';
import type { JevCategories } from '../model/jev-category';
import { duplicateResolutionsSchema } from '../../domain/duplicates';
import {
  categorySchema,
  querySchema,
  ruleSchema,
  transactionInputSchema,
  transactionSaveLimit,
  type Transaction,
} from '../../domain/contracts';
import {
  addRule,
  confirmTransaction,
  deleteRule,
  importTransactions,
  listRules,
  listTransactions,
  queryTransactions,
  setTransactionHidden,
  updateTransactionPeople,
} from './service';

function logTransactionUpdate(
  request: FastifyRequest,
  transaction: Pick<Transaction, 'id' | 'groupId' | 'revision'>,
  change: 'category' | 'people' | 'hidden' | 'shown',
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
      categories.classify(req.userId, req.body, {
        hasAgreed: () => hasCategoryConsent(store.db, req.userId),
        stillAuthorized: () =>
          hasLiveSession(store.db, { tokenHash: requestSessionHash(req), userId: req.userId }),
      }),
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
    listTransactions(store, requestAccountId(req), ledgerIdSchema.parse(req.params.groupId)),
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/transactions', async req => {
    const body = z
      .object({
        transactions: z.array(transactionInputSchema).min(1).max(transactionSaveLimit),
        resolutions: duplicateResolutionsSchema.optional(),
      })
      .strict()
      .parse(req.body);

    const ledgerId = ledgerIdSchema.parse(req.params.groupId);
    const saved = await importTransactions(store, {
      accountId: requestAccountId(req),
      ledgerId,
      transactions: body.transactions,
      resolutions: body.resolutions,
    });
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

      const confirmed = await confirmTransaction(store, {
        accountId: requestAccountId(req),
        ledgerId: ledgerIdSchema.parse(req.params.groupId),
        transactionId: transactionIdSchema.parse(req.params.transactionId),
        revision: body.revision,
        category: body.category,
        people: {
          ...(body.payerId !== undefined ? { payerId: body.payerId } : {}),
          ...(body.consumerId !== undefined ? { consumerId: body.consumerId } : {}),
          ...(body.groupCategoryId !== undefined ? { groupCategoryId: body.groupCategoryId } : {}),
        },
      });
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
      const updated = await updateTransactionPeople(store, {
        accountId: requestAccountId(req),
        ledgerId: ledgerIdSchema.parse(req.params.groupId),
        transactionId: transactionIdSchema.parse(req.params.transactionId),
        revision: body.revision,
        people: { payerId: body.payerId, consumerId: body.consumerId },
      });
      logTransactionUpdate(req, updated, 'people');
      return updated;
    },
  );

  app.put<{ Params: { groupId: string; transactionId: string } }>(
    '/api/groups/:groupId/transactions/:transactionId/hidden',
    async req => {
      const body = z.object({ hidden: z.boolean() }).strict().parse(req.body);
      const changed = await setTransactionHidden(store, {
        accountId: requestAccountId(req),
        ledgerId: ledgerIdSchema.parse(req.params.groupId),
        transactionId: transactionIdSchema.parse(req.params.transactionId),
        hidden: body.hidden,
      });
      logTransactionUpdate(req, changed, body.hidden ? 'hidden' : 'shown');
      return changed;
    },
  );

  app.get<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req =>
    listRules(store, requestAccountId(req), ledgerIdSchema.parse(req.params.groupId)),
  );
  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/rules', async req => {
    const ledgerId = ledgerIdSchema.parse(req.params.groupId);
    const rule = ruleSchema.parse(req.body);
    const stored = await addRule(store, { accountId: requestAccountId(req), ledgerId, rule });
    logEvent(req.log, { event: 'rule.added', accountId: req.userId, ledgerId, ruleId: stored.id });
    return stored;
  });

  app.delete<{ Params: { groupId: string; ruleId: string } }>(
    '/api/groups/:groupId/rules/:ruleId',
    async req => {
      const ledgerId = ledgerIdSchema.parse(req.params.groupId);
      const accountId = requestAccountId(req);
      await requireLedgerMember(store, accountId, ledgerId);
      const ruleId = ruleIdSchema.parse(req.params.ruleId);
      await deleteRule(store, { accountId, ledgerId, ruleId });
      logEvent(req.log, {
        event: 'rule.deleted',
        accountId: req.userId,
        ledgerId,
        ruleId,
      });
      return { ok: true };
    },
  );

  app.post<{ Params: { groupId: string } }>('/api/groups/:groupId/query', async req => {
    const query = querySchema.parse(req.body);
    return queryTransactions(store, {
      accountId: requestAccountId(req),
      ledgerId: ledgerIdSchema.parse(req.params.groupId),
      query,
    });
  });
}
