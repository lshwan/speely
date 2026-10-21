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

function storeWithUsers(...userIds: string[]) {
  const store = new Store();

  for (const userId of userIds)
    store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(userId, `${userId}@example.test`, userId, 'hash');

  return store;
}

it('issues a session stored only by token hash and finds it while active', () => {
  const store = storeWithUsers('owner');

  try {
    const before = Date.now();
    const session = issueSession(store.db, 'owner');
    const row = store.db.prepare('SELECT token_hash,csrf,expires FROM sessions').get();
    expect(row?.token_hash).toBe(hash(session.token));
    expect(row?.token_hash).not.toBe(session.token);
    expect(Number(row?.expires)).toBeGreaterThanOrEqual(before + sessionLifetimeMs);
    expect(findActiveSession(store.db, sessionTokenHash(session.token))).toEqual({
      userId: 'owner',
      csrf: session.csrf,
      issuedAtMs: Number(row?.expires) - sessionLifetimeMs,
    });
  } finally {
    store.close();
  }
});

it('treats expired sessions as absent and purges them on the next issue', () => {
  const store = storeWithUsers('owner');

  try {
    store.db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      .run('expired-hash', 'owner', 'csrf', Date.now() - 1);
    expect(findActiveSession(store.db, 'expired-hash')).toBeUndefined();
    issueSession(store.db, 'owner');
    expect(
      store.db.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get('expired-hash'),
    ).toBeUndefined();
  } finally {
    store.close();
  }
});

it('checks the live session against its owner and, when given, its CSRF token', () => {
  const store = storeWithUsers('owner', 'peer');

  try {
    const session = issueSession(store.db, 'owner');
    const tokenHash = sessionTokenHash(session.token);
    expect(hasLiveSession(store.db, { tokenHash, userId: 'owner' })).toBe(true);
    expect(hasLiveSession(store.db, { tokenHash, userId: 'owner', csrf: session.csrf })).toBe(true);
    expect(hasLiveSession(store.db, { tokenHash, userId: 'peer' })).toBe(false);
    expect(hasLiveSession(store.db, { tokenHash, userId: 'owner', csrf: 'stale-csrf' })).toBe(
      false,
    );
    expect(hasLiveSession(store.db, { tokenHash: 'unknown', userId: 'owner' })).toBe(false);
  } finally {
    store.close();
  }
});

it('revokes one session or every session of one user only', () => {
  const store = storeWithUsers('owner', 'peer');

  try {
    const first = issueSession(store.db, 'owner'),
      second = issueSession(store.db, 'owner'),
      peer = issueSession(store.db, 'peer');

    revokeSession(store.db, sessionTokenHash(first.token));
    expect(findActiveSession(store.db, sessionTokenHash(first.token))).toBeUndefined();
    expect(findActiveSession(store.db, sessionTokenHash(second.token))).toBeDefined();
    revokeUserSessions(store.db, 'owner');
    expect(findActiveSession(store.db, sessionTokenHash(second.token))).toBeUndefined();
    expect(findActiveSession(store.db, sessionTokenHash(peer.token))?.userId).toBe('peer');
  } finally {
    store.close();
  }
});
