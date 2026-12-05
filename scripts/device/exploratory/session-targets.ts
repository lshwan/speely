import { acceptanceBuildInstructions } from '../../build/acceptance-android-build';
import { resendTestRecipientDomain } from '../../operations/staging/resend-mail';
import type { PhoneRoute } from './android-phone-setup';
import type { BriefAccounts } from './blind-brief';
import type { TypingPolicy } from './phone-commands';
import { startSessionServer } from './session-server';
import type { Teardown } from './session-teardown';
import {
  blindAccountNames,
  newBlindAccount,
  registerBlindAccount,
  longestRemovalMs,
  removeBlindAccounts,
  type AccountRemoval,
  type SignedInBlindAccount,
  type StagingMail,
} from './staging-accounts';
import { startApiLedgerWatch, startStagingLogWatch, type EndedView } from './staging-watches';
import { errorDetail, startServerAndLedgerWatch, type HitSink } from './session-watches';

/** The server a session drives the phone against: a temporary one on this Mac, or staging. */
export type SessionTarget =
  | {
      type: 'local';
      /** The temporary server's host port, `sessionServerPort` outside tests. */
      serverPort: number;
      /** The non-production Typesafe key the temporary server reads card text with. */
      jevKey: string;
    }
  | {
      type: 'staging';
      origin: string;
      /** staging's GCP project, whose Cloud Logging holds the server's records. */
      project: string;
      /** A full-access staging Resend key: it reads back the mail staging sends the session's accounts. */
      resendKey: string;
      /** How long staging's logs are read for late entries; Cloud Logging's ingestion lag outside tests. */
      logSettleMs?: number;
    };

/** How the report records a target: never a key's value, only whether one was set. */
export type TargetSummary =
  | { type: 'local'; serverPort: number; jevKey: 'present' | 'absent' }
  | { type: 'staging'; origin: string };

export function summarizeTarget(target: SessionTarget): TargetSummary {
  switch (target.type) {
    case 'local':
      return {
        type: 'local',
        serverPort: target.serverPort,
        jevKey: target.jevKey === '' ? 'absent' : 'present',
      };
    case 'staging':
      return { type: 'staging', origin: target.origin };
  }
}

/** What a started target gives the rest of the session. */
export type TargetOracles = {
  route: PhoneRoute;
  typingPolicy: TypingPolicy;
  /** Reads the server's logs for late entries once the phone is closed. */
  settleLogs: () => Promise<void>;
};

/** A temporary server with a fresh ledger, its debug log and SQLite ledger watched by the oracles. */
export async function startLocalTarget(options: {
  target: Extract<SessionTarget, { type: 'local' }>;
  repoRoot: string;
  dataDirectory: string;
  serverLogPath: string;
  teardown: Teardown;
  sink: HitSink;
  onUnexpectedExit: (description: string) => void;
}): Promise<TargetOracles> {
  const { target, teardown, sink } = options;
  const server = await startSessionServer({
    repoRoot: options.repoRoot,
    port: target.serverPort,
    dataDirectory: options.dataDirectory,
    logPath: options.serverLogPath,
    jevKey: target.jevKey,
    onUnexpectedExit: options.onUnexpectedExit,
  });
  teardown.defer('session server', server.stop);
  const serverWatch = startServerAndLedgerWatch({
    logPath: server.logPath,
    databasePath: server.databasePath,
    sink,
  });
  teardown.defer('server and ledger watch', serverWatch.stop);
  return {
    route: { type: 'adb-reverse', serverPort: target.serverPort },
    typingPolicy: { type: 'any-text' },
    settleLogs: async () => undefined,
  };
}

/** Staging's Cloud Logging, watched from before the first phone action; a first read that fails refuses the session. */
export async function startStagingTarget(options: {
  target: Extract<SessionTarget, { type: 'staging' }>;
  sinceMs: number;
  watchLogPath: string;
  teardown: Teardown;
  sink: HitSink;
}): Promise<TargetOracles> {
  const { target, teardown } = options;
  const watch = startStagingLogWatch({
    project: target.project,
    sinceMs: options.sinceMs,
    logPath: options.watchLogPath,
    sink: options.sink,
    settleMs: target.logSettleMs,
  });
  teardown.defer('staging log watch', watch.stop);
  if ((await watch.poll()) === 'failed')
    throw new Error(
      `The staging log watch cannot read ${target.project}'s Cloud Logging; check \`gcloud auth\` first`,
    );
  return {
    route: {
      type: 'built-in-origin',
      origin: target.origin,
      buildInstructions: acceptanceBuildInstructions(target.origin),
    },
    typingPolicy: { type: 'emails-at', domain: resendTestRecipientDomain },
    settleLogs: watch.settle,
  };
}

/** The accounts a staging session hands the agent, and what became of them. */
export type StagingAccounts = {
  brief: BriefAccounts;
  /** Each account's address and how teardown removed it; undefined until teardown has run. */
  removals: () => ReadonlyArray<{ email: string; removal: AccountRemoval | undefined }>;
  endedViews: () => ReadonlyArray<EndedView>;
};

/**
 * Registers the session's synthetic accounts through staging's real mail flow and watches their ledgers through
 * the API. Each account's removal is deferred before it is registered, so a registration that fails halfway is
 * still cleaned up.
 */
export async function prepareStagingAccounts(options: {
  target: Extract<SessionTarget, { type: 'staging' }>;
  /** Waits out staging's log ingestion; deferred first, so it runs after the accounts' removal. */
  settleLogs: () => Promise<void>;
  teardown: Teardown;
  sink: HitSink;
}): Promise<StagingAccounts> {
  const { target, teardown, sink } = options;
  const mail: StagingMail = { origin: target.origin, resendKey: target.resendKey };
  // The removal's own requests run the candidate's deletion code; their records arrive late too.
  teardown.defer('late staging log entries', async () => {
    process.stderr.write("Reading staging's logs for a few more minutes, for late entries…\n");
    await options.settleLogs();
  });
  const accounts = blindAccountNames.map(newBlindAccount);
  const removals = new Map<string, AccountRemoval>();
  teardown.defer('staging accounts', async () => {
    const minutes = Math.ceil(longestRemovalMs(accounts.length) / 60000);
    process.stderr.write(`Removing the staging accounts, up to ~${minutes} min\n`);
    const { removed, failures } = await removeBlindAccounts(mail, accounts);
    for (const { email, removal } of removed) removals.set(email, removal);
    if (failures.length > 0)
      throw new Error(
        `Staging accounts left behind until down: ${failures.map(({ email, error }) => `${email} (${errorDetail(error)})`).join('; ')}`,
      );
  });
  const registered: SignedInBlindAccount[] = [];
  // One at a time: verification requests share a per-address limit of three a minute.
  for (const account of accounts) registered.push(await registerBlindAccount(mail, account));
  const ledger = startApiLedgerWatch({
    views: registered.map(({ userId, session }) => ({ userId, session })),
    sink,
  });
  // Deferred after the accounts, so it stops before they are removed.
  teardown.defer('staging ledger watch', ledger.stop);
  return {
    brief: { type: 'provided', accounts, emailDomain: resendTestRecipientDomain },
    removals: () =>
      accounts.map(account => ({ email: account.email, removal: removals.get(account.email) })),
    endedViews: ledger.endedViews,
  };
}

/** What a dry run writes into the brief in place of accounts it never registers. */
export const dryRunBriefAccounts: BriefAccounts = Object.freeze({
  type: 'provided',
  accounts: Object.freeze(
    blindAccountNames.map(name => ({
      name,
      email: `delivered+dry-run@${resendTestRecipientDomain}`,
      password: 'dry-run',
    })),
  ),
  emailDomain: resendTestRecipientDomain,
});
