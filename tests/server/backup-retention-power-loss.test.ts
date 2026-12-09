import type * as FileSystemPromises from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { mkdtemp, readdir, rm, stat, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { Store } from '../../server/store';
import { createManagedBackup, pruneManagedBackups } from '../../server/backup/backup-retention';

const syncedSizeByInode = vi.hoisted(() => new Map<number, number>());

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof FileSystemPromises>();

  async function open(...openArguments: Parameters<typeof actual.open>): Promise<FileHandle> {
    const handle = await actual.open(...openArguments);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => {
      await sync();
      const synced = await handle.stat();
      syncedSizeByInode.set(synced.ino, synced.size);
    };
    return handle;
  }

  return { ...actual, default: { ...actual, open }, open };
});

const temporaryRoots: string[] = [];

afterEach(async () => {
  syncedSizeByInode.clear();
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

/** What a hard reset leaves behind: a file whose current contents were never fsynced comes back empty. */
async function loseUnsyncedWrites(directory: string): Promise<void> {
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    const file = await stat(path);
    if (file.isFile() && syncedSizeByInode.get(file.ino) !== file.size) await truncate(path, 0);
  }
}

it('judges the previous backup after a hard reset between two rotations, so nothing is skipped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'speely-retention-reset-'));
  temporaryRoots.push(root);
  const source = join(root, 'live.sqlite');
  await (await Store.openSqlite(source)).close();
  const directory = join(root, 'backups');
  const key = randomBytes(32);
  const secondRotationAt = 1_800_000_000_000;
  const gapBetweenRotationsMs = 124_000;

  const beforeReset = await createManagedBackup(
    source,
    directory,
    key,
    secondRotationAt - gapBetweenRotationsMs,
  );
  await loseUnsyncedWrites(directory);
  await createManagedBackup(source, directory, key, secondRotationAt);
  const retention = await pruneManagedBackups(directory, key, {
    now: secondRotationAt,
    apply: true,
  });

  expect(retention.skipped).toEqual([]);
  expect(await readdir(directory)).toEqual(
    expect.arrayContaining([beforeReset.name, beforeReset.name + '.json']),
  );
});
