import { it, expect } from 'vitest';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import {
  issueSession,
  findActiveSession,
  hasLiveSession,
  revokeSession,
  revokeUserSessions,
  sessionTokenHash,
  sessionLifetimeMs,
} from '../../server/auth/sessions';

async function storeWithUsers(...userIds: string[]) {
  const store = await Store.openSqlite();

  for (const userId of userIds)
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(userId, `${userId}@example.test`, userId, 'hash');

  return store;
}

it('issues a session stored only by token hash and finds it while active', async () => {
  const store = await storeWithUsers('owner');

  try {
    const before = Date.now();
    const session = await issueSession(store.db, 'owner');
    const row = await store.db.prepare('SELECT token_hash,csrf,expires FROM sessions').get();
    expect(row?.token_hash).toBe(hash(session.token));
    expect(row?.token_hash).not.toBe(session.token);
    expect(Number(row?.expires)).toBeGreaterThanOrEqual(before + sessionLifetimeMs);
    expect(await findActiveSession(store.db, sessionTokenHash(session.token))).toEqual({
      userId: 'owner',
      csrf: session.csrf,
      issuedAtMs: Number(row?.expires) - sessionLifetimeMs,
    });
  } finally {
    await store.close();
  }
});

it('treats expired sessions as absent and purges them on the next issue', async () => {
  const store = await storeWithUsers('owner');

  try {
    await store.db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      .run('expired-hash', 'owner', 'csrf', Date.now() - 1);
    expect(await findActiveSession(store.db, 'expired-hash')).toBeUndefined();
    await issueSession(store.db, 'owner');
    expect(
      await store.db.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get('expired-hash'),
    ).toBeUndefined();
  } finally {
    await store.close();
  }
});

it('checks the live session against its owner and, when given, its CSRF token', async () => {
  const store = await storeWithUsers('owner', 'peer');

  try {
    const session = await issueSession(store.db, 'owner');
    const tokenHash = sessionTokenHash(session.token);
    expect(await hasLiveSession(store.db, { tokenHash, userId: 'owner' })).toBe(true);
    expect(await hasLiveSession(store.db, { tokenHash, userId: 'owner', csrf: session.csrf })).toBe(
      true,
    );
    expect(await hasLiveSession(store.db, { tokenHash, userId: 'peer' })).toBe(false);
    expect(await hasLiveSession(store.db, { tokenHash, userId: 'owner', csrf: 'stale-csrf' })).toBe(
      false,
    );
    expect(await hasLiveSession(store.db, { tokenHash: 'unknown', userId: 'owner' })).toBe(false);
  } finally {
    await store.close();
  }
});

it('revokes one session or every session of one user only', async () => {
  const store = await storeWithUsers('owner', 'peer');

  try {
    const first = await issueSession(store.db, 'owner'),
      second = await issueSession(store.db, 'owner'),
      peer = await issueSession(store.db, 'peer');

    await revokeSession(store.db, sessionTokenHash(first.token));
    expect(await findActiveSession(store.db, sessionTokenHash(first.token))).toBeUndefined();
    expect(await findActiveSession(store.db, sessionTokenHash(second.token))).toBeDefined();
    await revokeUserSessions(store.db, 'owner');
    expect(await findActiveSession(store.db, sessionTokenHash(second.token))).toBeUndefined();
    expect((await findActiveSession(store.db, sessionTokenHash(peer.token)))?.userId).toBe('peer');
  } finally {
    await store.close();
  }
});
