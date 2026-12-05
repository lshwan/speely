import { it, expect } from 'vitest';
import { mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { createApp } from '../../server/app';
import { deleteAccount } from '../../server/account/account-deletion';
import { createEncryptedBackup, restoreEncryptedBackup } from '../../server/backup/backup';
import { deliverPrivacyLog } from '../../server/backup/privacy-log';
import {
  planReconciliation,
  reconcileRestoredDatabase,
  type RestoredConsent,
} from '../../server/backup/restore-reconciliation';
import type { PrivacyLogEntry } from '../../server/backup/privacy-log-entry';
import { addLedger, createInvite, joinLedger, listLedgers } from '../../server/groups/service';
import { readPatternConsent, setPatternConsent } from '../../server/account/service';

const deletion = (
  userId: string,
  at: string,
  successors: Record<string, string> = {},
): PrivacyLogEntry => ({ type: 'accountDeletion', id: randomUUID(), userId, at, successors });

const withdrawal = (userId: string, at: string): PrivacyLogEntry => ({
  type: 'consentWithdrawal',
  id: randomUUID(),
  userId,
  at,
});

const consentOn = (updatedAt: string): RestoredConsent => ({ enabled: true, updatedAt });

it('re-applies deletions of accounts the restored ledger still has, once each, oldest first', () => {
  const restored = new Map([
    ['resurrected', consentOn('2026-10-01T00:00:00.000Z')],
    ['other', { enabled: false, updatedAt: null }],
  ]);

  expect(
    planReconciliation(
      [
        deletion('resurrected', '2026-10-03T00:00:00.000Z', { family: 'other' }),
        deletion('already-gone', '2026-10-02T00:00:00.000Z'),
        deletion('resurrected', '2026-10-02T00:00:00.000Z', { family: 'other' }),
      ],
      restored,
    ),
  ).toEqual([{ type: 'deleteAccount', userId: 'resurrected', successors: { family: 'other' } }]);
});

it('re-applies a withdrawal only where the restored consent is on and older than it', () => {
  const restored = new Map<string, RestoredConsent>([
    ['older', consentOn('2026-10-01T00:00:00.000Z')],
    ['changed-later', consentOn('2026-10-05T00:00:00.000Z')],
    ['same-moment', consentOn('2026-10-02T00:00:00.000Z')],
    ['already-off', { enabled: false, updatedAt: '2026-10-01T00:00:00.000Z' }],
    ['deleted-too', consentOn('2026-10-01T00:00:00.000Z')],
  ]);

  expect(
    planReconciliation(
      [
        withdrawal('older', '2026-10-02T00:00:00.000Z'),
        withdrawal('older', '2026-10-03T00:00:00.000Z'),
        withdrawal('changed-later', '2026-10-02T00:00:00.000Z'),
        withdrawal('same-moment', '2026-10-02T00:00:00.000Z'),
        withdrawal('already-off', '2026-10-02T00:00:00.000Z'),
        withdrawal('deleted-too', '2026-10-02T00:00:00.000Z'),
        deletion('deleted-too', '2026-10-03T00:00:00.000Z'),
      ],
      restored,
    ),
  ).toEqual([
    { type: 'withdrawConsent', userId: 'older' },
    { type: 'deleteAccount', userId: 'deleted-too', successors: {} },
  ]);
});

async function inDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'speely-reconcile-'));

  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function addUser(store: Store) {
  const id = randomUUID();
  await store.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run(id, `${id}@example.test`, '합성 사용자', 'unused');
  return id;
}

async function restoredAfterChanges(
  directory: string,
  change: (
    live: Store,
    people: { leaving: string; staying: string; withdrawing: string; group: string },
  ) => Promise<void>,
) {
  const live = await Store.openSqlite(join(directory, 'live.sqlite')),
    key = randomBytes(32),
    log = join(directory, 'privacy-log');

  try {
    const people = {
      leaving: await addUser(live),
      staying: await addUser(live),
      withdrawing: await addUser(live),
      group: '',
    };
    people.group = (await addLedger(live, people.leaving, '공유')).id;
    await joinLedger(
      live,
      people.staying,
      (await createInvite(live, people.leaving, people.group)).token,
    );
    await setPatternConsent(live, people.withdrawing, true);
    await createEncryptedBackup(join(directory, 'live.sqlite'), join(directory, 'backup'), key);

    await change(live, people);
    await deliverPrivacyLog(live.db, log);
    await restoreEncryptedBackup(
      join(directory, 'backup'),
      join(directory, 'restored.sqlite'),
      key,
    );
    return { ...people, log, restored: join(directory, 'restored.sqlite') };
  } finally {
    await live.close();
  }
}

it('deletes resurrected accounts and withdraws consent again, then lets production start', async () => {
  await inDirectory(async directory => {
    const { leaving, staying, withdrawing, group, log, restored } = await restoredAfterChanges(
      directory,
      async (live, people) => {
        await deleteAccount(live, people.leaving, { [people.group]: people.staying });
        await setPatternConsent(live, people.withdrawing, false);
      },
    );

    const before = await Store.openSqlite(restored);

    try {
      expect(await before.db.prepare('SELECT 1 FROM users WHERE id=?').get(leaving)).toBeDefined();
      expect((await readPatternConsent(before, withdrawing)).enabled).toBe(true);
    } finally {
      await before.close();
    }

    await expect(reconcileRestoredDatabase(restored, log)).resolves.toEqual({
      entriesRead: 2,
      deletedAccounts: 1,
      withdrawnConsents: 1,
    });
    const after = await Store.openSqlite(restored);

    try {
      expect(await after.db.prepare('SELECT 1 FROM users WHERE id=?').get(leaving)).toBeUndefined();
      expect(await listLedgers(after, staying)).toEqual([
        { id: group, name: '공유', ownerId: staying },
      ]);
      expect((await readPatternConsent(after, withdrawing)).enabled).toBe(false);
      const server = await createApp({ store: after, production: true });
      await server.app.close();
    } finally {
      await after.close();
    }
  });
});

it('keeps the quarantine when a logged deletion cannot be re-applied to the restored ledger', async () => {
  await inDirectory(async directory => {
    const { leaving, log, restored } = await restoredAfterChanges(
      directory,
      async (live, people) => {
        const lateMember = await addUser(live);
        await joinLedger(
          live,
          lateMember,
          (await createInvite(live, people.leaving, people.group)).token,
        );
        await deleteAccount(live, people.leaving, { [people.group]: lateMember });
      },
    );

    await expect(reconcileRestoredDatabase(restored, log)).rejects.toThrow(
      `Re-applying deleteAccount for account ${leaving} failed`,
    );
    const after = await Store.openSqlite(restored);

    try {
      expect(await after.db.prepare('SELECT 1 FROM users WHERE id=?').get(leaving)).toBeDefined();
      await expect(createApp({ store: after, production: true })).rejects.toThrow('quarantined');
    } finally {
      await after.close();
    }
  });
});

it('refuses to reconcile without a log directory or on a ledger that was not restored', async () => {
  await inDirectory(async directory => {
    const { restored } = await restoredAfterChanges(directory, async () => {});
    await expect(reconcileRestoredDatabase(restored, join(directory, 'missing'))).rejects.toThrow(
      'cannot be read',
    );
    await mkdir(join(directory, 'empty'));
    await expect(
      reconcileRestoredDatabase(join(directory, 'mistyped.sqlite'), join(directory, 'empty')),
    ).rejects.toThrow('does not exist');
    await expect(stat(join(directory, 'mistyped.sqlite'))).rejects.toThrow();
    await expect(
      reconcileRestoredDatabase(join(directory, 'live.sqlite'), join(directory, 'empty')),
    ).rejects.toThrow('not a quarantined restore');
  });
});
