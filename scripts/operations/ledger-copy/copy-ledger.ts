import type { Database, SqlRow, SqlValue } from '../../../db/database';
import { migrateDatabase, schemaVersion } from '../../../db/migrate';
import { schemaMigrations } from '../../../db/migrations';
import {
  LedgerCopyError,
  ledgerTableNames,
  nulTextRows,
  quoted,
  type NulText,
  referencedTableNames,
  tableColumnNames,
} from './ledger-catalog';
import { lazyLedgerTables } from './lazy-tables';
import { digestTable, type TableDigest } from './table-digest';

export type LedgerCopyResult = {
  schemaVersion: number;
  quarantined: boolean;
  tables: TableDigest[];
};

type SourceTable = { name: string; columns: string[]; rows: SqlRow[]; nulText: NulText[] };

/** Bound parameters per INSERT, under SQLite's and Postgres's limits alike. */
const parametersPerStatement = 900;

/**
 * Copies every row of a ledger into an empty one, in one target transaction. The source is read
 * from one snapshot; the target's rows are counted and hashed before it commits, and any
 * difference rolls the whole copy back.
 */
export async function copyLedger(source: Database, target: Database): Promise<LedgerCopyResult> {
  const latestVersion = schemaMigrations.at(-1)?.version ?? 0;
  const { version, tables } = await source.snapshot(async () => ({
    version: await schemaVersion(source),
    tables: await readTables(source),
  }));

  if (version !== latestVersion)
    throw new LedgerCopyError(
      `The source ledger is at schema version ${version}; this build copies version ${latestVersion}. Open it once with this build's server first.`,
    );
  const nulText = tables.flatMap(table => table.nulText);
  if (nulText.length) throw new LedgerCopyError(describeNulText(nulText));

  await prepareTarget(target, tables);
  const order = await insertionOrder(
    target,
    tables.map(table => table.name),
  );
  const sourceDigests = new Map(
    tables.map(table => [table.name, digestTable(table.name, table.columns, table.rows)]),
  );

  const digests = await target.atomic(async () => {
    for (const name of order) await insertTableRows(target, requireTable(tables, name));

    const copied: TableDigest[] = [];
    for (const table of tables) {
      const columns = await tableColumnNames(target, table.name);
      const digest = digestTable(table.name, columns, await allRows(target, table.name));
      const expected = sourceDigests.get(table.name);
      if (digest.rows !== expected?.rows || digest.sha256 !== expected.sha256)
        throw new LedgerCopyError(
          `${table.name} differs after the copy (${expected?.rows ?? 0} rows read, ${digest.rows} written); nothing was kept.`,
        );
      copied.push(digest);
    }
    return copied;
  });

  return {
    schemaVersion: version,
    quarantined: tables.some(table => table.name === 'recovery_quarantine'),
    tables: digests,
  };
}

async function readTables(database: Database): Promise<SourceTable[]> {
  const tables: SourceTable[] = [];
  for (const name of await ledgerTableNames(database)) {
    const columns = await tableColumnNames(database, name);
    tables.push({
      name,
      columns,
      rows: await allRows(database, name),
      nulText: await nulTextRows(database, name, columns),
    });
  }
  return tables;
}

async function allRows(database: Database, table: string): Promise<SqlRow[]> {
  return database.prepare(`SELECT * FROM ${quoted(table)}`).all();
}

/** The target must hold no rows; it is migrated and given the source's lazily created tables. */
async function prepareTarget(target: Database, tables: readonly SourceTable[]): Promise<void> {
  for (const name of await ledgerTableNames(target))
    if ((await allRows(target, name)).length)
      throw new LedgerCopyError(
        `The target ledger already holds rows in ${name}; copy only into an empty schema.`,
      );

  await migrateDatabase(target, schemaMigrations);
  const sourceNames = new Set(tables.map(table => table.name));
  for (const lazy of lazyLedgerTables)
    if (lazy.tables.some(name => sourceNames.has(name))) await lazy.create(target);

  const targetNames = new Set(await ledgerTableNames(target));
  for (const table of tables) {
    if (!targetNames.has(table.name))
      throw new LedgerCopyError(
        `The source has a table this build does not know (${table.name}); its rows would be lost.`,
      );
    const targetColumns = await tableColumnNames(target, table.name);
    if ([...targetColumns].sort().join() !== [...table.columns].sort().join())
      throw new LedgerCopyError(`${table.name} has different columns in the source and target.`);
  }
}

/** Parents before children, following the target's foreign keys among the copied tables. */
async function insertionOrder(target: Database, names: readonly string[]): Promise<string[]> {
  const copied = new Set(names);
  const parents = new Map<string, string[]>();
  for (const name of names)
    parents.set(
      name,
      (await referencedTableNames(target, name)).filter(
        parent => parent !== name && copied.has(parent),
      ),
    );

  const ordered: string[] = [];
  const placed = new Set<string>();
  while (ordered.length < names.length) {
    const ready = names.filter(
      name => !placed.has(name) && (parents.get(name) ?? []).every(parent => placed.has(parent)),
    );
    if (!ready.length)
      throw new LedgerCopyError('The ledger tables reference each other in a cycle.');
    for (const name of ready) {
      ordered.push(name);
      placed.add(name);
    }
  }
  return ordered;
}

/** A driver's message can quote the offending value, so the refusal keeps only its class and SQLSTATE. */
async function insertTableRows(target: Database, table: SourceTable): Promise<void> {
  try {
    await insertRows(target, table);
  } catch (error) {
    throw new LedgerCopyError(
      `Writing ${table.name} failed (${describeDriverError(error)}); nothing was kept.`,
    );
  }
}

async function insertRows(target: Database, table: SourceTable): Promise<void> {
  const rowsPerStatement = Math.max(1, Math.floor(parametersPerStatement / table.columns.length));
  const columnList = table.columns.map(quoted).join(',');
  const rowPlaceholders = `(${table.columns.map(() => '?').join(',')})`;

  for (let start = 0; start < table.rows.length; start += rowsPerStatement) {
    const batch = table.rows.slice(start, start + rowsPerStatement);
    const values: SqlValue[] = batch.flatMap(row => table.columns.map(column => row[column]));
    await target
      .prepare(
        `INSERT INTO ${quoted(table.name)}(${columnList}) VALUES ${batch.map(() => rowPlaceholders).join(',')}`,
      )
      .run(...values);
  }
}

function requireTable(tables: readonly SourceTable[], name: string): SourceTable {
  const table = tables.find(candidate => candidate.name === name);
  if (!table) throw new LedgerCopyError(`${name} was not read from the source.`);
  return table;
}

function describeNulText(found: readonly NulText[]): string {
  const lines = found.map(entry => `${entry.table}.${entry.column}: ${entry.rows} row(s)`);
  return `Text holding a NUL character, which Postgres cannot store; fix these rows before copying:\n${lines.join('\n')}`;
}

export function describeDriverError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return code ? `${error.name} ${code}` : error.name;
}
