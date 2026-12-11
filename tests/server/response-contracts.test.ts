import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../server/app';
import { registerModelDownloads } from '../../server/model/model-downloads';
import { openTestStore } from './test-store';
import {
  acknowledgementSchema,
  accountSummarySchema,
  createdInviteSchema,
  groupCategorySchema,
  ledgerRuleListSchema,
  modelDownloadTicketSchema,
  savedDashboardSchema,
  transactionSaveResultsSchema,
  transactionSchema,
} from '../../domain/contracts';
import {
  deletionImpactSchema,
  deletionResultSchema,
  emailVerificationStatusSchema,
  sessionCsrfSchema,
} from '../../domain/account-contracts';
import { template } from '../../domain/templates';

const origin = 'http://127.0.0.1:5173';

const password = 'test-password-123!';

type Server = Awaited<ReturnType<typeof createApp>>;

type Signed = { origin: string; cookie: string; 'x-csrf-token': string };

/** A server on its own database, closed when the test body settles. */
async function withServer(test: (server: Server) => Promise<void>): Promise<void> {
  const server = await createApp({ store: await openTestStore() });
  try {
    await test(server);
  } finally {
    await server.app.close();
    await server.store.close();
  }
}

async function registerOwner(server: Server): Promise<Signed> {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '계약 시험', email: `contract-${randomUUID()}@example.test`, password },
  });
  const { csrf } = sessionCsrfSchema.parse(response.json());
  const cookie = response.cookies.map(entry => `${entry.name}=${entry.value}`).join('; ');
  return { origin, cookie, 'x-csrf-token': csrf };
}

/** Sends a request and parses its 2xx reply with the schema the client reads it with. */
function replying(server: Server) {
  return async <Schema extends z.ZodType>(
    schema: Schema,
    request: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string; payload?: object },
    headers: Signed,
  ): Promise<z.output<Schema>> => {
    const response = await server.app.inject({ ...request, headers });
    expect(response.statusCode, request.url).toBe(200);
    return schema.parse(response.json());
  };
}

const transactionInput = () => ({
  clientId: randomUUID(),
  merchant: '합성카페',
  issuer: '합성카드',
  amount: 4500,
  currency: 'KRW',
  date: '2026-09-08',
  time: '12:00',
  kind: 'purchase',
  installments: 1,
  category: '카페',
  classification: 'suggested',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
});

it('answers every ledger read and write the client makes in the shape domain/ defines', () =>
  withServer(async server => {
    const replyOf = replying(server);
    const headers = await registerOwner(server);
    const me = await replyOf(accountSummarySchema, { method: 'GET', url: '/api/me' }, headers);
    const ledger = `/api/groups/${me.groups[0].id}`;

    const saved = await replyOf(
      transactionSaveResultsSchema,
      {
        method: 'POST',
        url: `${ledger}/transactions`,
        payload: { transactions: [transactionInput()] },
      },
      headers,
    );
    expect(saved).toEqual([{ duplicate: false, transaction: { classification: 'suggested' } }]);
    const [transaction] = await replyOf(
      z.array(transactionSchema),
      { method: 'GET', url: `${ledger}/transactions` },
      headers,
    );
    await replyOf(
      transactionSchema,
      {
        method: 'PATCH',
        url: `${ledger}/transactions/${transaction.id}`,
        payload: { revision: transaction.revision, category: '식비' },
      },
      headers,
    );

    const dashboardId = randomUUID();
    await replyOf(
      savedDashboardSchema,
      {
        method: 'PUT',
        url: `${ledger}/dashboards/${dashboardId}`,
        payload: { revision: 0, document: template('paper') },
      },
      headers,
    );
    await replyOf(
      z.array(savedDashboardSchema),
      { method: 'GET', url: `${ledger}/dashboards` },
      headers,
    );

    await replyOf(
      acknowledgementSchema,
      {
        method: 'POST',
        url: `${ledger}/categories`,
        payload: { name: '간식', baseCategory: '식비' },
      },
      headers,
    );
    const [category] = await replyOf(
      z.array(groupCategorySchema),
      { method: 'GET', url: `${ledger}/categories` },
      headers,
    );
    await replyOf(
      acknowledgementSchema,
      {
        method: 'PUT',
        url: `${ledger}/categories/${category.id}`,
        payload: { name: '간식', archived: true, revision: category.revision },
      },
      headers,
    );

    const rule = {
      merchantContains: '합성',
      maxAmount: null,
      startHour: null,
      endHour: null,
      category: '카페',
    };
    await replyOf(
      acknowledgementSchema,
      { method: 'POST', url: `${ledger}/rules`, payload: rule },
      headers,
    );
    const [stored] = await replyOf(
      ledgerRuleListSchema,
      { method: 'GET', url: `${ledger}/rules` },
      headers,
    );
    await replyOf(
      acknowledgementSchema,
      { method: 'DELETE', url: `${ledger}/rules/${stored.id}` },
      headers,
    );

    const invite = await replyOf(
      createdInviteSchema,
      { method: 'POST', url: `${ledger}/invites` },
      headers,
    );
    await replyOf(
      acknowledgementSchema,
      { method: 'POST', url: `${ledger}/invites/revoke`, payload: { inviteId: invite.id } },
      headers,
    );
  }));

it('answers every account read and write the client makes in the shape domain/ defines', () =>
  withServer(async server => {
    const replyOf = replying(server);
    const modelDirectory = await mkdtemp(join(tmpdir(), 'speely-contract-models-'));
    try {
      await registerModelDownloads(server.app, server.store, {
        root: modelDirectory,
        monthlyBytes: 1,
      });
      const headers = await registerOwner(server);

      await replyOf(
        deletionImpactSchema,
        { method: 'GET', url: '/api/account/deletion-impact' },
        headers,
      );
      await replyOf(
        deletionResultSchema,
        {
          method: 'POST',
          url: '/api/account/deletion-result',
          payload: { receiptToken: 'a'.repeat(64) },
        },
        headers,
      );
      await replyOf(
        emailVerificationStatusSchema,
        { method: 'GET', url: '/api/account/email-verification' },
        headers,
      );
      await replyOf(
        acknowledgementSchema,
        { method: 'PUT', url: '/api/consent', payload: { enabled: false, version: 'patterns-v1' } },
        headers,
      );
      await replyOf(
        modelDownloadTicketSchema,
        { method: 'POST', url: '/api/model-download-ticket' },
        headers,
      );

      await replyOf(
        sessionCsrfSchema,
        {
          method: 'POST',
          url: '/api/auth/password',
          payload: { currentPassword: password, newPassword: 'another-password-456!' },
        },
        headers,
      );
      await replyOf(
        acknowledgementSchema,
        { method: 'POST', url: '/api/auth/logout' },
        await registerOwner(server),
      );
    } finally {
      await rm(modelDirectory, { recursive: true });
    }
  }));
