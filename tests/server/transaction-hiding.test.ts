import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished } from 'vitest';
import { createApp } from '../../server/app';
import { openTestStore } from './test-store';
import { capturedLog } from './captured-log';
import { chatJevDouble } from './jev-double';
import { createInvite, listLedgers } from '../../server/groups/service';
import { accountDeletionImpact } from '../../server/account/account-deletion-impact';
import type { LedgerQuery, TransactionInput } from '../../domain/contracts';

type Member = { headers: Record<string, string>; userId: string };

const origin = 'http://127.0.0.1:5173';

const hiddenMerchant = '비밀선물가게';

const hiddenAmountWon = 123_457;

const everything: LedgerQuery = { period: 'all', ownerId: null, category: null, merchant: null };

type Server = Awaited<ReturnType<typeof createApp>>;

type Summary = { summary: { total: number; count: number }; transactions: unknown[] };

async function register(server: Server, email: string): Promise<Member> {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '테스트', email, password: 'test-password-123!' },
  });
  expect(response.statusCode).toBe(200);
  const cookie = response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  return {
    headers: { origin, cookie, 'x-csrf-token': response.json().csrf },
    userId: response.json().user.id,
  };
}

function input(overrides: Partial<TransactionInput>): TransactionInput {
  return {
    clientId: randomUUID(),
    merchant: '동네마트',
    issuer: '삼성',
    amount: 7000,
    currency: 'KRW',
    date: '2026-10-20',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    ...overrides,
  };
}

/** A recorder and a partner sharing one ledger, with the calls each test makes as either. */
async function sharedLedger() {
  const log = capturedLog('info');
  const jev = chatJevDouble();
  const server = await createApp({
    store: await openTestStore(),
    logger: log.logger,
    jevApiKey: 'test-secret-never-in-client',
    jevFetch: jev,
  });
  onTestFinished(async () => {
    await server.app.close();
    await server.store.close();
  });

  const recorder = await register(server, 'recorder@example.test');
  const partner = await register(server, 'partner@example.test');
  const ledgerId = (await listLedgers(server.store, recorder.userId))[0].id;
  const { token } = await createInvite(server.store, recorder.userId, ledgerId);
  const joined = await server.app.inject({
    method: 'POST',
    url: '/api/invites/join',
    headers: partner.headers,
    payload: { token },
  });
  expect(joined.statusCode).toBe(200);

  return {
    server,
    log,
    jev,
    recorder,
    partner,
    ledgerId,
    async save(member: Member, transaction: TransactionInput): Promise<{ id: string }> {
      const response = await server.app.inject({
        method: 'POST',
        url: `/api/groups/${ledgerId}/transactions`,
        headers: member.headers,
        payload: { transactions: [transaction] },
      });
      expect(response.statusCode).toBe(200);
      return response.json()[0].transaction;
    },
    setHidden(member: Member, transactionId: string, hidden: boolean) {
      return server.app.inject({
        method: 'PUT',
        url: `/api/groups/${ledgerId}/transactions/${transactionId}/hidden`,
        headers: member.headers,
        payload: { hidden },
      });
    },
    async listed(member: Member): Promise<{ id: string; hidden: boolean }[]> {
      const response = await server.app.inject({
        url: `/api/groups/${ledgerId}/transactions`,
        headers: member.headers,
      });
      expect(response.statusCode).toBe(200);
      return response.json();
    },
    async query(member: Member, filters: Partial<LedgerQuery> = {}): Promise<Summary> {
      const response = await server.app.inject({
        method: 'POST',
        url: `/api/groups/${ledgerId}/query`,
        headers: member.headers,
        payload: { ...everything, ...filters },
      });
      expect(response.statusCode).toBe(200);
      return response.json();
    },
  };
}

function month(from: string, to: string): Partial<LedgerQuery> {
  return { period: 'custom', from, to };
}

it("hides a recorder's row from every other member's list, query and total while the recorder still sees it marked", async () => {
  const ledger = await sharedLedger();
  const { recorder, partner } = ledger;
  const secret = await ledger.save(
    recorder,
    input({ merchant: hiddenMerchant, amount: hiddenAmountWon, consumerId: partner.userId }),
  );
  await ledger.save(recorder, input({ amount: 3000 }));
  await ledger.save(partner, input({ amount: 7000 }));

  const hidden = await ledger.setHidden(recorder, secret.id, true);
  expect(hidden.statusCode).toBe(200);
  expect(hidden.json()).toMatchObject({ id: secret.id, hidden: true, revision: 1 });

  const partnerRows = await ledger.listed(partner);
  expect(partnerRows.map(row => row.id)).not.toContain(secret.id);
  expect(JSON.stringify(partnerRows)).not.toContain(hiddenMerchant);
  expect(partnerRows.every(row => !row.hidden)).toBe(true);
  expect((await ledger.listed(recorder)).find(row => row.id === secret.id)?.hidden).toBe(true);

  expect((await ledger.query(partner)).summary).toMatchObject({ total: 10_000, count: 2 });
  expect((await ledger.query(recorder)).summary).toMatchObject({ total: 133_457, count: 3 });

  const searched = await ledger.query(partner, { merchant: hiddenMerchant });
  expect(searched).toMatchObject({ summary: { total: 0, count: 0 }, transactions: [] });
  expect((await ledger.query(partner, { consumerId: partner.userId })).summary.total).toBe(0);
  expect((await ledger.query(partner, { ownerId: recorder.userId })).summary.total).toBe(3000);
});

it('shows the row to every member again once the recorder unhides it', async () => {
  const ledger = await sharedLedger();
  const { recorder, partner } = ledger;
  const secret = await ledger.save(recorder, input({ amount: hiddenAmountWon }));
  await ledger.setHidden(recorder, secret.id, true);

  const shown = await ledger.setHidden(recorder, secret.id, false);
  expect(shown.statusCode).toBe(200);
  expect(shown.json()).toMatchObject({ hidden: false, revision: 1 });
  expect((await ledger.listed(partner)).map(row => row.id)).toEqual([secret.id]);
  expect((await ledger.query(partner)).summary.total).toBe(hiddenAmountWon);
});

it("refuses another member's hide, edit and people writes to a hidden row exactly as for a missing row", async () => {
  const ledger = await sharedLedger();
  const { recorder, partner, ledgerId, server } = ledger;
  const secret = await ledger.save(recorder, input({ amount: hiddenAmountWon }));
  await ledger.setHidden(recorder, secret.id, true);

  const writes = (transactionId: string) => [
    ledger.setHidden(partner, transactionId, false),
    server.app.inject({
      method: 'PATCH',
      url: `/api/groups/${ledgerId}/transactions/${transactionId}`,
      headers: partner.headers,
      payload: { revision: 1, category: '쇼핑' },
    }),
    server.app.inject({
      method: 'PUT',
      url: `/api/groups/${ledgerId}/transactions/${transactionId}/people`,
      headers: partner.headers,
      payload: { revision: 1, payerId: null, consumerId: null },
    }),
  ];
  const onHidden = await Promise.all(writes(secret.id));
  const onMissing = await Promise.all(writes(randomUUID()));

  expect(onHidden.map(response => [response.statusCode, response.json()])).toEqual(
    onMissing.map(response => [response.statusCode, response.json()]),
  );
  expect(onHidden.map(response => response.statusCode)).toEqual([404, 404, 404]);
  expect((await ledger.listed(recorder))[0]).toMatchObject({ hidden: true, category: '식비' });
});

it('keeps hiding apart from edits: the revision stays, so an edit made before hiding still saves', async () => {
  const ledger = await sharedLedger();
  const { recorder, ledgerId, server } = ledger;
  const secret = await ledger.save(recorder, input({ classification: 'suggested' }));
  await ledger.setHidden(recorder, secret.id, true);

  const edited = await server.app.inject({
    method: 'PATCH',
    url: `/api/groups/${ledgerId}/transactions/${secret.id}`,
    headers: recorder.headers,
    payload: { revision: 1, category: '쇼핑' },
  });
  expect(edited.statusCode).toBe(200);
  expect(edited.json()).toMatchObject({ revision: 2, hidden: true, category: '쇼핑' });
});

it('hides a refund with its purchase, and keeps an instalment plan out of the other member’s monthly totals', async () => {
  const ledger = await sharedLedger();
  const { recorder, partner } = ledger;
  const purchase = await ledger.save(
    recorder,
    input({ merchant: hiddenMerchant, amount: 100_000, installments: 3, date: '2026-10-15' }),
  );
  const refund = await ledger.save(
    recorder,
    input({
      merchant: hiddenMerchant,
      amount: 10_000,
      kind: 'refund',
      refundOf: purchase.id,
      date: '2026-11-02',
    }),
  );
  await ledger.save(partner, input({ amount: 7000, date: '2026-10-20' }));

  const october = month('2026-10-01', '2026-10-31');
  const november = month('2026-11-01', '2026-11-30');
  const december = month('2026-12-01', '2026-12-31');
  expect((await ledger.query(partner, october)).summary.total).toBe(37_000);

  expect((await ledger.setHidden(recorder, purchase.id, true)).statusCode).toBe(200);

  expect((await ledger.listed(partner)).map(row => row.id)).toEqual([expect.any(String)]);
  expect((await ledger.query(partner, october)).summary).toMatchObject({ total: 7000, count: 1 });
  expect((await ledger.query(partner, november)).summary).toMatchObject({ total: 0, count: 0 });
  expect((await ledger.query(partner, december)).summary).toMatchObject({ total: 0, count: 0 });

  const recorderRows = await ledger.listed(recorder);
  expect(recorderRows.find(row => row.id === refund.id)?.hidden).toBe(true);
  expect((await ledger.query(recorder, october)).summary.total).toBe(37_000);
  expect((await ledger.query(recorder, november)).summary.total).toBe(30_000);
  expect((await ledger.query(recorder, december)).summary.total).toBe(30_000);

  const refundShown = await ledger.setHidden(recorder, refund.id, false);
  expect(refundShown.statusCode).toBe(409);
  expect(refundShown.json()).toEqual({
    error: '원 결제가 숨겨져 있어요. 원 결제를 먼저 보이게 하세요.',
  });
});

it('hides a refund saved after its purchase was hidden, in the save reply and for the partner', async () => {
  const ledger = await sharedLedger();
  const { recorder, partner } = ledger;
  const purchase = await ledger.save(recorder, input({ merchant: hiddenMerchant, amount: 20_000 }));
  await ledger.save(partner, input({ amount: 7000 }));
  await ledger.setHidden(recorder, purchase.id, true);

  const refund = await ledger.save(
    recorder,
    input({ merchant: hiddenMerchant, amount: 5000, kind: 'refund', refundOf: purchase.id }),
  );
  expect(refund).toMatchObject({ hidden: true });

  const partnerRows = await ledger.listed(partner);
  expect(partnerRows.map(row => row.id)).not.toContain(refund.id);
  expect(JSON.stringify(partnerRows)).not.toContain(hiddenMerchant);
  expect((await ledger.query(partner)).summary).toMatchObject({ total: 7000, count: 1 });
  expect((await ledger.query(recorder)).summary.total).toBe(22_000);
});

it('lets the recorder hide only a refund, so the other member sees the whole purchase', async () => {
  const ledger = await sharedLedger();
  const { recorder, partner } = ledger;
  const purchase = await ledger.save(recorder, input({ amount: 20_000 }));
  const refund = await ledger.save(
    recorder,
    input({ amount: 5000, kind: 'refund', refundOf: purchase.id }),
  );

  expect((await ledger.setHidden(recorder, refund.id, true)).statusCode).toBe(200);
  expect((await ledger.listed(partner)).map(row => row.id)).toEqual([purchase.id]);
  expect((await ledger.query(partner)).summary.total).toBe(20_000);
  expect((await ledger.query(recorder)).summary.total).toBe(15_000);
});

it("answers another member's chat without the hidden row and sends Jev none of it", async () => {
  const ledger = await sharedLedger();
  const { recorder, partner, ledgerId, server, jev } = ledger;
  const secret = await ledger.save(
    recorder,
    input({ merchant: hiddenMerchant, amount: hiddenAmountWon }),
  );
  await ledger.save(partner, input({ amount: 7000 }));
  await ledger.setHidden(recorder, secret.id, true);

  const ask = (member: Member) =>
    server.app.inject({
      method: 'POST',
      url: `/api/groups/${ledgerId}/chat`,
      headers: member.headers,
      payload: { prompt: '전체 소비 얼마야?' },
    });

  const partnerAnswer = await ask(partner);
  expect(partnerAnswer.statusCode).toBe(200);
  expect(partnerAnswer.json().text).toContain('7,000원');
  expect(partnerAnswer.body).not.toContain(hiddenMerchant);
  expect(partnerAnswer.body).not.toContain(secret.id);
  expect((await ask(recorder)).json().text).toContain('130,457원');

  const sentToJev = jev.mock.calls
    .map(([, init]) => (typeof init?.body === 'string' ? init.body : ''))
    .join('\n');
  expect(sentToJev).not.toContain(hiddenMerchant);
  expect(sentToJev).not.toContain(String(hiddenAmountWon));
});

it('logs hiding by ids, change and revision only', async () => {
  const ledger = await sharedLedger();
  const { recorder, log } = ledger;
  const secret = await ledger.save(
    recorder,
    input({ merchant: hiddenMerchant, amount: hiddenAmountWon }),
  );
  await ledger.setHidden(recorder, secret.id, true);
  await ledger.setHidden(recorder, secret.id, false);

  const changes = log.lines.filter(line => line.event === 'transaction.updated');
  expect(changes.map(line => [line.transactionId, line.change, line.revision])).toEqual([
    [secret.id, 'hidden', 1],
    [secret.id, 'shown', 1],
  ]);
  const everyLine = log.raw.join('\n');
  expect(everyLine).not.toContain(hiddenMerchant);
  expect(everyLine).not.toContain(String(hiddenAmountWon));
});

it("leaves others' hidden rows out of a departing member's deletion preview, and departure still clears them", async () => {
  const ledger = await sharedLedger();
  const { recorder, partner, server, ledgerId } = ledger;
  const visible = await ledger.save(recorder, input({ consumerId: partner.userId }));
  const secret = await ledger.save(
    recorder,
    input({ amount: hiddenAmountWon, payerId: partner.userId, consumerId: partner.userId }),
  );
  await ledger.save(recorder, input({ amount: 1000, kind: 'refund', refundOf: secret.id }));
  await ledger.setHidden(recorder, secret.id, true);

  expect(
    (await accountDeletionImpact(server.store, partner.userId)).otherAuthorsPeopleReferences,
  ).toBe(1);

  const left = await server.app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/leave`,
    headers: partner.headers,
  });
  expect(left.statusCode).toBe(200);
  const rows = await ledger.listed(recorder);
  expect(rows.find(row => row.id === visible.id)).toMatchObject({ consumerId: null });
  expect(rows.find(row => row.id === secret.id)).toMatchObject({
    hidden: true,
    payerId: null,
    consumerId: null,
  });
});
