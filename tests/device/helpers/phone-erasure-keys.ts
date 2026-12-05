import type { Page } from '@playwright/test';
import { z } from 'zod';
import { hash } from '../../../server/hashing';

// The app's saved deletion-check keys (app/account/device-erasure-keys.ts). The installed app keeps them across
// suite installs, and a key whose server is gone never completes.
const erasureKeyPrefix = 'speely-device-erasure:';
// Outside the app's prefix, so its signed-out check, one saved account per tick, never reaches them.
const setAsidePrefix = 'speely-device-suite-set-aside:';

/** One localStorage entry as the phone holds it. */
export type StoredEntry = { storageKey: string; stored: string };

/** What a run's servers know of the keys they registered: their accounts, and every key hash, deleted accounts' too. */
export type RunErasureRegistrations = {
  accountIds: ReadonlySet<string>;
  tokenHashes: ReadonlySet<string>;
};

const savedKeySchema = z.object({ ownerId: z.string(), receiptToken: z.string() });

function parseStoredJson(stored: string): unknown {
  try {
    return JSON.parse(stored);
  } catch {
    // Not a key the app saved, so not one this run created either.
    return undefined;
  }
}

function isRunCreated({ storageKey, stored }: StoredEntry, run: RunErasureRegistrations): boolean {
  if (!storageKey.startsWith(erasureKeyPrefix)) return false;
  const saved = savedKeySchema.safeParse(parseStoredJson(stored));
  if (!saved.success) return false;
  return (
    run.accountIds.has(saved.data.ownerId) || run.tokenHashes.has(hash(saved.data.receiptToken))
  );
}

/** The storage keys of the saved erasure keys a run created; every other entry, the owner's own key among them, stays. */
export function runCreatedErasureKeys(
  entries: ReadonlyArray<StoredEntry>,
  run: RunErasureRegistrations,
): string[] {
  return entries.filter(entry => isRunCreated(entry, run)).map(entry => entry.storageKey);
}

/** Remove the saved erasure keys a run created; sign the app out first, or it saves a fresh key for its account. */
export async function forgetRunErasureKeys(
  page: Page,
  run: RunErasureRegistrations,
): Promise<void> {
  const entries = await page.evaluate(prefix => {
    const found: { storageKey: string; stored: string }[] = [];
    for (const storageKey of Object.keys(localStorage)) {
      const stored = localStorage.getItem(storageKey);
      if (storageKey.startsWith(prefix) && stored !== null) found.push({ storageKey, stored });
    }
    return found;
  }, erasureKeyPrefix);
  await page.evaluate(
    storageKeys => {
      for (const storageKey of storageKeys) localStorage.removeItem(storageKey);
    },
    runCreatedErasureKeys(entries, run),
  );
}

/** Move every saved erasure key out of the app's sight. */
export async function setAsideErasureKeys(page: Page): Promise<void> {
  await page.evaluate(
    ({ from, to }) => {
      for (const key of Object.keys(localStorage)) {
        const stored = localStorage.getItem(key);
        if (!key.startsWith(from) || stored === null) continue;
        localStorage.setItem(to + key, stored);
        localStorage.removeItem(key);
      }
    },
    { from: erasureKeyPrefix, to: setAsidePrefix },
  );
}

/** Put back every key set aside, also those a killed run left aside; a second call finds none. */
export async function restoreErasureKeys(page: Page): Promise<void> {
  await page.evaluate(prefix => {
    for (const key of Object.keys(localStorage)) {
      const stored = localStorage.getItem(key);
      if (!key.startsWith(prefix) || stored === null) continue;
      localStorage.setItem(key.slice(prefix.length), stored);
      localStorage.removeItem(key);
    }
  }, setAsidePrefix);
}
