import type { Migration } from './migrate';

export const schemaMigrations: readonly Migration[] = [
  {
    version: 1,
    name: 'baseline ledger schema',
    // IF NOT EXISTS adopts databases created before schema versioning existed.
    sql: `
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
  },
  {
    version: 2,
    name: 'adopt always-present feature tables',
    // IF NOT EXISTS adopts the tables earlier builds created on first use.
    sql: `
      CREATE TABLE IF NOT EXISTS deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
      CREATE TABLE IF NOT EXISTS category_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
    `,
  },
];
