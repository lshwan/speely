import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {migrateDatabase,schemaVersion,DatabaseSchemaError,type Migration} from '../../db/migrate';
import {schemaMigrations} from '../../db/migrations';
import {Store} from '../../server/store';

const tableNames=(database:DatabaseSync)=>database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row=>String(row.name));

const baselineSql=schemaMigrations[0].sql;

it('creates the full baseline on an empty database and records its version',()=>{
  const database=new DatabaseSync(':memory:');
  migrateDatabase(database,schemaMigrations);
  expect(schemaVersion(database)).toBe(schemaMigrations.length);
  expect(tableNames(database)).toEqual(['ai_usage','category_usage','consent_events','consents','dashboards','deletion_receipts','device_erasure_keys','group_categories','groups','invites','members','pattern_contributions','rules','sessions','transaction_aliases','transactions','users']);
});

it('adopts a ledger created before schema versioning without losing rows',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'speely-migrate-'));

  try{
    const path=join(directory,'ledger.sqlite');
    const legacy=new DatabaseSync(path);
    legacy.exec(baselineSql);
    legacy.prepare('INSERT INTO users VALUES(?,?,?,?)').run('owner','owner@example.test','기존 사용자','hash');
    expect(schemaVersion(legacy)).toBe(0);
    legacy.close();
    const store=new Store(path);

    try{
      expect(schemaVersion(store.db)).toBe(schemaMigrations.length);
      expect(store.db.prepare('SELECT name FROM users WHERE id=?').get('owner')?.name).toBe('기존 사용자');
    }finally{
      store.close();
    }

    const reopened=new Store(path);

    try{
      expect(schemaVersion(reopened.db)).toBe(schemaMigrations.length);
    }finally{
      reopened.close();
    }
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

it('adopts the feature tables a version-1 ledger created on first use, keeping their rows',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'speely-migrate-'));

  try{
    const path=join(directory,'ledger.sqlite');
    const previous=new DatabaseSync(path);
    migrateDatabase(previous,schemaMigrations.slice(0,1));
    previous.prepare('INSERT INTO users VALUES(?,?,?,?)').run('owner','owner@example.test','기존 사용자','hash');
    previous.exec(`CREATE TABLE deletion_receipts(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE device_erasure_keys(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));
      CREATE TABLE category_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(user_id,day));`);
    previous.prepare('INSERT INTO deletion_receipts VALUES(?,?)').run('receipt-hash',4102444800000);
    previous.prepare('INSERT INTO device_erasure_keys VALUES(?,?)').run('device-hash','owner');
    previous.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run('owner','2026-10-21',3);
    previous.prepare('INSERT INTO category_usage VALUES(?,?,?)').run('owner','2026-10-21',5);
    expect(schemaVersion(previous)).toBe(1);
    previous.close();
    const store=new Store(path);

    try{
      expect(schemaVersion(store.db)).toBe(schemaMigrations.length);
      expect(store.db.prepare('SELECT token_hash FROM deletion_receipts').all()).toEqual([{token_hash:'receipt-hash'}]);
      expect(store.db.prepare('SELECT user_id FROM device_erasure_keys').all()).toEqual([{user_id:'owner'}]);
      expect(store.db.prepare('SELECT requests FROM ai_usage').all()).toEqual([{requests:3}]);
      expect(store.db.prepare('SELECT requests FROM category_usage').all()).toEqual([{requests:5}]);
    }finally{
      store.close();
    }
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

it('creates the feature tables on a version-1 ledger that never used them',()=>{
  const database=new DatabaseSync(':memory:');
  migrateDatabase(database,schemaMigrations.slice(0,1));
  database.prepare('INSERT INTO users VALUES(?,?,?,?)').run('owner','owner@example.test','기존 사용자','hash');
  migrateDatabase(database,schemaMigrations);
  expect(tableNames(database)).toEqual(expect.arrayContaining(['ai_usage','category_usage','deletion_receipts','device_erasure_keys']));
  expect(database.prepare('SELECT name FROM users').all()).toEqual([{name:'기존 사용자'}]);
});

it('refuses a database written by a newer schema and leaves it untouched',()=>{
  const database=new DatabaseSync(':memory:');
  database.exec(`PRAGMA user_version=${schemaMigrations.length+1}`);
  expect(()=>migrateDatabase(database,schemaMigrations)).toThrow(DatabaseSchemaError);
  expect(tableNames(database)).toEqual([]);
  expect(schemaVersion(database)).toBe(schemaMigrations.length+1);
});

it('rolls back a failing migration and keeps the previous version',()=>{
  const database=new DatabaseSync(':memory:');

  const migrations:Migration[]=[
    {version:1,name:'first',sql:'CREATE TABLE kept(id INTEGER)'},
    {
      version:2,
      name:'broken',
      sql:'CREATE TABLE partial(id INTEGER); INSERT INTO missing_table VALUES(1);'
    },
  ];

  expect(()=>migrateDatabase(database,migrations)).toThrow(/Migration 2 \(broken\) failed/);
  expect(schemaVersion(database)).toBe(1);
  expect(tableNames(database)).toEqual(['kept']);
  migrations[1]={version:2,name:'fixed',sql:'CREATE TABLE partial(id INTEGER)'};
  migrateDatabase(database,migrations);
  expect(schemaVersion(database)).toBe(2);
});

it('applies only migrations newer than the recorded version',()=>{
  const database=new DatabaseSync(':memory:');
  migrateDatabase(database,[{version:1,name:'first',sql:'CREATE TABLE once(id INTEGER)'}]);

  migrateDatabase(database,[
    {version:1,name:'first',sql:'CREATE TABLE once(id INTEGER)'},
    {version:2,name:'second',sql:'CREATE TABLE later(id INTEGER)'}
  ]);

  expect(tableNames(database)).toEqual(['later','once']);
  expect(schemaVersion(database)).toBe(2);
});

it('rejects migration lists with gaps or out-of-order versions',()=>{
  const database=new DatabaseSync(':memory:');
  expect(()=>migrateDatabase(database,[{version:2,name:'gap',sql:'SELECT 1'}])).toThrow(/without gaps/);
  expect(schemaVersion(database)).toBe(0);
});
