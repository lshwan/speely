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
