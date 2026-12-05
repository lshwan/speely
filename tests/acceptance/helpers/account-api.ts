import { categoryConsentVersion } from '../../../domain/jev-category';
import { expect, request, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { dashboardSchema, type Dashboard, type TransactionInput } from '../../../domain/contracts';
import type { CategoryAgreement, SyntheticAccount } from '../../device/helpers/account-screens';
import { tracedApi, type TracedApi, type TracedOrigin } from './case-traces';
import { respectingRateLimit } from './synthetic-accounts';

// The HTTP API as a client uses it, for accounts a case needs but never looks at on screen.

const authenticationSchema = z.object({ csrf: z.string(), user: z.object({ id: z.string() }) });
const summarySchema = z.object({
  user: z.object({ id: z.string() }),
  groups: z.array(z.object({ id: z.string(), ownerId: z.string() })),
});

/** A signed-in API session of one account. */
export type ApiSession = {
  context: TracedApi;
  userId: string;
  personalGroupId: string;
  writeHeaders: Record<string, string>;
};

async function sessionAfter(
  context: TracedApi,
  { origin, traces, response, name }: TracedOrigin & { response: APIResponse; name: string },
): Promise<ApiSession> {
  expect(response.status(), `API sign-in of ${name}`).toBe(200);
  const { csrf, user } = authenticationSchema.parse(await response.json());
  traces.recordAccountId(user.id);
  const summary = summarySchema.parse(await (await context.get('/api/me')).json());
  const personal = summary.groups.find(group => group.ownerId === user.id);
  if (!personal) throw new Error(`${name} has no personal ledger`);
  return {
    context,
    userId: user.id,
    personalGroupId: personal.id,
    writeHeaders: { origin, 'x-csrf-token': csrf },
  };
}

/** `never-agreed` registers as an account made before sign-up asked for the categorization agreement. */
export async function signUpByApi(
  { origin, traces }: TracedOrigin,
  account: SyntheticAccount,
  categoryAgreement: CategoryAgreement = 'agreed-at-sign-up',
): Promise<ApiSession> {
  const context = tracedApi(await request.newContext({ baseURL: origin }), traces);
  const { name, email, password } = account;
  const agreement =
    categoryAgreement === 'agreed-at-sign-up' ? { categoryConsent: categoryConsentVersion } : {};
  const response = await respectingRateLimit(() =>
    context.post('/api/auth/register', {
      headers: { origin },
      data: { name, email, password, ...agreement },
    }),
  );
  return sessionAfter(context, { origin, traces, response, name: account.name });
}

/** Another session of an account the case already signed up, as a second device would hold. */
export async function signInByApi(
  { origin, traces }: TracedOrigin,
  account: SyntheticAccount,
): Promise<ApiSession> {
  const context = tracedApi(await request.newContext({ baseURL: origin }), traces);
  const response = await respectingRateLimit(() =>
    context.post('/api/auth/login', {
      headers: { origin },
      data: { email: account.email, password: account.password },
    }),
  );
  return sessionAfter(context, { origin, traces, response, name: account.name });
}

const savedDashboardsSchema = z.array(
  z.object({ id: z.string(), revision: z.number(), document: dashboardSchema }),
);

/** A diary design as the server stored it for the account's own ledger. */
export type SavedDashboard = { id: string; revision: number; document: Dashboard };

/** The account's saved diary designs in its own ledger. */
export async function savedDashboards(session: ApiSession): Promise<SavedDashboard[]> {
  const response = await session.context.get(`/api/groups/${session.personalGroupId}/dashboards`);
  expect(response.status()).toBe(200);
  return savedDashboardsSchema.parse(await response.json());
}

const savedTransactionsSchema = z.array(z.object({ amount: z.number() }));

/** Integer won amounts in the account's own ledger, as the server stored them, smallest first. */
export async function savedAmountsWon(session: ApiSession): Promise<number[]> {
  const response = await session.context.get(`/api/groups/${session.personalGroupId}/transactions`);
  expect(response.status()).toBe(200);
  return savedTransactionsSchema
    .parse(await response.json())
    .map(transaction => transaction.amount)
    .toSorted((left, right) => left - right);
}

export type SyntheticPurchase = {
  merchant: string;
  amountWon: number;
  date: string;
  time: string;
  category: TransactionInput['category'];
};

/** A transaction as the app saves a confirmed manual purchase. */
export function confirmedPurchase(purchase: SyntheticPurchase): TransactionInput {
  return {
    clientId: randomUUID(),
    merchant: purchase.merchant,
    issuer: '합성카드',
    amount: purchase.amountWon,
    currency: 'KRW',
    date: purchase.date,
    time: purchase.time,
    kind: 'purchase',
    installments: 1,
    category: purchase.category,
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    payerId: null,
    consumerId: null,
    groupCategoryId: null,
  };
}

/** Consent to pattern sharing and confirm one purchase's category, as an agreeing account does in the app. */
export async function contributePattern(
  session: ApiSession,
  purchase: SyntheticPurchase,
): Promise<void> {
  const consent = await session.context.put('/api/consent', {
    headers: session.writeHeaders,
    data: { enabled: true, version: 'patterns-v1' },
  });
  expect(consent.status()).toBe(200);
  const saved = await session.context.post(`/api/groups/${session.personalGroupId}/transactions`, {
    headers: session.writeHeaders,
    data: { transactions: [confirmedPurchase(purchase)] },
  });
  expect(saved.status()).toBe(200);
}

const inviteSchema = z.object({ token: z.string() });

/** The partner joins the owner's own ledger through a real invite, as the sharing screen does. */
export async function joinOwnersLedger(owner: ApiSession, partner: ApiSession): Promise<void> {
  const invite = await owner.context.post(`/api/groups/${owner.personalGroupId}/invites`, {
    headers: owner.writeHeaders,
    data: {},
  });
  expect(invite.status()).toBe(200);
  const { token } = inviteSchema.parse(await invite.json());
  const joined = await partner.context.post('/api/invites/join', {
    headers: partner.writeHeaders,
    data: { token },
  });
  expect(joined.status()).toBe(200);
}
