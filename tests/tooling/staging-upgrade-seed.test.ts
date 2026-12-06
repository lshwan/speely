import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { transactionInputSchema } from '../../domain/contracts';
import { seedPreviousReleaseThroughApi } from '../../scripts/operations/staging/previous-release-api-seed';
import { readJson } from '../../scripts/operations/staging/staging-api';
import {
  readAgainThroughSession,
  readUpgradeSnapshot,
  snapshotKeptAccounts,
  writeUpgradeSnapshot,
} from '../../scripts/operations/staging/upgrade-seed';
import {
  missingFromView,
  upgradeSeedDifferences,
  type UpgradeSnapshot,
} from '../../scripts/operations/staging/upgrade-seed';
import {
  acceptanceOutputDirectory,
  acceptanceReportPath,
  appendKeptAccounts,
  readKeptAccounts,
} from '../acceptance/helpers/kept-accounts';
import { accountRegistry, settleCaseAccounts } from '../acceptance/helpers/synthetic-accounts';
import { caseTraces } from '../acceptance/helpers/case-traces';
import type { Mailbox } from '../acceptance/helpers/mailbox';

const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function temporaryFile(name: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'speely-upgrade-seed-'));
  temporaryRoots.push(root);
  return join(root, name);
}

const purchase = { clientId: 'c-1', merchant: '스타벅스 강남역점', amount: 5600, refundOf: null };
const refund = { clientId: 'c-2', merchant: '스타벅스 강남역점', amount: -5600, refundOf: 'c-1' };

describe('upgrade seed comparison', () => {
  it('holds when every record read before is still there, in any order, with fields added', () => {
    expect(
      missingFromView(
        [purchase, refund],
        [
          { ...refund, people: [] },
          { ...purchase, note: '' },
        ],
      ),
    ).toEqual([]);
  });

  it('names a lost record, a changed amount and a dropped field by their paths', () => {
    expect(missingFromView([purchase, refund], [purchase])).toEqual(['$ has 1 entries, not 2']);
    expect(missingFromView([purchase, refund], [purchase, purchase])).toEqual(['$[1]']);
    expect(
      missingFromView({ rows: [purchase] }, { rows: [{ ...purchase, amount: 5601 }] }),
    ).toEqual(['$.rows[0]']);
    const withoutRefundLink = { clientId: 'c-2', merchant: '스타벅스 강남역점', amount: -5600 };
    expect(missingFromView(refund, withoutRefundLink)).toEqual(['$.refundOf']);
    expect(missingFromView({ verified: true }, { verified: false })).toEqual(['$.verified']);
  });

  it('fails a migration that duplicated a transaction, whose totals would double', () => {
    expect(
      missingFromView({ rows: [purchase, refund] }, { rows: [purchase, purchase, refund] }),
    ).toEqual(['$.rows has 3 entries, not 2']);
  });

  it('reports an account or a view the check did not read again', () => {
    const snapshot: UpgradeSnapshot = {
      accounts: [
        {
          email: 'a@resend.dev',
          session: { cookie: 'speely_session=a', csrf: 'a' },
          views: { '/api/me': { user: { id: 'u-1' } }, '/api/x': [] },
        },
        {
          email: 'b@resend.dev',
          session: { cookie: 'speely_session=b', csrf: 'b' },
          views: { '/api/me': {} },
        },
      ],
    };
    expect(
      upgradeSeedDifferences(snapshot, [
        { email: 'a@resend.dev', views: { '/api/me': { user: { id: 'u-2' } } } },
      ]),
    ).toEqual([
      'a@resend.dev /api/me $.user.id',
      'a@resend.dev /api/x: not read again',
      'b@resend.dev: not read again',
    ]);
  });
});

describe('kept acceptance accounts', () => {
  const mailbox: Mailbox = {
    newAddress: () => `delivered+acceptance-${crypto.randomUUID()}@resend.dev`,
    awaitToken: () => Promise.reject(new Error('no mail is read here')),
  };

  it('keeps every account a case left, with its passwords newest first, instead of deleting it', async () => {
    const path = await temporaryFile('kept.jsonl');
    const { registry, keep } = accountRegistry(mailbox);
    const owner = registry.create('소유자');
    const partner = registry.create('파트너');
    const gone = registry.create('삭제됨');
    registry.passwordChanging(owner, 'new-password');
    registry.deleted(gone);

    await keep(path);
    await keep(path);

    const kept = await readKeptAccounts(path);
    expect(kept.map(account => account.name)).toEqual(['소유자', '파트너', '소유자', '파트너']);
    expect(kept[0].passwords).toEqual(['new-password', owner.password]);
    expect(kept[1].email).toBe(partner.email);
  });

  it('writes nothing for a case that left no account, and refuses a malformed line', async () => {
    const path = await temporaryFile('kept.jsonl');
    await appendKeptAccounts(path, []);
    await expect(readFile(path, 'utf8')).rejects.toThrow();

    await appendKeptAccounts(path, [{ name: 'a', email: 'a@resend.dev', passwords: ['p'] }]);
    await expect(
      appendKeptAccounts(path, [{ name: 'b', email: 'not an email', passwords: ['p'] }]),
    ).rejects.toThrow();
    expect(await readKeptAccounts(path)).toHaveLength(1);
  });

  it('names a labelled run its own report', () => {
    expect(acceptanceReportPath('acceptance-results', undefined)).toBe(
      'reports/acceptance-results.json',
    );
    expect(acceptanceReportPath('acceptance-results', 'previous-release-seed')).toBe(
      'reports/acceptance-results-previous-release-seed.json',
    );
    expect(() => acceptanceReportPath('acceptance-results', '../x')).toThrow();
  });

  it("gives a labelled run its own attachments, so the next run's clean-up cannot delete them", () => {
    expect(acceptanceOutputDirectory('acceptance-phone', undefined)).toBe('test-results');
    expect(acceptanceOutputDirectory('acceptance-phone', 'folded')).toBe(
      'test-results/acceptance-phone-folded',
    );
    expect(acceptanceOutputDirectory('acceptance-phone', 'unfolded')).toBe(
      'test-results/acceptance-phone-unfolded',
    );
    expect(() => acceptanceOutputDirectory('acceptance-phone', '../x')).toThrow();
  });
});

describe("settling a case's accounts", () => {
  it('keeps them in the named file and deletes nothing, or deletes them when no file is named', async () => {
    const calls: string[] = [];
    const handle = {
      cleanUp: async ({ origin }: { origin: string }) => {
        calls.push(`cleanUp ${origin}`);
      },
      keep: async (path: string) => {
        calls.push(`keep ${path}`);
      },
    };
    const origin = 'https://staging.speely.app';
    const traces = caseTraces(origin);
    await settleCaseAccounts(handle, { origin, traces, keptAccountsFile: '/run/kept.jsonl' });
    await settleCaseAccounts(handle, { origin, traces, keptAccountsFile: undefined });
    expect(calls).toEqual(['keep /run/kept.jsonl', 'cleanUp https://staging.speely.app']);
  });
});

describe('staging API rate limits', () => {
  const session = { origin: 'https://staging.speely.app', cookie: 'speely_session=s', csrf: 'c' };

  function answering(...responses: Response[]): string[] {
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (url: URL) => {
      requested.push(url.pathname);
      const response = responses.shift();
      if (!response) throw new Error('no more answers');
      return response;
    });
    return requested;
  }

  it('waits out a 429 that names its wait, then reads the answer', async () => {
    const requested = answering(
      new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      Response.json({ ok: true }),
    );
    expect(await readJson(session, '/api/me')).toEqual({ ok: true });
    expect(requested).toEqual(['/api/me', '/api/me']);
  });

  it('fails at once on a 429 without Retry-After', async () => {
    const requested = answering(new Response('', { status: 429 }), Response.json({ ok: true }));
    await expect(readJson(session, '/api/me')).rejects.toThrow('answered 429');
    expect(requested).toEqual(['/api/me']);
  });
});

describe('reading the seed again after the switch', () => {
  const account = {
    email: 'a@resend.dev',
    session: { cookie: 'speely_session=before-the-switch', csrf: 'csrf-before' },
    views: {},
  };

  it('reads through the session from before the switch, and reports it signed out when refused', async () => {
    const sentCookies: Array<string | null> = [];
    vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
      sentCookies.push(new Headers(init.headers).get('cookie'));
      return new Response('', { status: 401 });
    });
    expect(await readAgainThroughSession('https://staging.speely.app', account)).toBe(
      'a@resend.dev: the session from before the switch is signed out',
    );
    expect(sentCookies).toEqual(['speely_session=before-the-switch']);
  });

  it('reads every view, leaving out the session token', async () => {
    vi.stubGlobal('fetch', async (url: URL) =>
      url.pathname === '/api/me'
        ? Response.json({ csrf: 'new', user: { id: 'u-1' }, groups: [{ id: 'g-1' }] })
        : Response.json([]),
    );
    const read = await readAgainThroughSession('https://staging.speely.app', account);
    if (typeof read === 'string') throw new Error(read);
    expect(read.views['/api/me']).toEqual({ user: { id: 'u-1' }, groups: [{ id: 'g-1' }] });
    expect(Object.keys(read.views)).toContain('/api/groups/g-1/transactions');
  });
});

describe('the upgrade snapshot file', () => {
  it('refuses to write an empty seed, and tells a missing snapshot from a malformed one', async () => {
    const runDirectory = (await temporaryFile('run')).replace(/\/run$/, '');
    const settings = {
      origin: 'https://staging.speely.app',
      project: 'speely-staging',
      runDirectory,
    };
    await expect(readUpgradeSnapshot(settings)).rejects.toThrow('No upgrade snapshot at');
    await expect(writeUpgradeSnapshot(settings, { accounts: [] })).rejects.toThrow();
    await expect(readUpgradeSnapshot(settings)).rejects.toThrow('No upgrade snapshot at');

    await writeFile(join(runDirectory, 'upgrade-snapshot.json'), JSON.stringify({ accounts: [] }));
    const malformed = await readUpgradeSnapshot(settings).then(
      () => 'read',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(malformed).not.toContain('No upgrade snapshot');
    expect(malformed).toContain('accounts');
  });
});

/** A session cookie with the attributes the staging API insists the load balancer keeps. */
function signedInAnswer(userId: string): Response {
  return Response.json(
    { csrf: `csrf-${userId}`, user: { id: userId } },
    {
      headers: {
        'set-cookie': `speely_session=${userId}; Path=/; Secure; HttpOnly; SameSite=Strict`,
      },
    },
  );
}

describe('snapshotting the kept accounts before the switch', () => {
  const origin = 'https://staging.speely.app';
  const created = { name: '분류 규칙', email: 'rule@resend.dev', passwords: ['newer', 'older'] };
  const neverCreated = { name: '떠나는 주인', email: 'leaver@resend.dev', passwords: ['p'] };

  /** A deployment that knows only the created account, by its older password. */
  function deploymentKnowingCreated(): string[] {
    const signIns: string[] = [];
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      if (url.pathname === '/api/auth/login') {
        const { email, password } = z
          .object({ email: z.string(), password: z.string() })
          .parse(JSON.parse(z.string().parse(init.body)));
        signIns.push(`${email} ${password}`);
        return email === created.email && password === 'older'
          ? signedInAnswer('u-1')
          : new Response('', { status: 401 });
      }
      if (url.pathname === '/api/me')
        return Response.json({ csrf: 'c', user: { id: 'u-1' }, groups: [{ id: 'g-1' }] });
      return Response.json([]);
    });
    return signIns;
  }

  it('skips an account its case never signed up, by name and why, and snapshots the rest', async () => {
    const signIns = deploymentKnowingCreated();
    const snapshot = await snapshotKeptAccounts({
      origin,
      accounts: [neverCreated, created],
      refusedAccounts: 'skip',
      requiredEmails: [created.email],
    });
    expect(snapshot.skipped).toEqual([
      {
        name: '떠나는 주인',
        reason:
          "the deployment refused every password its case gave it, as it does an account a case never signed up (one that failed on the previous release's screens first)",
      },
    ]);
    expect(snapshot.accounts.map(account => account.email)).toEqual(['rule@resend.dev']);
    expect(snapshot.accounts[0].session).toEqual({
      cookie: 'speely_session=u-1',
      csrf: 'csrf-u-1',
    });
    expect(Object.keys(snapshot.accounts[0].views)).toContain('/api/groups/g-1/transactions');
    expect(signIns).toEqual([
      'leaver@resend.dev p',
      'rule@resend.dev newer',
      'rule@resend.dev older',
    ]);
  });

  it("fails on a refused account when the previous release's own specs kept it", async () => {
    deploymentKnowingCreated();
    await expect(
      snapshotKeptAccounts({
        origin,
        accounts: [created, neverCreated],
        refusedAccounts: 'fail',
        requiredEmails: [],
      }),
    ).rejects.toThrow('떠나는 주인: the deployment refused every password its case gave it');
  });

  it('fails when the account seeded through the API is refused or missing, even where refused accounts are skipped', async () => {
    deploymentKnowingCreated();
    await expect(
      snapshotKeptAccounts({
        origin,
        accounts: [created, neverCreated],
        refusedAccounts: 'skip',
        requiredEmails: [neverCreated.email],
      }),
    ).rejects.toThrow('떠나는 주인: the deployment refused every password its case gave it');
    await expect(
      snapshotKeptAccounts({
        origin,
        accounts: [created],
        refusedAccounts: 'skip',
        requiredEmails: ['seed@example.com'],
      }),
    ).rejects.toThrow('seed@example.com: required but not among the kept accounts');
  });

  it('fails on an answer that is not a refusal, even where refused accounts are skipped', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 502 }));
    await expect(
      snapshotKeptAccounts({
        origin,
        accounts: [created],
        refusedAccounts: 'skip',
        requiredEmails: [],
      }),
    ).rejects.toThrow('answered 502');
  });
});

describe('the screen-free seed of a release older than the case list', () => {
  const origin = 'https://staging.speely.app';

  /** Answers as the previous release does: its register and save contracts are strict. */
  function previousRelease(): Array<{ path: string; body: unknown }> {
    const requests: Array<{ path: string; body: unknown }> = [];
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      const body: unknown =
        init.body === undefined ? undefined : JSON.parse(z.string().parse(init.body));
      requests.push({ path: url.pathname, body });
      if (url.pathname === '/api/auth/register') return signedInAnswer('u-1');
      if (url.pathname === '/api/me')
        return Response.json({
          csrf: 'c',
          user: { id: 'u-1' },
          groups: [
            { id: 'g-shared', ownerId: 'u-2' },
            { id: 'g-own', ownerId: 'u-1' },
          ],
        });
      return Response.json({ saved: 3 });
    });
    return requests;
  }

  it('signs up without the categorization agreement and saves exact-won purchases in the personal ledger', async () => {
    const requests = previousRelease();
    const account = await seedPreviousReleaseThroughApi(origin, new Date('2026-12-06T03:00:00Z'));

    const [register, , save] = requests;
    expect(register.path).toBe('/api/auth/register');
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(register.body)).sort()).toEqual([
      'email',
      'name',
      'password',
    ]);
    expect(save.path).toBe('/api/groups/g-own/transactions');
    const saved = z
      .object({ transactions: z.array(transactionInputSchema) })
      .strict()
      .parse(save.body).transactions;
    expect(saved.map(row => row.amount)).toEqual([4800, 31200, 16500]);
    expect(new Set(saved.map(row => row.date))).toEqual(new Set(['2026-12-06']));
    expect(account).toEqual({
      name: '이전 릴리스 API 시드',
      email: z.object({ email: z.string() }).parse(register.body).email,
      passwords: [z.object({ password: z.string() }).parse(register.body).password],
    });
  });

  it('fails when the previous release refuses the seed', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 400 }));
    await expect(seedPreviousReleaseThroughApi(origin, new Date())).rejects.toThrow(
      'POST /api/auth/register answered 400',
    );
  });
});
