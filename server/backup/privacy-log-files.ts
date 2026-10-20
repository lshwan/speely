import { link, open, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { backupRetentionMs } from './backup-retention';
import { privacyLogEntrySchema, type PrivacyLogEntry } from './privacy-log-entry';

const entryFileNamePattern = /^(\d{1,16})-[0-9a-f-]{36}\.json$/;

// Left by a crash before publishing; its entry is still in the ledger's outbox.
const partialFileNamePattern = /^\.(\d{1,16})-[0-9a-f-]{36}\.json\.[0-9a-f-]{36}\.partial$/;

function entryFileName(entry: PrivacyLogEntry): string {
  return `${Date.parse(entry.at)}-${entry.id}.json`;
}

/** Publishes one file per entry under its final name only once complete, so an uploader never sees a partial entry. */
export async function writePrivacyLogEntry(
  directory: string,
  entry: PrivacyLogEntry,
): Promise<void> {
  const name = entryFileName(entry);
  const temporary = join(directory, `.${name}.${randomUUID()}.partial`);
  await writeFile(temporary, JSON.stringify(entry), { mode: 0o600, flag: 'wx' });

  try {
    await syncFile(temporary);
    await link(temporary, join(directory, name));
  } catch (error) {
    // The entry id names the file, so an existing file is this same entry, already stored.
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  } finally {
    await rm(temporary, { force: true });
  }

  await syncFile(directory);
}

async function syncFile(path: string): Promise<void> {
  const handle = await open(path, 'r');

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Deletes entries older than the backups they protect against. */
export async function prunePrivacyLog(directory: string, nowMs: number): Promise<void> {
  for (const name of await readdir(directory)) {
    const createdMs = Number(
      (entryFileNamePattern.exec(name) ?? partialFileNamePattern.exec(name))?.[1],
    );
    if (nowMs - createdMs >= backupRetentionMs) await unlink(join(directory, name));
  }
}

/** Reads a privacy log directory; any file that is not a valid entry stops the restore. */
export async function readPrivacyLog(directory: string): Promise<PrivacyLogEntry[]> {
  const names = await readdir(directory).catch((error: unknown) => {
    throw new Error(
      `Privacy log directory ${directory} cannot be read; collect the log entries into it first.`,
      { cause: error },
    );
  });

  const entries: PrivacyLogEntry[] = [];

  for (const name of names) {
    if (partialFileNamePattern.test(name)) continue;
    if (!entryFileNamePattern.test(name))
      throw new Error(`Unexpected file ${name} in the privacy log directory.`);
    const entry = privacyLogEntrySchema.parse(
      JSON.parse(await readFile(join(directory, name), 'utf8')),
    );
    if (entryFileName(entry) !== name)
      throw new Error(`Privacy log file ${name} does not match its entry.`);
    entries.push(entry);
  }

  return entries;
}
