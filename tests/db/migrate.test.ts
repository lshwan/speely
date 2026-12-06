import { describe, it, expect, onTestFinished } from 'vitest';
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
import { openEmptyTestDatabase, testDialects } from './test-databases';
import { ledgerTransactions } from '../../server/ledger/transactions';
import { storedLedgerIdSchema } from '../../server/ids';

async function tableNames(database: Database): Promise<string[]> {
  const rows =
    database.dialect === 'sqlite'
      ? await database
          .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
          .all()
      : await database
          .prepare(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name<>'schema_version' ORDER BY table_name",
          )
          .all();
  return rows.map(row => String(row.name));
}

type ColumnShape = {
  table: string;
  column: string;
  position: number;
  notNull: number;
  key: number;
  storage: string;
};

const storageByDeclaredType: Readonly<Record<string, string>> = {
  INTEGER: 'integer',
  TEXT: 'text',
  int8: 'integer',
  text: 'text',
};

async function columnShapes(database: Database): Promise<ColumnShape[]> {
  const rows =
    database.dialect === 'sqlite'
      ? await database
          .prepare(
            'SELECT m.name AS table_name, c.name AS column_name, c.cid + 1 AS position, c."notnull" OR c.pk > 0 AS not_null, c.pk > 0 AS in_key, c.type AS declared_type FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type=\'table\' ORDER BY m.name, c.cid',
          )
          .all()
      : await database
          .prepare(
            "SELECT c.relname AS table_name, a.attname AS column_name, a.attnum AS position, a.attnotnull AS not_null, EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey)) AS in_key, t.typname AS declared_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid JOIN pg_type t ON t.oid=a.atttypid WHERE n.nspname=current_schema() AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped AND c.relname<>'schema_version' ORDER BY c.relname, a.attnum",
          )
          .all();
  return rows.map(row => ({
    table: String(row.table_name),
    column: String(row.column_name),
    position: Number(row.position),
    notNull: Number(row.not_null),
    key: Number(row.in_key),
    storage: storageByDeclaredType[String(row.declared_type)] ?? String(row.declared_type),
  }));
}

async function indexNames(database: Database): Promise<string[]> {
  const rows =
    database.dialect === 'sqlite'
      ? await database
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name",
          )
          .all()
      : await database
          .prepare(
            "SELECT indexname AS name FROM pg_indexes WHERE schemaname=current_schema() AND indexdef NOT LIKE '%_pkey %' AND indexname NOT LIKE '%_key' ORDER BY indexname",
          )
          .all();
  return rows.map(row => String(row.name));
}

async function recordNewerSchemaVersion(database: Database, version: number): Promise<void> {
  if (database.dialect === 'sqlite') await database.exec(`PRAGMA user_version=${version}`);
  else {
    await database.exec('CREATE TABLE schema_version(version INTEGER NOT NULL)');
    await database.prepare('INSERT INTO schema_version VALUES(?)').run(version);
  }
}

const inBothDialects = (sql: string) => ({ sqlite: sql, postgres: sql });

const baselineSql = schemaMigrations[0].sql.sqlite;

describe.each(testDialects)('%s schema runner', dialect => {
  it('creates the full baseline on an empty database and records its version', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await migrateDatabase(database, schemaMigrations);
    expect(await schemaVersion(database)).toBe(schemaMigrations.length);
    expect(await tableNames(database)).toEqual([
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

  it('refuses a database written by a newer schema and leaves it untouched', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await recordNewerSchemaVersion(database, schemaMigrations.length + 1);
    await expect(migrateDatabase(database, schemaMigrations)).rejects.toThrow(DatabaseSchemaError);
    expect(await tableNames(database)).toEqual([]);
    expect(await schemaVersion(database)).toBe(schemaMigrations.length + 1);
  });

  it.runIf(dialect === 'postgres')(
    'refuses a recorded schema version that is missing or not an integer',
    async () => {
      const database = await openEmptyTestDatabase(dialect);
      onTestFinished(() => database.close());
      await database.exec('CREATE TABLE schema_version(version INTEGER)');
      await expect(migrateDatabase(database, schemaMigrations)).rejects.toThrow(
        DatabaseSchemaError,
      );
      await database.exec('INSERT INTO schema_version VALUES(NULL)');
      await expect(migrateDatabase(database, schemaMigrations)).rejects.toThrow(
        DatabaseSchemaError,
      );
      expect(await tableNames(database)).toEqual([]);
    },
  );

  it('rolls back a failing migration and keeps the previous version', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());

    const migrations: Migration[] = [
      { version: 1, name: 'first', sql: inBothDialects('CREATE TABLE kept(id INTEGER)') },
      {
        version: 2,
        name: 'broken',
        sql: inBothDialects(
          'CREATE TABLE partial(id INTEGER); INSERT INTO missing_table VALUES(1);',
        ),
      },
    ];

    await expect(migrateDatabase(database, migrations)).rejects.toThrow(
      /Migration 2 \(broken\) failed/,
    );
    expect(await schemaVersion(database)).toBe(1);
    expect(await tableNames(database)).toEqual(['kept']);
    migrations[1] = {
      version: 2,
      name: 'fixed',
      sql: inBothDialects('CREATE TABLE partial(id INTEGER)'),
    };
    await migrateDatabase(database, migrations);
    expect(await schemaVersion(database)).toBe(2);
  });

  it('applies only migrations newer than the recorded version', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await migrateDatabase(database, [
      { version: 1, name: 'first', sql: inBothDialects('CREATE TABLE once(id INTEGER)') },
    ]);

    await migrateDatabase(database, [
      { version: 1, name: 'first', sql: inBothDialects('CREATE TABLE once(id INTEGER)') },
      { version: 2, name: 'second', sql: inBothDialects('CREATE TABLE later(id INTEGER)') },
    ]);

    expect(await tableNames(database)).toEqual(['later', 'once']);
    expect(await schemaVersion(database)).toBe(2);
  });

  it('drops the unused design usage table from a version-5 ledger, keeping every other row', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await migrateDatabase(database, schemaMigrations.slice(0, 5));
    await database
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run('owner', 'owner@example.test', '기존 사용자', 'hash');
    await database.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run('owner', '2026-10-21', 3);
    await database
      .prepare('INSERT INTO category_usage VALUES(?,?,?)')
      .run('deleted-accounts', '2026-10-21', 5);
    const tablesBefore = await tableNames(database);

    await migrateDatabase(database, schemaMigrations.slice(0, 6));

    expect(await schemaVersion(database)).toBe(6);
    expect(await tableNames(database)).toEqual(tablesBefore.filter(name => name !== 'ai_usage'));
    expect(await database.prepare('SELECT name FROM users').all()).toEqual([
      { name: '기존 사용자' },
    ]);
    expect(await database.prepare('SELECT user_id, requests FROM category_usage').all()).toEqual([
      { user_id: 'deleted-accounts', requests: 5 },
    ]);
  });

  it('gives every invite of a version-6 ledger a distinct id, still open and uncancelled', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await migrateDatabase(database, schemaMigrations.slice(0, 6));
    await database
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run('owner', 'owner@example.test', '기존 사용자', 'hash');
    await database.prepare('INSERT INTO groups VALUES(?,?,?)').run('ledger', '가계부', 'owner');
    for (const [tokenHash, used] of [
      ['open-hash', 0],
      ['used-hash', 1],
    ] as const)
      await database
        .prepare(
          'INSERT INTO invites(token_hash,group_id,created_by,expires,used) VALUES(?,?,?,?,?)',
        )
        .run(tokenHash, 'ledger', 'owner', 1_800_000_000_000, used);

    await migrateDatabase(database, schemaMigrations);

    const invites = await database
      .prepare('SELECT token_hash,id,used,cancelled FROM invites ORDER BY token_hash')
      .all();
    expect(
      invites.map(invite => [invite.token_hash, Number(invite.used), Number(invite.cancelled)]),
    ).toEqual([
      ['open-hash', 0, 0],
      ['used-hash', 1, 0],
    ]);
    expect(new Set(invites.map(invite => invite.id)).size).toBe(2);
    expect(invites.every(invite => typeof invite.id === 'string' && invite.id.length > 0)).toBe(
      true,
    );
  });

  it('rejects migration lists with gaps or out-of-order versions', async () => {
    const database = await openEmptyTestDatabase(dialect);
    onTestFinished(() => database.close());
    await expect(
      migrateDatabase(database, [{ version: 2, name: 'gap', sql: inBothDialects('SELECT 1') }]),
    ).rejects.toThrow(/without gaps/);
    expect(await schemaVersion(database)).toBe(0);
  });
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
    expect.arrayContaining(['category_usage', 'deletion_receipts', 'device_erasure_keys']),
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

it('keeps every row of a version-7 ledger visible to its members when hiding arrives', async () => {
  const database = openSqliteDatabase(':memory:');
  await migrateDatabase(database, schemaMigrations.slice(0, 7));
  await database
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('owner', 'owner@example.test', '기존 사용자', 'hash');
  await database.prepare('INSERT INTO groups VALUES(?,?,?)').run('family', '가족', 'owner');
  await database.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)').run(
    'spent',
    'family',
    'owner',
    '00000000-0000-4000-8000-000000000001',
    null,
    3,
    JSON.stringify({
      clientId: '00000000-0000-4000-8000-000000000001',
      merchant: '동네마트',
      issuer: '삼성',
      amount: 4500,
      currency: 'KRW',
      date: '2026-10-01',
      time: null,
      kind: 'purchase',
      installments: 1,
      category: '식비',
      classification: 'confirmed',
      source: 'manual',
      sourceKey: null,
      refundOf: null,
    }),
    '2026-10-01T00:00:00.000Z',
  );
  await migrateDatabase(database, schemaMigrations);

  expect(
    (await ledgerTransactions(database, storedLedgerIdSchema.parse('family'))).map(row => ({
      id: row.id,
      amount: row.amount,
      revision: row.revision,
      hidden: row.hidden,
    })),
  ).toEqual([{ id: 'spent', amount: 4500, revision: 3, hidden: false }]);
});

it.runIf(testDialects.includes('postgres'))(
  'builds the same tables, columns, column types, keys and indexes on Postgres as on SQLite',
  async () => {
    const sqlite = openSqliteDatabase(':memory:'),
      postgres = await openEmptyTestDatabase('postgres');

    try {
      await migrateDatabase(sqlite, schemaMigrations);
      await migrateDatabase(postgres, schemaMigrations);
      expect(await schemaVersion(postgres)).toBe(schemaMigrations.length);
      expect(await columnShapes(postgres)).toEqual(await columnShapes(sqlite));
      expect(await indexNames(postgres)).toEqual(await indexNames(sqlite));
    } finally {
      await sqlite.close();
      await postgres.close();
    }
  },
);
