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
  expect(tableNames(database)).toEqual(['consent_events','consents','dashboards','group_categories','groups','invites','members','pattern_contributions','rules','sessions','transaction_aliases','transactions','users']);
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
