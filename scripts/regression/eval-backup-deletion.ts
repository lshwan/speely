import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { createApp } from '../../server/app';
import { deleteAccount } from '../../server/account/account-deletion';
import { createEncryptedBackup, restoreEncryptedBackup } from '../../server/backup/backup';
import type { TransactionInput } from '../../domain/contracts';
import { importTransactions, listTransactions } from '../../server/ledger/service';
import { accountIdSchema, ledgerIdSchema } from '../../server/ids';
import { addLedger, createInvite, joinLedger, listLedgers } from '../../server/groups/service';
import { readPatternConsent, setPatternConsent } from '../../server/account/service';

const directory = await mkdtemp(join(tmpdir(), 'speely-deletion-backup-'));

const opened: Store[] = [],
  key = randomBytes(32);

const open = async (path: string) => {
  const store = await Store.openSqlite(path);
  opened.push(store);
  return store;
};

const report: { passed: boolean; checks: string[]; error?: string; scope: string } = {
  passed: false,
  checks: [],
  scope:
    'Synthetic actual file SQLite/encrypted backup/restore and production app startup rejection. Reproduces historical data resurrection inside quarantine; does not implement reconciliation, retention, deployment or remote storage.',
};

try {
  const livePath = join(directory, 'live.sqlite'),
    live = await open(livePath);

  const owner = accountIdSchema.parse(randomUUID()),
    family = accountIdSchema.parse(randomUUID());

  for (const id of [owner, family])
    await live.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, 'SYNTHETIC', 'unused');

  const group = ledgerIdSchema.parse((await addLedger(live, owner, 'SYNTHETIC')).id);

  await joinLedger(live, family, (await createInvite(live, owner, group)).token);
  await setPatternConsent(live, owner, true);

  const row = (amount: number): TransactionInput => ({
    clientId: randomUUID(),
    merchant: 'SYNTHETIC',
    issuer: '시험카드',
    amount,
    currency: 'KRW',
    date: '2026-09-09',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '카페',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  });

  await importTransactions(live, { accountId: owner, ledgerId: group, transactions: [row(3000)] });
  await importTransactions(live, {
    accountId: family,
    ledgerId: group,
    transactions: [{ ...row(5000), payerId: owner, consumerId: owner }],
  });

  const archive = join(directory, 'before.speely');
  await createEncryptedBackup(livePath, archive, key);

  assert.equal((await deleteAccount(live, owner, { [group]: family })).deletedTransactions, 1);
  assert.equal(
    (await live.db.prepare('SELECT COUNT(*) AS n FROM users WHERE id=?').get(owner))?.n,
    0,
  );
  assert.equal(
    (await listTransactions(live, family, group)).reduce((sum, t) => sum + t.amount, 0),
    5000,
  );
  assert.equal((await listTransactions(live, family, group))[0].payerId, null);
  assert.equal(
    (
      await live.db
        .prepare('SELECT COUNT(*) AS n FROM pattern_contributions WHERE user_id=?')
        .get(owner)
    )?.n,
    0,
  );
  report.checks.push(
    'Live deletion removes own purchase/contribution/account and preserves family 5000 KRW with cleared person references',
  );

  const restoredPath = join(directory, 'restored.sqlite');
  await restoreEncryptedBackup(archive, restoredPath, key);

  const restored = await open(restoredPath);
  assert.equal(
    (await restored.db.prepare('SELECT COUNT(*) AS n FROM users WHERE id=?').get(owner))?.n,
    1,
  );
  assert.equal(
    (await listTransactions(restored, family, group)).reduce((sum, t) => sum + t.amount, 0),
    8000,
  );
  assert.equal(
    (await listTransactions(restored, family, group)).find(t => t.ownerId === family)?.payerId,
    owner,
  );
  assert.equal((await readPatternConsent(restored, owner)).enabled, true);
  assert.equal((await listLedgers(restored, family))[0].ownerId, owner);
  assert.equal(
    (
      await restored.db
        .prepare('SELECT COUNT(*) AS n FROM pattern_contributions WHERE user_id=?')
        .get(owner)
    )?.n,
    1,
  );
  report.checks.push(
    'Old snapshot resurrects account, own spending, consent/contribution, ownership and family person reference inside quarantine',
  );
  await assert.rejects(createApp({ store: restored, production: true }), /quarantined/);
  assert.equal((await restored.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n, 0);
  assert.equal((await restored.db.prepare('SELECT COUNT(*) AS n FROM invites').get())?.n, 0);
  await restored.db.exec('DELETE FROM recovery_quarantine');
  await assert.rejects(createApp({ store: restored, production: true }), /quarantined/);
  report.checks.push(
    'Production startup rejects restored snapshot even if quarantine rows are removed; old sessions and invites are absent',
  );
  assert.deepEqual(await restored.db.prepare('PRAGMA foreign_key_check').all(), []);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
} finally {
  for (const store of opened) await store.close();
  key.fill(0);
  await rm(directory, { recursive: true, force: true });
  await mkdir('reports', { recursive: true });
  await writeFile(
    'reports/backup-deletion-quarantine-eval.json',
    JSON.stringify(report, null, 2) + '\n',
  );
}

console.log(report);
