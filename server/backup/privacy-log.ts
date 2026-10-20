import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { privacyLogEntrySchema, type PrivacyLogEntry } from './privacy-log-entry';
import { prunePrivacyLog, writePrivacyLogEntry } from './privacy-log-files';

type WithoutId<Entry> = Entry extends PrivacyLogEntry ? Omit<Entry, 'id'> : never;

/** Queues an entry in the ledger's outbox; call it inside the Store.atomic that makes the change. */
export function queuePrivacyLogEntry(
  database: DatabaseSync,
  entry: WithoutId<PrivacyLogEntry>,
): void {
  const id = randomUUID();
  database
    .prepare('INSERT INTO privacy_log_outbox(id,entry) VALUES(?,?)')
    .run(id, JSON.stringify({ ...entry, id }));
}

/** Moves queued entries into the log directory, then drops log files past the retention period. */
export async function deliverPrivacyLog(database: DatabaseSync, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });

  for (const row of database
    .prepare('SELECT id,entry FROM privacy_log_outbox ORDER BY rowid')
    .all()) {
    await writePrivacyLogEntry(
      directory,
      privacyLogEntrySchema.parse(JSON.parse(String(row.entry))),
    );
    // Removed only after the file is durable, so a crash re-delivers instead of losing the entry.
    database.prepare('DELETE FROM privacy_log_outbox WHERE id=?').run(String(row.id));
  }

  await prunePrivacyLog(directory, Date.now());
}

export type PrivacyLogDelivery = { deliver: () => Promise<void>; stop: () => void };

const privacyLogRetryIntervalMs = 60 * 60_000;

/** Delivers now (throwing if the log cannot be written) and then hourly, one delivery at a time. */
export async function startPrivacyLogDelivery(
  database: DatabaseSync,
  directory: string,
  onFailure: (error: unknown) => void,
): Promise<PrivacyLogDelivery> {
  await deliverPrivacyLog(database, directory);
  let latest = Promise.resolve();

  const deliver = () => {
    // Serialized: overlapping deliveries would publish the same queued row twice.
    latest = latest.then(() => deliverPrivacyLog(database, directory)).catch(onFailure);
    return latest;
  };

  const timer = setInterval(() => void deliver(), privacyLogRetryIntervalMs);
  timer.unref();
  return { deliver, stop: () => clearInterval(timer) };
}
