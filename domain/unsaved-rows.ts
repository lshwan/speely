import type { Transaction } from './contracts';

/** Server rows with the user's still-unsaved local edits laid over them; rows gone from the server stay gone. */
export function keepUnsavedRows(
  serverRows: readonly Transaction[],
  localRows: readonly Transaction[],
  unsavedIds: ReadonlySet<string>,
): Transaction[] {
  if (unsavedIds.size === 0) return [...serverRows];
  const localById = new Map(localRows.map(row => [row.id, row]));
  return serverRows.map(row => (unsavedIds.has(row.id) ? (localById.get(row.id) ?? row) : row));
}

/** Rows after a transaction was saved: the saved one replaced, its refunds following its category and people, every other row and its unsaved edits untouched. */
export function applySavedTransaction(
  rows: readonly Transaction[],
  saved: Transaction,
): Transaction[] {
  return rows.map(row => {
    if (row.id === saved.id) return saved;
    if (row.refundOf !== saved.id) return row;

    return {
      ...row,
      category: saved.category,
      groupCategoryId: saved.groupCategoryId,
      payerId: saved.payerId,
      consumerId: saved.consumerId,
    };
  });
}
