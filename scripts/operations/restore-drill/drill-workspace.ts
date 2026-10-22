import { rmSync } from 'node:fs';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type WorkspaceOutcome<Outcome> = { readonly outcome: Outcome; readonly erased: boolean };

async function isGone(path: string): Promise<boolean> {
  try {
    await access(path);
    return false;
  } catch {
    // access rejects exactly when the path no longer exists (or cannot be reached).
    return true;
  }
}

/**
 * Runs `work` in a fresh private directory and erases it afterwards, whether `work` returns or
 * throws. A process exit before that (a second Ctrl-C) still erases it synchronously.
 */
export async function inDrillWorkspace<Outcome>(
  work: (directory: string) => Promise<Outcome>,
): Promise<WorkspaceOutcome<Outcome>> {
  const directory = await mkdtemp(join(tmpdir(), 'speely-restore-drill-'));
  const eraseOnExit = () => rmSync(directory, { recursive: true, force: true });
  process.once('exit', eraseOnExit);

  let outcome: Outcome;

  try {
    outcome = await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
    process.off('exit', eraseOnExit);
  }

  return { outcome, erased: await isGone(directory) };
}
