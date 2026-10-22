import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  migrateDatabase,
  schemaVersion,
  DatabaseSchemaError,
  type Migration,
} from '../../db/migrate';
import { schemaMigrations } from '../../db/migrations';
import { Store } from '../../server/store';
import type { Database } from '../../db/database';
import { openSqliteDatabase } from '../../db/sqlite-database';

const tableNames = async (database: Database) =>
  (
    await database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
  ).map(row => String(row.name));

const baselineSql = schemaMigrations[0].sql;

it('creates the full baseline on an empty database and records its version', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations);
  expect(await schemaVersion(database)).toBe(schemaMigrations.length);
  expect(await tableNames(database)).toEqual([
    'ai_usage',
    'category_usage',
    'consent_events',
    'consents',
    'dashboards',
    'deletion_receipts',
    'device_erasure_keys',
    'group_categories',
    'groups',
    'invites',
    'members',
    'pattern_contributions',
    'privacy_log_outbox',
    'rules',
    'sessions',
    'transaction_aliases',
    'transactions',
    'users',
  ]);
});

it('adopts a ledger created before schema versioning without losing rows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-migrate-'));

  try {
    const path = join(directory, 'ledger.sqlite');
    const legacy = openSqliteDatabase(path);
    await legacy.exec(baselineSql);
    await legacy
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run('owner', 'owner@example.test', '기존 사용자', 'hash');
    expect(await schemaVersion(legacy)).toBe(0);
    await legacy.close();
    const store = await Store.openSqlite(path);

    try {
      expect(await schemaVersion(store.db)).toBe(schemaMigrations.length);
      expect((await store.db.prepare('SELECT name FROM users WHERE id=?').get('owner'))?.name).toBe(
        '기존 사용자',
      );
    } finally {
      await store.close();
    }

    const reopened = await Store.openSqlite(path);

    try {
      expect(await schemaVersion(reopened.db)).toBe(schemaMigrations.length);
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('adopts the feature tables a version-1 ledger created on first use, keeping their rows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-migrate-'));

  try {
    const path = join(directory, 'ledger.sqlite');
    const previous = openSqliteDatabase(path);
    await migrateDatabase(previous, schemaMigrations.slice(0, 1));
    await previous
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run('owner', 'owner@example.test', '기존 사용자', 'hash');
    await previous.exec(`CREATE TABLE deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
      CREATE TABLE category_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));`);
    await previous
      .prepare('INSERT INTO deletion_receipts VALUES(?,?)')
      .run('receipt-hash', 4102444800000);
    await previous
      .prepare('INSERT INTO device_erasure_keys VALUES(?,?)')
      .run('device-hash', 'owner');
    await previous.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run('owner', '2026-10-21', 3);
    await previous
      .prepare('INSERT INTO category_usage VALUES(?,?,?)')
      .run('owner', '2026-10-21', 5);
    expect(await schemaVersion(previous)).toBe(1);
    await previous.close();
    const store = await Store.openSqlite(path);

    try {
      expect(await schemaVersion(store.db)).toBe(schemaMigrations.length);
      expect(await store.db.prepare('SELECT token_hash FROM deletion_receipts').all()).toEqual([
        { token_hash: 'receipt-hash' },
      ]);
      expect(await store.db.prepare('SELECT user_id FROM device_erasure_keys').all()).toEqual([
        { user_id: 'owner' },
      ]);
      expect(await store.db.prepare('SELECT requests FROM ai_usage').all()).toEqual([
        { requests: 3 },
      ]);
      expect(await store.db.prepare('SELECT requests FROM category_usage').all()).toEqual([
        { requests: 5 },
      ]);
    } finally {
      await store.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('creates the feature tables on a version-1 ledger that never used them', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations.slice(0, 1));
  await database
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('owner', 'owner@example.test', '기존 사용자', 'hash');
  await migrateDatabase(database, schemaMigrations);
  expect(await tableNames(database)).toEqual(
    expect.arrayContaining([
      'ai_usage',
      'category_usage',
      'deletion_receipts',
      'device_erasure_keys',
    ]),
  );
  expect(await database.prepare('SELECT name FROM users').all()).toEqual([{ name: '기존 사용자' }]);
});

it('clears people who left before version 3 from the remaining members’ dashboards and transactions', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations.slice(0, 2));

  for (const id of ['stays', 'left', 'gone'])
    await database
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, id, 'hash');

  await database.prepare('INSERT INTO groups VALUES(?,?,?)').run('family', '가족', 'stays');
  await database.prepare('INSERT INTO members VALUES(?,?)').run('family', 'stays');

  const transaction = (id: string, ownerId: string, people: Record<string, string>) =>
    database
      .prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)')
      .run(
        id,
        'family',
        ownerId,
        id,
        null,
        1,
        JSON.stringify({ amount: 4500, ...people }),
        '2026-10-01T00:00:00.000Z',
      );

  await transaction('shared', 'stays', { payerId: 'left', consumerId: 'stays' });
  await transaction('own', 'left', { payerId: 'left', consumerId: 'gone' });
  await transaction('untouched', 'stays', { payerId: 'stays' });

  const widget = (query: Record<string, unknown>) => ({
    id: `widget-${JSON.stringify(query)}`,
    title: '이번 달',
    query: { period: 'all', category: null, merchant: null, ...query },
  });

  await database.prepare('INSERT INTO dashboards VALUES(?,?,?,?,?)').run(
    'stale',
    'stays',
    'family',
    4,
    JSON.stringify({
      title: '함께',
      widgets: [
        widget({ ownerId: 'left', payerId: 'gone' }),
        widget({ ownerId: 'stays', consumerId: 'left' }),
        widget({ ownerId: null }),
      ],
    }),
  );

  await database
    .prepare('INSERT INTO dashboards VALUES(?,?,?,?,?)')
    .run(
      'current',
      'stays',
      'family',
      2,
      JSON.stringify({ title: '나', widgets: [widget({ ownerId: 'stays', payerId: 'stays' })] }),
    );
  await migrateDatabase(database, schemaMigrations);

  const transactions = (
    await database.prepare('SELECT id,revision,payload FROM transactions ORDER BY id').all()
  ).map(row => ({ id: row.id, revision: row.revision, payload: JSON.parse(String(row.payload)) }));

  expect(transactions).toEqual([
    { id: 'own', revision: 2, payload: { amount: 4500, payerId: 'left', consumerId: null } },
    { id: 'shared', revision: 2, payload: { amount: 4500, payerId: null, consumerId: 'stays' } },
    { id: 'untouched', revision: 1, payload: { amount: 4500, payerId: 'stays' } },
  ]);

  const dashboards = (
    await database.prepare('SELECT id,revision,payload FROM dashboards ORDER BY id').all()
  ).map(row => ({
    id: row.id,
    revision: row.revision,
    queries: JSON.parse(String(row.payload)).widgets.map(
      (stored: { query: unknown }) => stored.query,
    ),
  }));

  expect(dashboards).toEqual([
    { id: 'current', revision: 2, queries: [widget({ ownerId: 'stays', payerId: 'stays' }).query] },
    {
      id: 'stale',
      revision: 5,
      queries: [
        widget({ ownerId: null, payerId: null }).query,
        widget({ ownerId: 'stays', consumerId: null }).query,
        widget({ ownerId: null }).query,
      ],
    },
  ]);
});

it('indexes the ledger list and per-user lookups on a version-3 ledger with rows', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations.slice(0, 3));
  await database
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('owner', 'owner@example.test', '기존 사용자', 'hash');
  await database.prepare('INSERT INTO groups VALUES(?,?,?)').run('family', '가족', 'owner');
  await database.prepare('INSERT INTO members VALUES(?,?)').run('family', 'owner');
  await database
    .prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)')
    .run(
      'spent',
      'family',
      'owner',
      'spent',
      null,
      1,
      '{"amount":4500}',
      '2026-10-01T00:00:00.000Z',
    );
  await migrateDatabase(database, schemaMigrations);

  const plan = async (sql: string, ...values: string[]) =>
    (await database.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values))
      .map(row => String(row.detail))
      .join('\n');

  const ledgerList = await plan(
    'SELECT * FROM transactions WHERE group_id=? ORDER BY created_at DESC',
    'family',
  );
  expect(ledgerList).toContain('USING INDEX transactions_by_group_created');
  expect(ledgerList).not.toContain('TEMP B-TREE');
  expect(await plan('SELECT group_id FROM members WHERE user_id=?', 'owner')).toContain(
    'members_by_user',
  );
  expect(await plan('SELECT token_hash FROM sessions WHERE user_id=?', 'owner')).toContain(
    'sessions_by_user',
  );
  expect(
    await plan('SELECT * FROM dashboards WHERE user_id=? AND group_id=?', 'owner', 'family'),
  ).toContain('dashboards_by_user_group');
  expect((await database.prepare('SELECT COUNT(*) AS n FROM transactions').get())?.n).toBe(1);
});

it('adds an empty privacy log outbox to a version-4 ledger with rows', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations.slice(0, 4));
  await database
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('owner', 'owner@example.test', '기존 사용자', 'hash');
  await migrateDatabase(database, schemaMigrations);
  expect((await database.prepare('SELECT COUNT(*) AS n FROM privacy_log_outbox').get())?.n).toBe(0);
  expect(await database.prepare('SELECT name FROM users').all()).toEqual([{ name: '기존 사용자' }]);
});

it('refuses a database written by a newer schema and leaves it untouched', async () => {
  const database = openSqliteDatabase(':memory:');
  await database.exec(`PRAGMA user_version=${schemaMigrations.length + 1}`);
  await expect(migrateDatabase(database, schemaMigrations)).rejects.toThrow(DatabaseSchemaError);
  expect(await tableNames(database)).toEqual([]);
  expect(await schemaVersion(database)).toBe(schemaMigrations.length + 1);
});

it('rolls back a failing migration and keeps the previous version', async () => {
  const database = openSqliteDatabase(':memory:');

  const migrations: Migration[] = [
    { version: 1, name: 'first', sql: 'CREATE TABLE kept(id INTEGER)' },
    {
      version: 2,
      name: 'broken',
      sql: 'CREATE TABLE partial(id INTEGER); INSERT INTO missing_table VALUES(1);',
    },
  ];

  await expect(migrateDatabase(database, migrations)).rejects.toThrow(
    /Migration 2 \(broken\) failed/,
  );
  expect(await schemaVersion(database)).toBe(1);
  expect(await tableNames(database)).toEqual(['kept']);
  migrations[1] = { version: 2, name: 'fixed', sql: 'CREATE TABLE partial(id INTEGER)' };
  await migrateDatabase(database, migrations);
  expect(await schemaVersion(database)).toBe(2);
});

it('applies only migrations newer than the recorded version', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, [
    { version: 1, name: 'first', sql: 'CREATE TABLE once(id INTEGER)' },
  ]);

  await migrateDatabase(database, [
    { version: 1, name: 'first', sql: 'CREATE TABLE once(id INTEGER)' },
    { version: 2, name: 'second', sql: 'CREATE TABLE later(id INTEGER)' },
  ]);

  expect(await tableNames(database)).toEqual(['later', 'once']);
  expect(await schemaVersion(database)).toBe(2);
});

it('rejects migration lists with gaps or out-of-order versions', async () => {
  const database = openSqliteDatabase(':memory:');
  await expect(
    migrateDatabase(database, [{ version: 2, name: 'gap', sql: 'SELECT 1' }]),
  ).rejects.toThrow(/without gaps/);
  expect(await schemaVersion(database)).toBe(0);
});
