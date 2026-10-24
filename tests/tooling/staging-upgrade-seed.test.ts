import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  missingFromView,
  upgradeSeedDifferences,
  type UpgradeSnapshot,
} from '../../scripts/operations/staging/upgrade-seed';
import {
  acceptanceReportPath,
  appendKeptAccounts,
  readKeptAccounts,
} from '../acceptance/helpers/kept-accounts';
import { accountRegistry } from '../acceptance/helpers/synthetic-accounts';
import type { Mailbox } from '../acceptance/helpers/mailbox';

const temporaryRoots: string[] = [];

afterEach(async () => {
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
  it('holds when everything read before is still there, in any order, with fields added', () => {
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
    expect(missingFromView([purchase, refund], [purchase])).toEqual(['$[1]']);
    expect(
      missingFromView({ rows: [purchase] }, { rows: [{ ...purchase, amount: 5601 }] }),
    ).toEqual(['$.rows[0]']);
    const withoutRefundLink = { clientId: 'c-2', merchant: '스타벅스 강남역점', amount: -5600 };
    expect(missingFromView(refund, withoutRefundLink)).toEqual(['$.refundOf']);
    expect(missingFromView({ verified: true }, { verified: false })).toEqual(['$.verified']);
  });

  it('matches repeated records one to one', () => {
    expect(missingFromView([purchase, purchase], [purchase])).toEqual(['$[1]']);
  });

  it('reports an account or a view the check did not read again', () => {
    const snapshot: UpgradeSnapshot = {
      accounts: [
        { email: 'a@resend.dev', views: { '/api/me': { user: { id: 'u-1' } }, '/api/x': [] } },
        { email: 'b@resend.dev', views: { '/api/me': {} } },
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
});
