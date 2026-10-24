import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJson } from '../../scripts/operations/staging/staging-api';
import {
  readAgainThroughSession,
  readUpgradeSnapshot,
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
