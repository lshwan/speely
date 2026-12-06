import type { Migration } from './migrate';

// Postgres columns are BIGINT where SQLite says INTEGER: both hold 64-bit integers.

export const schemaMigrations: readonly Migration[] = [
  {
    version: 1,
    name: 'baseline ledger schema',
    // IF NOT EXISTS adopts databases created before schema versioning existed.
    sql: {
      sqlite: `
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id));
      CREATE TABLE IF NOT EXISTS members(group_id TEXT REFERENCES groups(id),user_id TEXT REFERENCES users(id),PRIMARY KEY(group_id,user_id));
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(token_hash TEXT PRIMARY KEY,group_id TEXT REFERENCES groups(id),created_by TEXT REFERENCES users(id),expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS transactions(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),owner_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL,source_key TEXT,revision INTEGER NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(owner_id,client_id));
      CREATE UNIQUE INDEX IF NOT EXISTS source_dedup ON transactions(owner_id,group_id,source_key) WHERE source_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS transaction_aliases(owner_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL,group_id TEXT NOT NULL REFERENCES groups(id),source_key TEXT,transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL,PRIMARY KEY(owner_id,client_id));
      CREATE UNIQUE INDEX IF NOT EXISTS alias_source_dedup ON transaction_aliases(owner_id,group_id,source_key) WHERE source_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),owner_id TEXT NOT NULL REFERENCES users(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS group_categories(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),name TEXT NOT NULL,name_key TEXT NOT NULL,base_category TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL,UNIQUE(group_id,name_key));
      CREATE TABLE IF NOT EXISTS dashboards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),group_id TEXT NOT NULL REFERENCES groups(id),revision INTEGER NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS consents(user_id TEXT PRIMARY KEY REFERENCES users(id),enabled INTEGER NOT NULL,version TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS consent_events(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),enabled INTEGER NOT NULL,version TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pattern_contributions(transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),bucket TEXT NOT NULL);
    `,
      postgres: `
      CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL);
      CREATE TABLE groups(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id));
      CREATE TABLE members(group_id TEXT REFERENCES groups(id),user_id TEXT REFERENCES users(id),PRIMARY KEY(group_id,user_id));
      CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),csrf TEXT NOT NULL,expires BIGINT NOT NULL);
      CREATE TABLE invites(token_hash TEXT PRIMARY KEY,group_id TEXT REFERENCES groups(id),created_by TEXT REFERENCES users(id),expires BIGINT NOT NULL,used BIGINT NOT NULL DEFAULT 0);
      CREATE TABLE transactions(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),owner_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL,source_key TEXT,revision BIGINT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(owner_id,client_id));
      CREATE UNIQUE INDEX source_dedup ON transactions(owner_id,group_id,source_key) WHERE source_key IS NOT NULL;
      CREATE TABLE transaction_aliases(owner_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL,group_id TEXT NOT NULL REFERENCES groups(id),source_key TEXT,transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL,PRIMARY KEY(owner_id,client_id));
      CREATE UNIQUE INDEX alias_source_dedup ON transaction_aliases(owner_id,group_id,source_key) WHERE source_key IS NOT NULL;
      CREATE TABLE rules(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),owner_id TEXT NOT NULL REFERENCES users(id),payload TEXT NOT NULL);
      CREATE TABLE group_categories(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),name TEXT NOT NULL,name_key TEXT NOT NULL,base_category TEXT NOT NULL,archived BIGINT NOT NULL DEFAULT 0,revision BIGINT NOT NULL,UNIQUE(group_id,name_key));
      CREATE TABLE dashboards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),group_id TEXT NOT NULL REFERENCES groups(id),revision BIGINT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE consents(user_id TEXT PRIMARY KEY REFERENCES users(id),enabled BIGINT NOT NULL,version TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE consent_events(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),enabled BIGINT NOT NULL,version TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE pattern_contributions(transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),bucket TEXT NOT NULL);
    `,
    },
  },
  {
    version: 2,
    name: 'adopt always-present feature tables',
    // IF NOT EXISTS adopts the tables earlier builds created on first use.
    sql: {
      sqlite: `
      CREATE TABLE IF NOT EXISTS deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
      CREATE TABLE IF NOT EXISTS category_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
    `,
      postgres: `
      CREATE TABLE deletion_receipts(token_hash TEXT PRIMARY KEY,expires BIGINT NOT NULL);
      CREATE TABLE device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE ai_usage(user_id TEXT NOT NULL,day TEXT NOT NULL,requests BIGINT NOT NULL,PRIMARY KEY(user_id,day));
      CREATE TABLE category_usage(user_id TEXT NOT NULL,day TEXT NOT NULL,requests BIGINT NOT NULL,PRIMARY KEY(user_id,day));
    `,
    },
  },
  {
    version: 3,
    name: 'clear people who left a group from the remaining records',
    // A Postgres ledger starts empty at the latest version; its rows arrive already migrated.
    sql: {
      sqlite: `
      UPDATE transactions SET payload=json_replace(payload,
        '$.payerId',CASE WHEN json_extract(payload,'$.payerId')<>owner_id AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=transactions.group_id AND m.user_id=json_extract(payload,'$.payerId')) THEN NULL ELSE json_extract(payload,'$.payerId') END,
        '$.consumerId',CASE WHEN json_extract(payload,'$.consumerId')<>owner_id AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=transactions.group_id AND m.user_id=json_extract(payload,'$.consumerId')) THEN NULL ELSE json_extract(payload,'$.consumerId') END),
        revision=revision+1
      WHERE (json_extract(payload,'$.payerId')<>owner_id AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=transactions.group_id AND m.user_id=json_extract(payload,'$.payerId')))
        OR (json_extract(payload,'$.consumerId')<>owner_id AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=transactions.group_id AND m.user_id=json_extract(payload,'$.consumerId')));

      CREATE TEMP TABLE departed_filters AS
        SELECT d.id AS dashboard_id,w.key AS widget_index,person.path AS field
        FROM dashboards d,json_each(d.payload,'$.widgets') w,
          (SELECT '$.query.ownerId' AS path UNION ALL SELECT '$.query.payerId' UNION ALL SELECT '$.query.consumerId') person
        WHERE json_extract(w.value,person.path) IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=d.group_id AND m.user_id=json_extract(w.value,person.path));

      UPDATE dashboards SET payload=json_set(payload,'$.widgets',(
          SELECT json_group_array(json(json_replace(w.value,
            '$.query.ownerId',CASE WHEN EXISTS(SELECT 1 FROM departed_filters f WHERE f.dashboard_id=dashboards.id AND f.widget_index=w.key AND f.field='$.query.ownerId') THEN NULL ELSE json_extract(w.value,'$.query.ownerId') END,
            '$.query.payerId',CASE WHEN EXISTS(SELECT 1 FROM departed_filters f WHERE f.dashboard_id=dashboards.id AND f.widget_index=w.key AND f.field='$.query.payerId') THEN NULL ELSE json_extract(w.value,'$.query.payerId') END,
            '$.query.consumerId',CASE WHEN EXISTS(SELECT 1 FROM departed_filters f WHERE f.dashboard_id=dashboards.id AND f.widget_index=w.key AND f.field='$.query.consumerId') THEN NULL ELSE json_extract(w.value,'$.query.consumerId') END)) ORDER BY w.key)
          FROM json_each(dashboards.payload,'$.widgets') w)),
        revision=revision+1
      WHERE id IN (SELECT dashboard_id FROM departed_filters);

      DROP TABLE departed_filters;
    `,
      postgres: `
      SELECT 1;
    `,
    },
  },
  {
    version: 4,
    name: 'index lookups by group, member and owner',
    sql: {
      sqlite: `
      CREATE INDEX IF NOT EXISTS transactions_by_group_created ON transactions(group_id,created_at);
      CREATE INDEX IF NOT EXISTS members_by_user ON members(user_id);
      CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS dashboards_by_user_group ON dashboards(user_id,group_id);
    `,
      postgres: `
      CREATE INDEX transactions_by_group_created ON transactions(group_id,created_at);
      CREATE INDEX members_by_user ON members(user_id);
      CREATE INDEX sessions_by_user ON sessions(user_id);
      CREATE INDEX dashboards_by_user_group ON dashboards(user_id,group_id);
    `,
    },
  },
  {
    version: 5,
    name: 'privacy log outbox',
    // Ids and times only; rows leave once the entry is stored outside the ledger file.
    sql: {
      sqlite: `
      CREATE TABLE IF NOT EXISTS privacy_log_outbox(id TEXT PRIMARY KEY,entry TEXT NOT NULL);
    `,
      postgres: `
      CREATE TABLE privacy_log_outbox(id TEXT PRIMARY KEY,entry TEXT NOT NULL);
    `,
    },
  },
  {
    version: 6,
    name: 'drop the unused design usage table',
    sql: {
      sqlite: `
      DROP TABLE IF EXISTS ai_usage;
    `,
      postgres: `
      DROP TABLE IF EXISTS ai_usage;
    `,
    },
  },
  {
    version: 7,
    name: 'invite ids and cancellation',
    // The id lets a creator list and cancel an invite whose code the server cannot read back.
    sql: {
      sqlite: `
      ALTER TABLE invites ADD COLUMN id TEXT;
      ALTER TABLE invites ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
      UPDATE invites SET id=lower(hex(randomblob(16))) WHERE id IS NULL;
      CREATE UNIQUE INDEX invite_ids ON invites(id);
    `,
      postgres: `
      ALTER TABLE invites ADD COLUMN id TEXT;
      ALTER TABLE invites ADD COLUMN cancelled BIGINT NOT NULL DEFAULT 0;
      UPDATE invites SET id=md5(token_hash || random()::text) WHERE id IS NULL;
      CREATE UNIQUE INDEX invite_ids ON invites(id);
    `,
    },
  },
  {
    version: 8,
    name: 'transaction hiding',
    // Only the recorder sees a hidden row; the server drops it from every other member's reads.
    sql: {
      sqlite: `
      ALTER TABLE transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
    `,
      postgres: `
      ALTER TABLE transactions ADD COLUMN hidden BIGINT NOT NULL DEFAULT 0;
    `,
    },
  },
];
