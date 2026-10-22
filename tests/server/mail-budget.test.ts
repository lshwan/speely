import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store';
import { budgetedMail, mailDailyLimit } from '../../server/mail/mail-budget';
import { openTestStore } from './test-store';

const message = { to: 'budget@example.test', token: 'a'.repeat(64), expiresAt: Date.now() + 60000 },
  options = { signal: new AbortController().signal };

it('validates configured limits', () => {
  expect(mailDailyLimit(undefined)).toBe(100);
  expect(mailDailyLimit('1')).toBe(1);
  for (const v of ['0', '1001', '1.5', '-1', 'NaN', '']) expect(() => mailDailyLimit(v)).toThrow();
});

it('shares a persistent budget across verification, recovery, connections and delivery failures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'speely-mail-budget-')),
    path = join(dir, 'db.sqlite');

  let a: Store | undefined;
  let b: Store | undefined;

  try {
    a = await Store.openSqlite(path);
    b = await Store.openSqlite(path);
    let calls = 0;

    const delivery = {
      sendVerification: async () => {
        calls++;
        throw Error('provider failed');
      },
      sendPasswordReset: async () => {
        calls++;
      },
    };

    await expect(
      (await budgetedMail(a, delivery, 2)).sendVerification(message, options),
    ).rejects.toThrow();
    await (await budgetedMail(b, delivery, 2)).sendPasswordReset(message, options);

    await a.close();
    a = await Store.openSqlite(path);
    await expect(
      (await budgetedMail(a, delivery, 2)).sendPasswordReset(message, options),
    ).rejects.toThrow('limit');
    expect(calls).toBe(2);
    expect((await a.db.prepare('SELECT attempts FROM mail_budget').get())?.attempts).toBe(2);
  } finally {
    await a?.close();
    await b?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('opens a new UTC day but does not reset on clock rollback, cancellation or recovery quarantine', async () => {
  const store = await openTestStore();

  try {
    let day = 20000,
      calls = 0;

    const delivery = {
        sendVerification: async () => {
          calls++;
        },
        sendPasswordReset: async () => {
          calls++;
        },
      },
      mail = await budgetedMail(store, delivery, 1, () => day * 86400_000);

    await mail.sendVerification(message, options);
    day++;
    await mail.sendPasswordReset(message, options);
    day--;
    await expect(mail.sendVerification(message, options)).rejects.toThrow('backwards');

    day += 2;
    const controller = new AbortController();
    controller.abort();
    await expect(mail.sendVerification(message, { signal: controller.signal })).rejects.toThrow();

    await store.db.exec('CREATE TABLE recovery_quarantine(id INTEGER)');
    await expect(mail.sendPasswordReset(message, options)).rejects.toThrow('recovery');
    expect(calls).toBe(2);
  } finally {
    await store.close();
  }
});
