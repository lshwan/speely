import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { KeptAccount } from '../../../tests/acceptance/helpers/kept-accounts';
import { readJson, signIn, StagingApiError, type StagingSession } from './staging-api';
import type { StagingSettings } from './staging-run';

// The upgrade rehearsal's seed: what the previous release's apps left on staging, read through the API before
// the switch to the candidate, and read again after it through the same sessions. Every value read before must
// still be there after, and every session must still be signed in.

const upgradeSnapshotFile = 'upgrade-snapshot.json';

const groupViewPaths: ReadonlyArray<string> = Object.freeze([
  'transactions',
  'rules',
  'members',
  'categories',
  'dashboards',
]);

// Loose: the previous release's summary may hold fields this checkout's contract does not know.
const storedSummarySchema = z.looseObject({
  groups: z.array(z.looseObject({ id: z.string() })),
});

const accountViewsSchema = z
  .object({ email: z.email(), views: z.record(z.string(), z.unknown()) })
  .strict();

const snapshotAccountSchema = accountViewsSchema
  .extend({ session: z.object({ cookie: z.string(), csrf: z.string() }).strict() })
  .strict();

const upgradeSnapshotSchema = z
  .object({ accounts: z.array(snapshotAccountSchema).min(1) })
  .strict();

/** One kept account's API views, by path. */
export type AccountViews = z.infer<typeof accountViewsSchema>;

/** One kept account's views before the switch, with the session that read them, to read them again after it. */
export type SnapshotAccount = z.infer<typeof snapshotAccountSchema>;

export type UpgradeSnapshot = z.infer<typeof upgradeSnapshotSchema>;

/** A kept account signed in with the newest password the deployment accepts, or refused every one. */
export type KeptAccountSignIn =
  { type: 'signed-in'; session: StagingSession } | { type: 'refused' };

/** Sign in with the newest password the deployment accepts; a case may have changed it last. */
export async function signInKeptAccount(
  origin: string,
  account: KeptAccount,
): Promise<KeptAccountSignIn> {
  for (const password of account.passwords) {
    try {
      return {
        type: 'signed-in',
        session: await signIn(origin, { email: account.email, password }),
      };
    } catch (error) {
      if (!(error instanceof StagingApiError) || error.status !== 401) throw error;
    }
  }
  return { type: 'refused' };
}

/**
 * What a kept account the deployment refuses means. `fail`: the previous release's own specs passed, so their
 * accounts exist and a refusal is a defect. `skip`: the candidate's specs drove an older release, and a case that
 * failed on its screens before sign-up named an account it never created.
 */
export type RefusedAccounts = 'fail' | 'skip';

/** A kept account the snapshot leaves out, and why. */
export type SkippedAccount = { name: string; reason: string };

export type KeptAccountsSnapshot = { accounts: SnapshotAccount[]; skipped: SkippedAccount[] };

const refusedReason =
  "the deployment refused every password its case gave it, as it does an account a case never signed up (one that failed on the previous release's screens first)";

/** Reads every kept account's views through a session kept for the read after the switch. */
export async function snapshotKeptAccounts(options: {
  origin: string;
  accounts: readonly KeptAccount[];
  refusedAccounts: RefusedAccounts;
  /** Accounts the snapshot must hold whatever the rule, such as the one seeded through the API. */
  requiredEmails: ReadonlyArray<string>;
}): Promise<KeptAccountsSnapshot> {
  const keptEmails = new Set(options.accounts.map(account => account.email));
  const missing = options.requiredEmails.filter(email => !keptEmails.has(email));
  if (missing.length > 0)
    throw new Error(`${missing.join(', ')}: required but not among the kept accounts`);
  const snapshot: KeptAccountsSnapshot = { accounts: [], skipped: [] };
  for (const account of options.accounts) {
    const signedIn = await signInKeptAccount(options.origin, account);
    if (signedIn.type === 'refused') {
      if (options.refusedAccounts === 'fail' || options.requiredEmails.includes(account.email))
        throw new Error(`${account.name}: the deployment refused every password its case gave it`);
      snapshot.skipped.push({ name: account.name, reason: refusedReason });
      continue;
    }
    const { session } = signedIn;
    const { views } = await readAccountViews(session, account.email);
    snapshot.accounts.push({
      email: account.email,
      session: { cookie: session.cookie, csrf: session.csrf },
      views,
    });
  }
  return snapshot;
}

/** Everything the API shows the account of what it stores: the summary, then each ledger's records. */
export async function readAccountViews(
  session: StagingSession,
  email: string,
): Promise<AccountViews> {
  const summary = storedSummarySchema.parse(await readJson(session, '/api/me'));
  // The CSRF token is the session's, and every sign-in starts a new one.
  const stored = Object.fromEntries(Object.entries(summary).filter(([key]) => key !== 'csrf'));
  const views: Record<string, unknown> = {
    '/api/me': stored,
    '/api/account/email-verification': await readJson(session, '/api/account/email-verification'),
  };
  for (const group of summary.groups)
    for (const view of groupViewPaths) {
      const path = `/api/groups/${group.id}/${view}`;
      views[path] = await readJson(session, path);
    }
  return { email, views };
}

/**
 * Where actual lost or changed something expected holds, as JSON paths; empty when it holds all of it.
 * Objects may gain keys. Arrays keep their length, so a duplicated or lost record shows; their elements
 * match in any order, one to one.
 */
export function missingFromView(expected: unknown, actual: unknown, path = '$'): string[] {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return [path];
    if (actual.length !== expected.length)
      return [`${path} has ${String(actual.length)} entries, not ${String(expected.length)}`];
    const unmatched = [...actual];
    const missing: string[] = [];
    expected.forEach((element, index) => {
      const match = unmatched.findIndex(
        candidate => missingFromView(element, candidate).length === 0,
      );
      if (match === -1) missing.push(`${path}[${String(index)}]`);
      else unmatched.splice(match, 1);
    });
    return missing;
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) return [path];
    const actualFields = new Map(Object.entries(actual));
    return Object.entries(expected).flatMap(([key, value]) =>
      actualFields.has(key)
        ? missingFromView(value, actualFields.get(key), `${path}.${key}`)
        : [`${path}.${key}`],
    );
  }
  return Object.is(expected, actual) ? [] : [path];
}

/** Each view of each account the snapshot holds that the current views lost or changed. */
export function upgradeSeedDifferences(
  snapshot: UpgradeSnapshot,
  current: readonly AccountViews[],
): string[] {
  const currentByEmail = new Map(current.map(account => [account.email, account.views]));
  return snapshot.accounts.flatMap(({ email, views }) => {
    const currentViews = currentByEmail.get(email);
    if (!currentViews) return [`${email}: not read again`];
    const currentByPath = new Map(Object.entries(currentViews));
    return Object.entries(views).flatMap(([path, view]) =>
      currentByPath.has(path)
        ? missingFromView(view, currentByPath.get(path)).map(field => `${email} ${path} ${field}`)
        : [`${email} ${path}: not read again`],
    );
  });
}

/** The views again through the session that read them before the switch; an upgrade that signed it out fails. */
export async function readAgainThroughSession(
  origin: string,
  { email, session }: SnapshotAccount,
): Promise<AccountViews | string> {
  try {
    return await readAccountViews({ origin, ...session }, email);
  } catch (error) {
    if (error instanceof StagingApiError && error.status === 401)
      return `${email}: the session from before the switch is signed out`;
    throw error;
  }
}

/** The run directory is git-ignored and holds synthetic data only, its sessions included. */
export async function writeUpgradeSnapshot(
  settings: StagingSettings,
  snapshot: UpgradeSnapshot,
): Promise<void> {
  // Refuses an empty seed here, where it happened, not after the switch.
  const checked = upgradeSnapshotSchema.parse(snapshot);
  await writeFile(join(settings.runDirectory, upgradeSnapshotFile), JSON.stringify(checked), {
    mode: 0o600,
  });
}

export async function readUpgradeSnapshot(settings: StagingSettings): Promise<UpgradeSnapshot> {
  const path = join(settings.runDirectory, upgradeSnapshotFile);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(
      `No upgrade snapshot at ${path}: run infra/scripts/staging.sh previous first.`,
      {
        cause: error,
      },
    );
  }
  return upgradeSnapshotSchema.parse(JSON.parse(text));
}
