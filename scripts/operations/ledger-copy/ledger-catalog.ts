import { unsupportedDialect, type Database } from '../../../db/database';

const identifierPattern = /^[a-z_][a-z0-9_]*$/;

export class LedgerCopyError extends Error {}

/** Table and column names reach SQL text only through here: plain lower-case names, quoted. */
export function quoted(identifier: string): string {
  if (!identifierPattern.test(identifier))
    throw new LedgerCopyError(`${JSON.stringify(identifier)} is not a plain table or column name.`);
  return `"${identifier}"`;
}

/** The ledger's tables, without the migration runner's own bookkeeping. */
export async function ledgerTableNames(database: Database): Promise<string[]> {
  const rows = await {
    sqlite: database.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
    ),
    postgres: database.prepare(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND table_name<>'schema_version' ORDER BY table_name",
    ),
  }[database.dialect].all();
  return rows.map(row => String(row.name));
}

export async function tableColumnNames(database: Database, table: string): Promise<string[]> {
  const rows = await {
    sqlite: database.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid'),
    postgres: database.prepare(
      'SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? ORDER BY ordinal_position',
    ),
  }[database.dialect].all(table);
  return rows.map(row => String(row.name));
}

/** Tables the given table's foreign keys point at; their rows must be in place first. */
export async function referencedTableNames(database: Database, table: string): Promise<string[]> {
  switch (database.dialect) {
    case 'sqlite':
      return (
        await database
          .prepare('SELECT DISTINCT "table" AS name FROM pragma_foreign_key_list(?)')
          .all(table)
      ).map(row => String(row.name));
    case 'postgres':
      return (
        await database
          .prepare(
            "SELECT DISTINCT referenced.relname AS name FROM pg_constraint c JOIN pg_class child ON child.oid=c.conrelid JOIN pg_class referenced ON referenced.oid=c.confrelid JOIN pg_namespace n ON n.oid=child.relnamespace WHERE c.contype='f' AND n.nspname=current_schema() AND child.relname=?",
          )
          .all(table)
      ).map(row => String(row.name));
    default:
      return unsupportedDialect(database.dialect);
  }
}

export type NulText = { table: string; column: string; rows: number };

/**
 * Text holding a NUL character, which Postgres text cannot store. node:sqlite returns such text cut
 * at the NUL, so both sides of a copy would agree on the cut text: only the stored bytes show it.
 */
export async function nulTextRows(
  database: Database,
  table: string,
  columns: readonly string[],
): Promise<NulText[]> {
  if (database.dialect === 'postgres') return [];
  const found: NulText[] = [];
  for (const column of columns) {
    const row = await database
      .prepare(
        `SELECT COUNT(*) AS rows FROM ${quoted(table)} WHERE instr(CAST(${quoted(column)} AS BLOB), X'00') > 0`,
      )
      .get();
    const rows = Number(row?.rows);
    if (rows) found.push({ table, column, rows });
  }
  return found;
}
