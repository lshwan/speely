import { expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type * as FastifyModule from 'fastify';
import type { FastifyHttpOptions } from 'fastify';
import { createApp } from '../../server/app';
import type { BusinessEvent } from '../../server/telemetry/log-records';
import { expectedCheckpoint } from '../../scripts/operations/staging/acceptance-flows';
import { openTestStore } from './test-store';

const registered = vi.hoisted(() => ({ routes: new Set<string>() }));

vi.mock('fastify', async importOriginal => {
  const actual = await importOriginal<typeof FastifyModule>();
  function recordingFastify(options: FastifyHttpOptions<Server>) {
    const app = actual.fastify(options);
    app.addHook('onRoute', route => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) registered.routes.add(`${method} ${route.url}`);
    });
    return app;
  }
  return { ...actual, default: recordingFastify, fastify: recordingFastify };
});

/**
 * The checkpoint each route logs when it answers below 400, which the staging tracer requires of every mutating
 * route. A new route goes here with its checkpoint and a test that it logs it on every successful path.
 */
const successCheckpoints: Readonly<Record<string, readonly BusinessEvent['event'][]>> = {
  'POST /api/account/delete': ['account.deleted'],
  'POST /api/account/device-erasure-key': ['account.device_erasure_key_linked'],
  'POST /api/account/email-verification/confirm': ['account.verified'],
  'POST /api/account/email-verification/request': ['mail.sent'],
  'POST /api/auth/login': ['account.signed_in'],
  'POST /api/auth/logout': ['account.signed_out'],
  'POST /api/auth/password': ['account.password_changed'],
  'POST /api/auth/recovery/confirm': ['account.password_reset'],
  'POST /api/auth/recovery/request': ['account.recovery_requested'],
  'POST /api/auth/register': ['account.registered'],
  'PUT /api/consent': ['consent.granted', 'consent.withdrawn'],
  'PUT /api/consent/categories': ['consent.granted', 'consent.already_granted'],
  'POST /api/extraction/columns': ['jev.call'],
  'POST /api/extraction/read': ['jev.call'],
  'POST /api/groups': ['ledger.created'],
  'POST /api/groups/:groupId/categories': ['ledger.category_added'],
  'PUT /api/groups/:groupId/categories/:categoryId': ['ledger.category_updated'],
  'POST /api/groups/:groupId/chat': ['jev.call'],
  'PUT /api/groups/:groupId/dashboards/:dashboardId': ['dashboard.saved'],
  'POST /api/groups/:groupId/design/guard': ['jev.call'],
  'POST /api/groups/:groupId/design/review': ['design.reviewed'],
  'POST /api/groups/:groupId/invites': ['ledger.invite_created'],
  'POST /api/groups/:groupId/invites/revoke': ['ledger.invite_revoked'],
  'POST /api/groups/:groupId/leave': ['ledger.member_left'],
  'POST /api/groups/:groupId/rules': ['rule.added'],
  'DELETE /api/groups/:groupId/rules/:ruleId': ['rule.deleted'],
  'POST /api/groups/:groupId/transactions': ['transactions.saved'],
  'PATCH /api/groups/:groupId/transactions/:transactionId': ['transaction.updated'],
  'PUT /api/groups/:groupId/transactions/:transactionId/hidden': ['transaction.updated'],
  'PUT /api/groups/:groupId/transactions/:transactionId/people': ['transaction.updated'],
  'POST /api/invites/join': ['ledger.member_joined'],
};

function routesTracedAsStateChanges(): string[] {
  return [...registered.routes]
    .filter(entry => {
      const [method, route] = entry.split(' ');
      return expectedCheckpoint({ method, route, status: 200, latencyMs: 0 }) === 'state-change';
    })
    .sort();
}

it('names the checkpoint of every route the staging tracer expects a state change from', async () => {
  const { app, store } = await createApp({ store: await openTestStore() });
  try {
    await app.ready();
    expect(routesTracedAsStateChanges()).toEqual(Object.keys(successCheckpoints).sort());
  } finally {
    await app.close();
    await store.close();
  }
});
