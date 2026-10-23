import { createHash } from 'node:crypto';
import type { SqlRow, SqlValue } from '../../../db/database';
import { LedgerCopyError } from './ledger-catalog';

export type TableDigest = { table: string; rows: number; sha256: string };

function canonicalValue(value: SqlValue | undefined): unknown {
  if (value === undefined) throw new LedgerCopyError('A row is missing one of its columns.');
  if (typeof value === 'bigint') return { bigint: value.toString() };
  if (value instanceof Uint8Array) return { bytes: Buffer.from(value).toString('hex') };
  return value;
}

/** Row count and an order-free hash of every row's values: equal on both sides only if the rows are. */
export function digestTable(
  table: string,
  columns: readonly string[],
  rows: readonly SqlRow[],
): TableDigest {
  const names = [...columns].sort();
  const rowHashes = rows
    .map(row =>
      createHash('sha256')
        .update(JSON.stringify(names.map(name => canonicalValue(row[name]))))
        .digest('hex'),
    )
    .sort();
  const tableHash = createHash('sha256');
  for (const rowHash of rowHashes) tableHash.update(rowHash);
  return { table, rows: rows.length, sha256: tableHash.digest('hex') };
}
