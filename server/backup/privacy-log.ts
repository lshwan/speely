import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Database } from '../../db/database';
import type { FastifyBaseLogger } from 'fastify';
import { logEvent, silentLogger } from '../telemetry/server-logger';
import { traceAsyncStep } from '../telemetry/tracing';
import { runAsJob } from '../telemetry/operation-scope';
import { privacyLogEntrySchema, type PrivacyLogEntry } from './privacy-log-entry';
import { prunePrivacyLog, writePrivacyLogEntry } from './privacy-log-files';

type WithoutId<Entry> = Entry extends PrivacyLogEntry ? Omit<Entry, 'id'> : never;

/** Queues an entry in the ledger's outbox; call it inside the Store.atomic that makes the change. */
export async function queuePrivacyLogEntry(
  database: Database,
  entry: WithoutId<PrivacyLogEntry>,
): Promise<void> {
  const id = randomUUID();
  await database
    .prepare('INSERT INTO privacy_log_outbox(id,entry) VALUES(?,?)')
    .run(id, JSON.stringify({ ...entry, id }));
}

/** Moves queued entries into the log directory, then drops log files past the retention period; returns how many it moved. */
export async function deliverPrivacyLog(database: Database, directory: string): Promise<number> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const rows = await database
    .prepare('SELECT id,entry FROM privacy_log_outbox ORDER BY rowid')
    .all();

  for (const row of rows) {
    await writePrivacyLogEntry(
      directory,
      privacyLogEntrySchema.parse(JSON.parse(String(row.entry))),
    );
    // Removed only after the file is durable, so a crash re-delivers instead of losing the entry.
    await database.prepare('DELETE FROM privacy_log_outbox WHERE id=?').run(String(row.id));
  }

  await prunePrivacyLog(directory, Date.now());
  return rows.length;
}

export type PrivacyLogDelivery = { deliver: () => Promise<void>; stop: () => void };

const privacyLogRetryIntervalMs = 60 * 60_000;

function failureCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  return /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'unknown';
}

/** Delivers now (throwing if the log cannot be written) and then hourly, one delivery at a time. */
export async function startPrivacyLogDelivery(
  database: Database,
  directory: string,
  reporting: { onFailure?: (error: unknown) => void; logger?: FastifyBaseLogger },
): Promise<PrivacyLogDelivery> {
  const { onFailure, logger = silentLogger() } = reporting;
  await deliverPrivacyLog(database, directory);
  let latest = Promise.resolve();

  const deliverTraced = async () => {
    try {
      const entryCount = await traceAsyncStep('privacy_log.delivery', () =>
        deliverPrivacyLog(database, directory),
      );
      if (entryCount > 0) logEvent(logger, { event: 'privacy_log.delivered', entryCount });
    } catch (error) {
      // Entries stay queued in privacy_log_outbox and are retried hourly.
      logEvent(logger, { event: 'privacy_log.delivery_failed', code: failureCode(error) });
      onFailure?.(error);
    }
  };

  const deliver = () => {
    // Serialized: overlapping deliveries would publish the same queued row twice.
    latest = latest.then(deliverTraced);
    return latest;
  };

  const timer = setInterval(
    () => void runAsJob('privacy_log.delivery', deliver),
    privacyLogRetryIntervalMs,
  );
  timer.unref();
  return { deliver, stop: () => clearInterval(timer) };
}
