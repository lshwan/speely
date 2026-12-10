import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { TransactionInput } from '../../domain/contracts';
import { blindSessionPrerequisiteProblems } from '../../scripts/device/exploratory/blind-prerequisites';
import { runExploratorySession } from '../../scripts/device/exploratory/exploratory-session';
import {
  isReleaseBlockingHit,
  stagingWatchFilter,
} from '../../scripts/device/exploratory/log-oracles';
import {
  readTriage,
  triageStatus,
  untriagedRecord,
  type Triage,
} from '../../scripts/device/exploratory/session-triage';
import {
  newBlindAccount,
  registerBlindAccount,
  removeBlindAccounts,
  type BlindAccount,
  type StagingMail,
} from '../../scripts/device/exploratory/staging-accounts';
import {
  startApiLedgerWatch,
  startStagingLogWatch,
} from '../../scripts/device/exploratory/staging-watches';
import { prepareStagingAccounts } from '../../scripts/device/exploratory/session-targets';
import { createTeardown, type Teardown } from '../../scripts/device/exploratory/session-teardown';
import { startProductionWatch } from '../../scripts/device/exploratory/session-watches';
import { transientReadBoundMs } from '../../scripts/operations/staging/google-api-retry';
import type { OracleHit } from '../../scripts/device/exploratory/log-oracles';

// The blind session against staging, with staging's API and Resend faked behind fetch and gcloud and adb
// faked on PATH: nothing reaches a cloud project, Resend or a phone.

const origin = 'https://staging.speely.app';

const resendKey = 're_synthetic_staging_key';

const mail: StagingMail = { origin, resendKey };

const scratch: string[] = [];

async function scratchDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(await realpath(tmpdir()), prefix));
  scratch.push(directory);
  return directory;
}

const originalPath = process.env.PATH;

afterEach(async () => {
  vi.unstubAllGlobals();
  process.env.PATH = originalPath;
  for (const directory of scratch.splice(0)) await rm(directory, { recursive: true, force: true });
});

type FakeUser = { id: string; name: string; email: string; password: string; verified: boolean };

type FakeTransaction = Omit<TransactionInput, 'amount'> & {
  amount: number;
  id: string;
  ownerId: string;
  groupId: string;
  createdAt: string;
};

type SentMail = { id: string; to: string; subject: string; text: string };

/** A ledger shared between accounts: who belongs to it now, and whose rows are still in it. */
type SharedLedger = {
  id: string;
  ownerId: string;
  memberIds: Set<string>;
  rowOwnerIds: Set<string>;
};

/** Staging's account, ledger and mail routes, as far as the session uses them, and Resend's sent-mail listing. */
function fakeStaging() {
  const users = new Map<string, FakeUser>();
  const sessions = new Map<string, string>();
  const transactions: FakeTransaction[] = [];
  const sent: SentMail[] = [];
  const outbox: Array<SentMail & { listingsLeft: number }> = [];
  const grants = new Map<string, { userId: string; kind: 'verify' | 'recover' }>();
  const sharedLedgers: SharedLedger[] = [];
  const deletionSuccessors: Record<string, string>[] = [];
  const failures = { me: 0 };
  // The server's one recovery mail a minute per account: a request inside that minute sends nothing.
  const recoveryThrottle = { swallowNext: false };
  // Staging's mail stopped altogether (a spent daily budget, a Resend refusal): nothing is sent.
  const mailPath = { stopped: false };
  // How many more Resend listings the next recovery mail takes to appear in.
  const slowDelivery = { nextRecoveryListings: 0 };

  const json = (status: number, body: unknown, headers: [string, string][] = []) =>
    new Response(JSON.stringify(body), {
      status,
      headers: [['content-type', 'application/json'], ...headers],
    });

  const signedIn = (user: FakeUser) => {
    const token = randomUUID();
    sessions.set(token, user.id);
    return json(200, { csrf: 'csrf', user: { id: user.id } }, [
      ['set-cookie', `speely_session=${token}; Path=/; Secure; HttpOnly; SameSite=Strict`],
    ]);
  };

  const mailTo = (user: FakeUser, kind: 'verify' | 'recover') => {
    if (mailPath.stopped) return;
    const token = randomUUID().replaceAll('-', '').padEnd(64, '0');
    // A new link invalidates the account's earlier ones of the same kind, as the server's grants do.
    for (const [earlier, grant] of grants)
      if (grant.userId === user.id && grant.kind === kind) grants.delete(earlier);
    grants.set(token, { userId: user.id, kind });
    const email = {
      id: randomUUID(),
      to: user.email,
      subject: kind === 'verify' ? 'Speely 이메일 인증' : 'Speely 비밀번호 재설정',
      text: `링크: ${origin}/#${kind}=${token}`,
    };
    if (kind === 'verify') {
      sent.unshift(email);
      return;
    }
    // Resend lists a recovery mail only after one more listing, as its delivery is asynchronous.
    outbox.push({ ...email, listingsLeft: 1 + slowDelivery.nextRecoveryListings });
    slowDelivery.nextRecoveryListings = 0;
  };

  const sessionUser = (init: RequestInit | undefined): FakeUser | undefined => {
    const cookie = new Headers(init?.headers).get('cookie') ?? '';
    const userId = sessions.get(cookie.replace('speely_session=', ''));
    return userId === undefined ? undefined : users.get(userId);
  };

  const byEmail = (email: string) => [...users.values()].find(user => user.email === email);

  const bodyOf = (init: RequestInit | undefined) =>
    z
      .record(z.string(), z.string())
      .parse(JSON.parse(typeof init?.body === 'string' ? init.body : '{}'));

  function staging(path: string, init: RequestInit | undefined): Response {
    const method = init?.method ?? 'GET';
    if (method === 'POST' && path === '/api/auth/register') {
      const { name, email, password } = bodyOf(init);
      if (byEmail(email)) return json(409, { error: '이 이메일로 가입할 수 없습니다.' });
      const user = { id: randomUUID(), name, email, password, verified: false };
      users.set(user.id, user);
      return signedIn(user);
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const { email, password } = bodyOf(init);
      const user = byEmail(email);
      return user?.password === password ? signedIn(user) : json(401, { error: 'no' });
    }
    if (method === 'POST' && path === '/api/auth/recovery/request') {
      const user = byEmail(bodyOf(init).email);
      if (recoveryThrottle.swallowNext) recoveryThrottle.swallowNext = false;
      else if (user?.verified) mailTo(user, 'recover');
      return json(200, { ok: true });
    }
    if (method === 'POST' && path === '/api/auth/recovery/confirm') {
      const { token, newPassword } = bodyOf(init);
      const grant = grants.get(token);
      const user = grant?.kind === 'recover' ? users.get(grant.userId) : undefined;
      if (!user) return json(400, { error: 'bad token' });
      user.password = newPassword;
      for (const [session, userId] of sessions) if (userId === user.id) sessions.delete(session);
      return json(200, { ok: true });
    }
    const user = sessionUser(init);
    if (!user) return json(401, { error: 'signed out' });
    if (method === 'POST' && path === '/api/account/email-verification/request') {
      if (bodyOf(init).currentPassword !== user.password) return json(400, { error: 'password' });
      mailTo(user, 'verify');
      return json(200, { ok: true });
    }
    if (method === 'POST' && path === '/api/account/email-verification/confirm') {
      const grant = grants.get(bodyOf(init).token);
      if (grant?.kind !== 'verify' || grant.userId !== user.id) return json(400, { error: 'x' });
      user.verified = true;
      return json(200, { verified: true });
    }
    if (path === '/api/account/deletion-impact')
      return json(200, {
        groups: sharedLedgers
          .filter(shared => shared.ownerId === user.id)
          .map(shared => ({
            id: shared.id,
            successors: [...shared.memberIds]
              .filter(memberId => memberId !== user.id)
              .map(memberId => ({ id: memberId })),
          })),
      });
    if (method === 'POST' && path === '/api/account/delete') {
      const { currentPassword, successors } = z
        .object({ currentPassword: z.string(), successors: z.record(z.string(), z.string()) })
        .passthrough()
        .parse(JSON.parse(typeof init?.body === 'string' ? init.body : '{}'));
      if (currentPassword !== user.password) return json(400, { error: 'password' });
      deletionSuccessors.push(successors);
      for (const shared of sharedLedgers.filter(candidate => candidate.ownerId === user.id)) {
        const others = [...shared.memberIds].filter(memberId => memberId !== user.id);
        if (others.length > 0 && !others.includes(successors[shared.id] ?? ''))
          return json(409, { error: '공유 가계부를 이어 관리할 참여자를 선택하세요.' });
        if (others.length === 0 && [...shared.rowOwnerIds].some(id => id !== user.id))
          return json(409, { error: '다른 작성자의 자료가 남은 가계부…' });
      }
      for (const shared of sharedLedgers) {
        if (shared.ownerId === user.id) shared.ownerId = successors[shared.id] ?? '';
        shared.memberIds.delete(user.id);
        shared.rowOwnerIds.delete(user.id);
      }
      users.delete(user.id);
      return json(200, { ok: true });
    }
    if (path === '/api/me') {
      if (failures.me > 0) {
        failures.me -= 1;
        return json(500, { error: 'boom' });
      }
      return json(200, {
        user: { id: user.id },
        groups: [{ id: `ledger-${user.id}`, ownerId: user.id }],
      });
    }
    const ledger = /^\/api\/groups\/([^/]+)\/(members|transactions)$/.exec(path);
    if (ledger && ledger[1] === `ledger-${user.id}`)
      return ledger[2] === 'members'
        ? json(200, [{ id: user.id, name: user.name }])
        : json(
            200,
            transactions.filter(transaction => transaction.groupId === ledger[1]),
          );
    return json(404, { error: 'not found' });
  }

  function resend(url: URL): Response {
    if (url.pathname === '/emails') {
      const listed = json(200, {
        data: sent.map(({ id, to, subject }) => ({ id, to: [to], subject })),
      });
      for (const pending of outbox) pending.listingsLeft -= 1;
      const arrived = outbox.filter(pending => pending.listingsLeft <= 0);
      for (const { id, to, subject, text } of arrived) {
        outbox.splice(
          outbox.findIndex(pending => pending.id === id),
          1,
        );
        sent.unshift({ id, to, subject, text });
      }
      return listed;
    }
    const email = sent.find(candidate => url.pathname === `/emails/${candidate.id}`);
    return email ? json(200, { text: email.text }) : json(404, {});
  }

  const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === 'https://api.resend.com') return resend(url);
    if (url.origin === origin) return staging(url.pathname, init);
    throw new Error(`unexpected fetch to ${url.origin}`);
  });
  vi.stubGlobal('fetch', fetchStub);
  return {
    users,
    sessions,
    transactions,
    sent,
    sharedLedgers,
    deletionSuccessors,
    failures,
    recoveryThrottle,
    slowDelivery,
    mailPath,
    fetchStub,
    byEmail,
  };
}

function purchase(
  owner: { userId: string },
  overrides: Partial<FakeTransaction> = {},
): FakeTransaction {
  return {
    id: randomUUID(),
    ownerId: owner.userId,
    groupId: `ledger-${owner.userId}`,
    createdAt: '2026-10-24T01:00:00.000Z',
    clientId: randomUUID(),
    merchant: '합성 상점',
    issuer: '합성카드',
    amount: 12000,
    currency: 'KRW',
    date: '2026-10-24',
    time: '10:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    payerId: null,
    consumerId: null,
    groupCategoryId: null,
    ...overrides,
  };
}

function collectingSink(hits: OracleHit[]) {
  return async (found: ReadonlyArray<OracleHit>) => {
    hits.push(...found);
  };
}

it('registers each account through the verification mail staging sends, at a test address', async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  expect(account.email).toMatch(/^delivered\+blind-[\w-]+@resend\.dev$/);
  const registered = await registerBlindAccount(mail, account);
  expect(staging.byEmail(account.email)).toMatchObject({ verified: true });
  expect(registered.userId).toBe(staging.byEmail(account.email)?.id);
  expect(staging.sent.map(sent => sent.subject)).toEqual(['Speely 이메일 인증']);
});

it('deletes an account at teardown however the agent left it', async () => {
  const staging = fakeStaging();
  const untouched = newBlindAccount('합성 지민');
  const deletedByAgent = newBlindAccount('합성 서준');
  const passwordChanged = newBlindAccount('합성 하늘');
  for (const account of [untouched, deletedByAgent, passwordChanged])
    await registerBlindAccount(mail, account);
  const agentsCopy = staging.byEmail(deletedByAgent.email);
  if (agentsCopy) staging.users.delete(agentsCopy.id);
  // The agent asked for a recovery link it cannot read, then changed the password in settings.
  await fetch(`${origin}/api/auth/recovery/request`, {
    method: 'POST',
    body: JSON.stringify({ email: passwordChanged.email }),
  });
  // Minutes pass before teardown: Resend has long listed that mail.
  await fetch('https://api.resend.com/emails');
  const changed = staging.byEmail(passwordChanged.email);
  if (changed) changed.password = 'the agent typed this';

  expect(await removeBlindAccounts(mail, [untouched, deletedByAgent, passwordChanged])).toEqual({
    removed: [
      { email: deletedByAgent.email, removal: 'already-gone' },
      { email: untouched.email, removal: 'deleted' },
      { email: passwordChanged.email, removal: 'deleted' },
    ],
    failures: [],
  });
  // The probe sign-up that showed the address free is deleted too: nothing of the session is left.
  expect(staging.users.size).toBe(0);
  expect(staging.sent.filter(sent => sent.subject === 'Speely 비밀번호 재설정')).toHaveLength(2);
});

// Waits long enough for the fake's polls, short enough for a test.
const quickMail: StagingMail = { ...mail, waits: { deliveryMs: 3000, recoveryCooldownMs: 3000 } };

it("asks for recovery again once the minute an agent's recent request holds it back has passed", async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  await registerBlindAccount(mail, account);
  const changed = staging.byEmail(account.email);
  if (changed) changed.password = 'the agent typed this';
  staging.recoveryThrottle.swallowNext = true;

  expect(await removeBlindAccounts(quickMail, [account])).toEqual({
    removed: [{ email: account.email, removal: 'deleted' }],
    failures: [],
  });
  expect(staging.users.size).toBe(0);
});

it('ignores a first recovery mail that arrives after the wait, since asking again invalidated it', async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  await registerBlindAccount(mail, account);
  const changed = staging.byEmail(account.email);
  if (changed) changed.password = 'the agent typed this';
  // The first mail appears only once the cooldown wait's three polls are over.
  staging.slowDelivery.nextRecoveryListings = 2;

  expect(await removeBlindAccounts(quickMail, [account])).toEqual({
    removed: [{ email: account.email, removal: 'deleted' }],
    failures: [],
  });
});

it('leaves an address the agent signed up again at for down, without failing teardown', async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  await registerBlindAccount(mail, account);
  // The agent deleted the account and registered again at the same address; it can never verify it.
  const original = staging.byEmail(account.email);
  if (original) staging.users.delete(original.id);
  await fetch(`${origin}/api/auth/register`, {
    method: 'POST',
    body: JSON.stringify({ name: '새 이름', email: account.email, password: 'agent password' }),
  });

  expect(await removeBlindAccounts(quickMail, [account])).toEqual({
    removed: [{ email: account.email, removal: 'taken-over' }],
    failures: [],
  });
  expect(staging.byEmail(account.email)).toMatchObject({ verified: false });
  // The probe that showed mail flowing is gone again: only the agent's account is left for down.
  expect(staging.users.size).toBe(1);
  expect(staging.sent.filter(sent => sent.to.includes('blind-probe'))).toHaveLength(1);
});

it('fails teardown rather than call an account taken over while no mail reaches anyone', async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  await registerBlindAccount(mail, account);
  const changed = staging.byEmail(account.email);
  if (changed) changed.password = 'the agent typed this';
  staging.mailPath.stopped = true;

  const removals = await removeBlindAccounts(quickMail, [account]);
  expect(removals.removed).toEqual([]);
  expect(String(removals.failures[0]?.error)).toContain("staging's mail path is unproven");
  // The probe is deleted even though its mail never came.
  expect([...staging.users.values()].map(user => user.email)).toEqual([account.email]);
});

it('still fails teardown when Resend stops answering during the wait', async () => {
  const staging = fakeStaging();
  const account = newBlindAccount('합성 지민');
  await registerBlindAccount(mail, account);
  const changed = staging.byEmail(account.email);
  if (changed) changed.password = 'the agent typed this';
  const reachStaging = staging.fetchStub.getMockImplementation();
  const mailReads = { count: 0 };
  staging.fetchStub.mockImplementation(async (input: string | URL, init?: RequestInit) => {
    if (!reachStaging) throw new Error('the fake staging has no handler');
    // Listings answer; reading a listed mail, which only the wait does, fails.
    const url = new URL(String(input));
    if (url.origin === 'https://api.resend.com' && url.pathname.startsWith('/emails/')) {
      mailReads.count += 1;
      return new Response('{}', { status: 500 });
    }
    return reachStaging(input, init);
  });

  const removals = await removeBlindAccounts(quickMail, [account]);
  expect(mailReads.count).toBe(1);
  expect(removals.removed).toEqual([]);
  expect(removals.failures.map(failure => failure.email)).toEqual([account.email]);
  expect(String(removals.failures[0]?.error)).toContain('Resend answered 500');
});

/** A teardown that also notes each step's label as it runs. */
function recordingTeardown(): Teardown & { ran: string[] } {
  const inner = createTeardown();
  const ran: string[] = [];
  return {
    ran,
    defer: (label, step) =>
      inner.defer(label, async () => {
        ran.push(label);
        await step();
      }),
    run: inner.run,
  };
}

it("reads staging's late log entries only after the accounts are removed, the ledger watch stopped first", async () => {
  fakeStaging();
  const teardown = recordingTeardown();
  const settled: string[] = [];
  await prepareStagingAccounts({
    target: { type: 'staging', origin, project: 'speely-staging', resendKey },
    settleLogs: async () => {
      settled.push('settled');
    },
    teardown,
    sink: async () => undefined,
  });
  expect(await teardown.run()).toEqual([]);
  expect(teardown.ran).toEqual([
    'staging ledger watch',
    'staging accounts',
    'late staging log entries',
  ]);
  expect(settled).toEqual(['settled']);
});

it("hands a shared ledger on and retries a deletion other members' rows held up", async () => {
  const staging = fakeStaging();
  const owner = await registerBlindAccount(mail, newBlindAccount('합성 지민'));
  const member = await registerBlindAccount(mail, newBlindAccount('합성 서준'));
  const formerMember = await registerBlindAccount(mail, newBlindAccount('합성 하늘'));
  staging.sharedLedgers.push(
    {
      id: 'household',
      ownerId: owner.userId,
      memberIds: new Set([owner.userId, member.userId]),
      rowOwnerIds: new Set([owner.userId, member.userId]),
    },
    {
      id: 'left-behind',
      ownerId: owner.userId,
      memberIds: new Set([owner.userId]),
      rowOwnerIds: new Set([formerMember.userId]),
    },
  );

  const removals = await removeBlindAccounts(mail, [
    owner.account,
    member.account,
    formerMember.account,
  ]);

  expect(removals.failures).toEqual([]);
  expect(removals.removed.map(removed => removed.email)).toEqual([
    member.account.email,
    formerMember.account.email,
    owner.account.email,
  ]);
  expect(staging.deletionSuccessors[0]).toEqual({ household: member.userId });
  expect(staging.users.size).toBe(0);
});

it('reports an account it could not remove and still removes the others', async () => {
  const staging = fakeStaging();
  const owner = await registerBlindAccount(mail, newBlindAccount('합성 지민'));
  const member = await registerBlindAccount(mail, newBlindAccount('합성 서준'));
  // Rows of an account the agent signed up itself, which the harness cannot remove.
  staging.sharedLedgers.push({
    id: 'left-behind',
    ownerId: owner.userId,
    memberIds: new Set([owner.userId]),
    rowOwnerIds: new Set(['an account the agent made']),
  });

  const removals = await removeBlindAccounts(mail, [owner.account, member.account]);

  expect(removals.removed).toEqual([{ email: member.account.email, removal: 'deleted' }]);
  expect(removals.failures.map(failure => failure.email)).toEqual([owner.account.email]);
});

async function watchedAccount(staging: ReturnType<typeof fakeStaging>, account: BlindAccount) {
  const registered = await registerBlindAccount(mail, account);
  return { userId: registered.userId, session: registered.session, staging };
}

it('checks the invariants that survive on staging through the API, and ends a view the agent signed out', async () => {
  const staging = fakeStaging();
  const first = await watchedAccount(staging, newBlindAccount('합성 지민'));
  const second = await watchedAccount(staging, newBlindAccount('합성 서준'));
  const bought = purchase(first, { amount: 10000 });
  const kept = purchase(first);
  staging.transactions.push(
    bought,
    kept,
    purchase(first, { kind: 'refund', amount: 15000, refundOf: bought.id }),
    purchase(second, { amount: 1.5 }),
  );
  const hits: OracleHit[] = [];
  const watch = startApiLedgerWatch({ views: [first, second], sink: collectingSink(hits) });
  try {
    expect(await watch.poll()).toBe('read');
    expect(hits.map(hit => hit.kind).toSorted()).toEqual([
      'invalid-payload',
      'refund-exceeds-purchase',
    ]);
    hits.length = 0;
    staging.transactions.splice(staging.transactions.indexOf(kept), 1);
    for (const [token, userId] of staging.sessions)
      if (userId === second.userId) staging.sessions.delete(token);
    expect(await watch.poll()).toBe('read');
    expect(hits.map(hit => hit.kind)).toEqual(['vanished-transaction']);
    expect(watch.endedViews()).toEqual([{ userId: second.userId, atMs: expect.any(Number) }]);
    staging.failures.me = 1;
    expect(await watch.poll()).toBe('failed');
    expect(hits.at(-1)).toMatchObject({ source: 'ledger', kind: 'watch-failed' });
  } finally {
    await watch.stop();
  }
});

it('queues no poll behind a read that is still retrying, so stopping waits for at most two reads', async () => {
  vi.useFakeTimers();
  try {
    const directory = await scratchDirectory('speely-staging-slow-watch-');
    const reads = { started: 0 };
    const watch = startStagingLogWatch({
      project: 'speely-staging',
      sinceMs: Date.now(),
      logPath: join(directory, 'staging-watch.jsonl'),
      sink: collectingSink([]),
      // Every read spends its whole retry bound on a rate limit before Cloud Logging answers.
      readEntries: () => {
        reads.started += 1;
        return new Promise(resolve => setTimeout(() => resolve([]), transientReadBoundMs));
      },
    });
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    const startedBeforeStop = reads.started;

    const stopped = { done: false };
    const stopping = watch.stop().then(() => {
      stopped.done = true;
    });
    await vi.advanceTimersByTimeAsync(2 * transientReadBoundMs);

    expect(startedBeforeStop).toBeLessThanOrEqual(60 / 3 + 1);
    expect(stopped.done).toBe(true);
    await stopping;
  } finally {
    vi.useRealTimers();
  }
});

it("turns staging's 5xx, error-level records and log.rejected into hits, never the phone's own requests", async () => {
  const directory = await scratchDirectory('speely-staging-watch-');
  const filters: string[] = [];
  const hits: OracleHit[] = [];
  const watch = startStagingLogWatch({
    project: 'speely-staging',
    sinceMs: Date.parse('2026-10-24T01:00:00Z'),
    logPath: join(directory, 'staging-watch.jsonl'),
    sink: collectingSink(hits),
    readEntries: async filter => {
      filters.push(filter);
      return [
        {
          timestamp: '2026-10-24T01:00:01Z',
          resource: { type: 'http_load_balancer' },
          httpRequest: { requestUrl: `${origin}/api/me`, status: 200, userAgent: 'SM-F971N' },
        },
        {
          timestamp: '2026-10-24T01:00:02Z',
          resource: { type: 'http_load_balancer' },
          httpRequest: { requestUrl: `${origin}/api/me`, status: 502, userAgent: 'SM-F971N' },
        },
        {
          timestamp: '2026-10-24T01:00:03Z',
          severity: 'WARNING',
          jsonPayload: { event: 'http.request', route: '/api/me', status: 503 },
        },
        {
          timestamp: '2026-10-24T01:00:04Z',
          severity: 'ERROR',
          jsonPayload: { event: 'server.error' },
        },
        {
          timestamp: '2026-10-24T01:00:05Z',
          severity: 'INFO',
          jsonPayload: { event: 'log.rejected' },
        },
        {
          timestamp: '2026-10-24T01:00:06Z',
          severity: 'ERROR',
          logName: 'projects/speely-staging/logs/speely-server',
          resource: { type: 'gce_instance' },
          textPayload: 'TypeError: boom at merchant 합성 상점',
        },
        {
          timestamp: '2026-10-24T01:00:07Z',
          severity: 'CRITICAL',
          jsonPayload: { message: 'runtime failure for 합성 지민' },
        },
      ];
    },
  });
  try {
    expect(await watch.poll()).toBe('read');
  } finally {
    await watch.stop();
  }
  expect(hits.map(hit => `${hit.source}:${hit.kind}`)).toEqual([
    'server:server-5xx',
    'server:server-5xx',
    'server:server-error',
    'server:log-rejected',
    'server:server-error',
    'server:server-error',
  ]);
  // An entry the parser has no shape for is named by its fixed fields; its payload never reaches the report.
  expect(hits.at(-2)?.detail).toBe(
    'severity=ERROR resource=gce_instance log=speely-server timestamp=2026-10-24T01:00:06Z payload=unparsed',
  );
  expect(JSON.stringify(hits)).not.toMatch(/boom|합성/);
  expect(filters[0]).toBe(stagingWatchFilter('2026-10-24T01:00:00.000Z'));
  expect(filters[0]).toContain('NOT jsonPayload.logStream:*');
  expect(() => stagingWatchFilter('" OR true')).toThrow('Unexpected watch start');
});

async function fakeTools(directory: string, tools: Record<string, string>): Promise<string> {
  for (const [name, script] of Object.entries(tools)) {
    const path = join(directory, name);
    await writeFile(path, `#!/bin/sh\n${script}\n`);
    await chmod(path, 0o755);
  }
  process.env.PATH = [directory, originalPath].join(delimiter);
  return join(directory, 'calls');
}

it("reads production's Cloud Logging by name, whatever project gcloud's configuration or the run names", async () => {
  const directory = await scratchDirectory('speely-production-project-');
  const calls = await fakeTools(directory, {
    gcloud: `echo "$@" >> "${join(directory, 'calls')}"; echo '[]'`,
  });
  const watch = startProductionWatch({
    phoneModel: 'SM-F971N',
    sinceMs: Date.now(),
    logPath: join(directory, 'production.jsonl'),
    sink: async () => undefined,
    onPhoneRequest: () => undefined,
  });
  try {
    expect(await watch.poll()).toBe('read');
  } finally {
    await watch.stop();
  }
  expect(await readFile(calls, 'utf8')).toContain('--project=speely ');
});

it('starts every finding untriaged and lets the release through only when each has a verdict with a reason', () => {
  const triage = untriagedRecord('session', [
    {
      title: 'Totals drift after a refund',
      severity: 'wrong data',
      steps: [],
      phoneSteps: [],
      screens: [],
    },
    { title: 'Typo on the import screen', steps: [], phoneSteps: [], screens: [] },
  ]);
  const titles = ['Totals drift after a refund', 'Typo on the import screen'];
  expect(triageStatus(triage, titles)).toEqual({
    type: 'blocked',
    untriaged: ['Totals drift after a refund', 'Typo on the import screen'],
    confirmed: [],
    missing: [],
    unexpected: [],
  });
  const triaged = (verdicts: Triage['findings']): Triage => ({ ...triage, findings: verdicts });
  const [drift, typo] = triage.findings;
  expect(
    triageStatus(
      triaged([
        { ...drift, verdict: 'cannot-reproduce', note: 'tried 3 times on the Fold' },
        { ...typo, verdict: 'not-a-defect', note: '' },
      ]),
      titles,
    ),
  ).toEqual({
    type: 'blocked',
    untriaged: ['Typo on the import screen'],
    confirmed: [],
    missing: [],
    unexpected: [],
  });
  expect(
    triageStatus(
      triaged([
        {
          ...drift,
          verdict: 'confirmed-defect',
          note: 'tests/domain/ledger.test.ts reproduces it',
        },
        { ...typo, verdict: 'not-a-defect', note: 'intended wording' },
      ]),
      titles,
    ),
  ).toEqual({
    type: 'blocked',
    untriaged: [],
    confirmed: ['Totals drift after a refund'],
    missing: [],
    unexpected: [],
  });
  expect(
    triageStatus(
      triaged([
        { ...drift, verdict: 'cannot-reproduce', note: 'tried 3 times on the Fold' },
        { ...typo, verdict: 'not-a-defect', note: 'intended wording' },
      ]),
      titles,
    ),
  ).toEqual({ type: 'clear' });
  // Deleting a finding from the record, or renaming it, does not let the release through.
  expect(
    triageStatus(
      triaged([{ ...drift, verdict: 'cannot-reproduce', note: 'tried 3 times on the Fold' }]),
      titles,
    ),
  ).toMatchObject({ type: 'blocked', missing: ['Typo on the import screen'], unexpected: [] });
  expect(
    triageStatus(
      triaged([
        { ...drift, verdict: 'cannot-reproduce', note: 'tried 3 times on the Fold' },
        { ...typo, title: 'Something else', verdict: 'not-a-defect', note: 'fine' },
      ]),
      titles,
    ),
  ).toMatchObject({
    type: 'blocked',
    missing: ['Typo on the import screen'],
    unexpected: ['Something else'],
  });
});

it('names every missing prerequisite without changing anything on the phone', async () => {
  const directory = await scratchDirectory('speely-blind-prerequisites-');
  const calls = await fakeTools(directory, {
    claude: 'echo "2.0.0 (Claude Code)"',
    adb: [
      `echo "$@" >> "${join(directory, 'calls')}"`,
      'case "$*" in',
      '  devices) printf "List of devices attached\\nR5KL805YSDK\\tdevice\\n" ;;',
      '  *"ime list"*) echo "com.samsung.android.honeyboard/.service.HoneyBoardService" ;;',
      'esac',
    ].join('\n'),
  });
  const problems = await blindSessionPrerequisiteProblems({
    hostEnvironment: {},
    adbPath: join(directory, 'adb'),
    requestedSerial: 'R5KL805YSDK',
  });
  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain('CLAUDE_CODE_OAUTH_TOKEN');
  expect(problems[1]).toContain('ADB Keyboard');
  expect(await readFile(calls, 'utf8')).not.toMatch(/install|ime (enable|set)|settings put/);

  await fakeTools(directory, {
    adb: 'case "$*" in devices) printf "List of devices attached\\nR5KL805YSDK\\tdevice\\n" ;; *) echo "com.android.adbkeyboard/.AdbIME" ;; esac',
  });
  expect(
    await blindSessionPrerequisiteProblems({
      hostEnvironment: { CLAUDE_CODE_OAUTH_TOKEN: 'token' },
      adbPath: join(directory, 'adb'),
      requestedSerial: 'R5KL805YSDK',
    }),
  ).toEqual([]);
});

const summarySchema = z.looseObject({
  passed: z.boolean(),
  target: z.unknown(),
  oracleHits: z.array(z.looseObject({ kind: z.string() })),
});

async function stagingDryRun(entries: unknown[]) {
  const directory = await scratchDirectory('speely-staging-dry-run-');
  const gcloudCalls = join(directory, 'calls');
  await writeFile(join(directory, 'entries.json'), JSON.stringify(entries));
  await fakeTools(directory, {
    gcloud: `echo "$@" >> "${gcloudCalls}"; cat "${join(directory, 'entries.json')}"`,
  });
  const repoRoot = await scratchDirectory('speely-staging-repo-');
  const result = await runExploratorySession({
    repoRoot,
    mode: { type: 'dry-run' },
    target: { type: 'staging', origin, project: 'speely-staging', resendKey },
    budgetMinutes: 1,
    maxTurns: 1,
    maxBudgetUsd: 1,
    signal: new AbortController().signal,
    hostEnvironment: { PATH: originalPath },
  });
  const summary = summarySchema.parse(JSON.parse(await readFile(result.summaryPath, 'utf8')));
  return { result, summary, gcloudCalls };
}

beforeEach(() => {
  // A dry run never reaches staging's API or Resend.
  vi.stubGlobal('fetch', () => {
    throw new Error('a dry run must not fetch');
  });
});

it("runs a staging dry run against staging's logs only, and fails it on any oracle hit", async () => {
  const clean = await stagingDryRun([]);
  expect(clean.result.passed).toBe(true);
  expect(clean.summary.target).toEqual({ type: 'staging', origin });
  const reportFiles = await readdir(clean.result.reportDirectory, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of reportFiles.filter(file => file.isFile()))
    expect(await readFile(join(entry.parentPath, entry.name), 'utf8')).not.toContain(resendKey);
  expect(await readFile(clean.gcloudCalls, 'utf8')).toContain('--project=speely-staging ');
  expect(await readTriage(clean.result.reportDirectory)).toMatchObject({ findings: [] });

  const failing = await stagingDryRun([
    {
      timestamp: new Date(Date.now() + 1000).toISOString(),
      severity: 'ERROR',
      jsonPayload: { event: 'server.error' },
    },
  ]);
  expect(failing.summary.oracleHits.map(hit => hit.kind)).toEqual(['server-error']);
  expect(failing.result.passed).toBe(false);
});

it("keeps production's own errors as results, since real users' traffic is not the candidate's", () => {
  const hit = (source: OracleHit['source'], kind: string): OracleHit => ({
    source,
    kind,
    timeMs: 0,
    detail: '',
  });
  expect(isReleaseBlockingHit(hit('production', 'server-error'))).toBe(false);
  expect(isReleaseBlockingHit(hit('production', 'phone-request'))).toBe(true);
  expect(isReleaseBlockingHit(hit('server', 'server-error'))).toBe(true);
  expect(isReleaseBlockingHit(hit('ledger', 'refund-exceeds-purchase'))).toBe(true);
});

it('registers the accounts before touching the phone, and a stop meanwhile leaves the phone untouched', async () => {
  const staging = fakeStaging();
  const interrupted = new AbortController();
  const reachStaging = staging.fetchStub.getMockImplementation();
  staging.fetchStub.mockImplementation(async (input: string | URL, init?: RequestInit) => {
    if (!reachStaging) throw new Error('the fake staging has no handler');
    // Ctrl-C while the harness waits on staging's mail.
    if (new URL(String(input)).pathname === '/api/auth/register') interrupted.abort();
    return reachStaging(input, init);
  });
  const directory = await scratchDirectory('speely-staging-interrupted-');
  const adbCalls = join(directory, 'adb-calls');
  await fakeTools(directory, {
    gcloud: "echo '[]'",
    adb: `echo "$@" >> "${adbCalls}"`,
  });

  const result = await runExploratorySession({
    repoRoot: await scratchDirectory('speely-staging-repo-'),
    mode: {
      type: 'phone',
      adbPath: join(directory, 'adb'),
      requestedSerial: 'R5KL805YSDK',
      model: 'm',
    },
    target: { type: 'staging', origin, project: 'speely-staging', resendKey, logSettleMs: 0 },
    budgetMinutes: 1,
    maxTurns: 1,
    maxBudgetUsd: 1,
    signal: interrupted.signal,
    hostEnvironment: { PATH: originalPath },
  });

  expect(result.passed).toBe(false);
  // Registration comes first, so the phone is put back before the removal; here it was never reached.
  await expect(readFile(adbCalls, 'utf8')).rejects.toThrow('ENOENT');
  expect(staging.users.size).toBe(0);
});
