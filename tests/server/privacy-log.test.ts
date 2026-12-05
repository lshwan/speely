import { it, expect, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Store } from '../../server/store';
import { createApp } from '../../server/app';
import { deleteAccount } from '../../server/account/account-deletion';
import { deliverPrivacyLog, startPrivacyLogDelivery } from '../../server/backup/privacy-log';
import { readPrivacyLog } from '../../server/backup/privacy-log-files';
import { backupRetentionMs } from '../../server/backup/backup-retention';
import { capturedLog } from './captured-log';
import { openTestStore } from './test-store';
import { addLedger, createInvite, joinLedger } from '../../server/groups/service';
import { setPatternConsent } from '../../server/account/service';

type Fixture = {
  directory: string;
  store: Store;
  addUser: () => Promise<string>;
  outboxSize: () => Promise<number>;
};

async function withFixture(run: (fixture: Fixture) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'speely-privacy-log-'));
  const store = await openTestStore();

  const addUser = async () => {
    const id = randomUUID();
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '합성 사용자', 'unused');
    return id;
  };

  const outboxSize = async () =>
    Number((await store.db.prepare('SELECT COUNT(*) AS n FROM privacy_log_outbox').get())?.n);

  try {
    await run({ directory, store, addUser, outboxSize });
  } finally {
    vi.useRealTimers();
    await store.close();
    await rm(directory, { recursive: true, force: true });
  }
}

it('logs an account deletion with only ids, the time and the successors actually chosen', async () => {
  await withFixture(async ({ directory, store, addUser, outboxSize }) => {
    const owner = await addUser(),
      successor = await addUser();

    const shared = (await addLedger(store, owner, '공유')).id;
    await joinLedger(store, successor, (await createInvite(store, owner, shared)).token);
    await deleteAccount(store, owner, { [shared]: successor, [randomUUID()]: successor });

    const log = join(directory, 'log');
    await deliverPrivacyLog(store.db, log);
    const [entry] = await readPrivacyLog(log);
    expect(entry).toEqual({
      type: 'accountDeletion',
      id: expect.any(String),
      userId: owner,
      at: expect.any(String),
      successors: { [shared]: successor },
    });

    const [file] = await readdir(log);
    expect(await readFile(join(log, file), 'utf8')).not.toContain('@example.test');
    expect(await outboxSize()).toBe(0);
  });
});

it('logs a consent withdrawal only when consent was on', async () => {
  await withFixture(async ({ directory, store, addUser }) => {
    const user = await addUser();
    await setPatternConsent(store, user, false);
    await setPatternConsent(store, user, true);
    const withdrawn = await setPatternConsent(store, user, false);
    await setPatternConsent(store, user, false);

    await deliverPrivacyLog(store.db, directory);
    expect(await readPrivacyLog(directory)).toEqual([
      { type: 'consentWithdrawal', id: expect.any(String), userId: user, at: withdrawn.updatedAt },
    ]);
  });
});

it('keeps an entry queued until it is stored, and stores a redelivered entry once', async () => {
  await withFixture(async ({ directory, store, addUser, outboxSize }) => {
    const user = await addUser();
    await setPatternConsent(store, user, true);
    await setPatternConsent(store, user, false);

    const blocked = join(directory, 'not-a-directory');
    await writeFile(blocked, '');
    await expect(deliverPrivacyLog(store.db, blocked)).rejects.toThrow();
    expect(await outboxSize()).toBe(1);

    const [queued] = await store.db.prepare('SELECT id,entry FROM privacy_log_outbox').all();
    const log = join(directory, 'log');
    await deliverPrivacyLog(store.db, log);
    await store.db
      .prepare('INSERT INTO privacy_log_outbox VALUES(?,?)')
      .run(String(queued.id), String(queued.entry));
    await deliverPrivacyLog(store.db, log);
    expect(await readdir(log)).toHaveLength(1);
    expect(await outboxSize()).toBe(0);
  });
});

it('drops entries once every backup older than them has expired', async () => {
  await withFixture(async ({ directory, store, addUser }) => {
    const user = await addUser();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 9, 1));
    await setPatternConsent(store, user, true);
    await setPatternConsent(store, user, false);
    await deliverPrivacyLog(store.db, directory);

    vi.setSystemTime(Date.UTC(2026, 9, 1) + backupRetentionMs - 1);
    await deliverPrivacyLog(store.db, directory);
    expect(await readdir(directory)).toHaveLength(1);

    vi.setSystemTime(Date.UTC(2026, 9, 1) + backupRetentionMs);
    await deliverPrivacyLog(store.db, directory);
    expect(await readdir(directory)).toEqual([]);
  });
});

it('writes the log entry before the consent and deletion routes answer', async () => {
  await withFixture(async ({ directory }) => {
    const onFailure = vi.fn();
    const server = await createApp({
      store: await openTestStore(),
      privacyLog: { directory, onFailure },
    });

    try {
      const origin = 'http://127.0.0.1:5173',
        password = 'test-password-123!';

      const registered = await server.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin },
        payload: {
          name: '합성 사용자',
          email: `${randomBytes(8).toString('hex')}@example.test`,
          password,
        },
      });
      const headers = {
        origin,
        cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
        'x-csrf-token': registered.json().csrf,
      };
      const userId = registered.json().user.id;

      for (const enabled of [true, false])
        expect(
          (
            await server.app.inject({
              method: 'PUT',
              url: '/api/consent',
              headers,
              payload: { enabled, version: 'patterns-v1' },
            })
          ).statusCode,
        ).toBe(200);

      expect((await readPrivacyLog(directory)).map(entry => entry.type)).toEqual([
        'consentWithdrawal',
      ]);

      const deleted = await server.app.inject({
        method: 'POST',
        url: '/api/account/delete',
        headers,
        payload: { currentPassword: password, confirmation: '계정과 데이터 삭제' },
      });
      expect(deleted.statusCode).toBe(200);
      expect(
        (await readPrivacyLog(directory))
          .filter(entry => entry.type === 'accountDeletion')
          .map(entry => entry.userId),
      ).toEqual([userId]);
      expect(onFailure).not.toHaveBeenCalled();
    } finally {
      await server.app.close();
      await server.store.close();
    }
  });
});

it('refuses to start the app when the privacy log cannot be written', async () => {
  await withFixture(async ({ directory }) => {
    const blocked = join(directory, 'not-a-directory');
    await writeFile(blocked, '');
    await expect(
      createApp({
        store: await openTestStore(),
        privacyLog: { directory: blocked, onFailure: vi.fn() },
      }),
    ).rejects.toThrow();
  });
});

it('reports a later delivery failure and keeps the entry queued', async () => {
  await withFixture(async ({ directory, store, addUser, outboxSize }) => {
    const log = join(directory, 'log');
    const onFailure = vi.fn();
    const { logger, lines } = capturedLog();
    const delivery = await startPrivacyLogDelivery(store.db, log, { onFailure, logger });

    try {
      const user = await addUser();
      await setPatternConsent(store, user, true);
      await setPatternConsent(store, user, false);
      await rm(log, { recursive: true });
      await writeFile(log, '');
      await delivery.deliver();
      expect(onFailure).toHaveBeenCalledOnce();
      expect(await outboxSize()).toBe(1);
      const failure = lines.find(line => line.event === 'privacy_log.delivery_failed');
      expect(failure).toMatchObject({ severity: 'WARNING', code: expect.any(String) });
      expect(Object.keys(failure ?? {}).sort()).toEqual(
        ['code', 'event', 'message', 'runtime', 'severity', 'time'].sort(),
      );
    } finally {
      delivery.stop();
    }
  });
});

it('publishes each queued entry once when deliveries overlap', async () => {
  await withFixture(async ({ directory, store, addUser, outboxSize }) => {
    const onFailure = vi.fn();
    const delivery = await startPrivacyLogDelivery(store.db, directory, { onFailure });

    try {
      const user = await addUser();
      await setPatternConsent(store, user, true);
      await setPatternConsent(store, user, false);
      await Promise.all([delivery.deliver(), delivery.deliver(), delivery.deliver()]);
      expect(await readPrivacyLog(directory)).toHaveLength(1);
      expect(await readdir(directory)).toHaveLength(1);
      expect(await outboxSize()).toBe(0);
      expect(onFailure).not.toHaveBeenCalled();
    } finally {
      delivery.stop();
    }
  });
});
