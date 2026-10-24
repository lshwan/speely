import { randomBytes } from 'node:crypto';
import {
  awaitMailedToken,
  MailTimeoutError,
  resendTestAddress,
  sentMailIds,
  type MailQuery,
} from '../../operations/staging/resend-mail';
import {
  confirmEmailVerification,
  confirmPasswordRecovery,
  deleteAccount,
  deletionSuccessors,
  requestEmailVerification,
  requestPasswordRecovery,
  signIn,
  signUp,
  StagingApiError,
  type StagingSession,
} from '../../operations/staging/staging-api';

/** A synthetic account the session hands the agent: only what a user would type to sign in. */
export type BlindAccount = { name: string; email: string; password: string };

/** A registered account and the harness's own session of it, which the ledger oracle reads through. */
export type SignedInBlindAccount = {
  account: BlindAccount;
  userId: string;
  session: StagingSession;
};

/** How long to wait for mail: a delivery, and the server's one-recovery-mail-a-minute limit per account. */
export type MailWaits = { deliveryMs: number; recoveryCooldownMs: number };

/** Staging and the Resend key that reads back the mail staging sent its accounts. */
export type StagingMail = { origin: string; resendKey: string; waits?: MailWaits };

/**
 * How an account left staging at teardown. `taken-over`: the agent deleted it and signed up again at the same
 * address, unverified, so no recovery mail can reach it; down destroys staging's ledger disks with it.
 */
export type AccountRemoval = 'deleted' | 'already-gone' | 'taken-over';

/** Two accounts, so sharing a household can be explored between them. */
export const blindAccountNames: ReadonlyArray<string> = Object.freeze(['합성 지민', '합성 서준']);

const defaultMailWaits: MailWaits = Object.freeze({ deliveryMs: 90000, recoveryCooldownMs: 65000 });

const signInRefusedStatus = 401;

const emailTakenStatus = 409;

const deletionRefusedStatus = 409;

function newPassword(): string {
  return randomBytes(12).toString('base64url');
}

/** A new synthetic account at Resend's test recipient; nothing is registered yet. */
export function newBlindAccount(name: string): BlindAccount {
  return { name, email: resendTestAddress('blind'), password: newPassword() };
}

/** Signs the account up and verifies its address through the mail staging sends, as a user does in settings. */
export async function registerBlindAccount(
  mail: StagingMail,
  account: BlindAccount,
): Promise<SignedInBlindAccount> {
  const signedIn = await signUp(mail.origin, account);
  await requestEmailVerification(signedIn, account.password);
  const token = await awaitMailedToken(
    mail.resendKey,
    { kind: 'verify', to: account.email, origin: mail.origin },
    (mail.waits ?? defaultMailWaits).deliveryMs,
  );
  await confirmEmailVerification(signedIn, token);
  const { userId, ...session } = signedIn;
  return { account, userId, session };
}

async function signInUnlessRefused(
  origin: string,
  credentials: { email: string; password: string },
): Promise<StagingSession | undefined> {
  try {
    return await signIn(origin, credentials);
  } catch (error) {
    if (error instanceof StagingApiError && error.status === signInRefusedStatus) return undefined;
    throw error;
  }
}

/** Whether the address is free again: a sign-up with it succeeds (and is deleted at once) only once the account is gone. */
async function addressIsFree(origin: string, account: BlindAccount): Promise<boolean> {
  const probePassword = newPassword();
  try {
    const probe = await signUp(origin, { ...account, password: probePassword });
    await deleteAccount(probe, probePassword);
    return true;
  } catch (error) {
    if (error instanceof StagingApiError && error.status === emailTakenStatus) return false;
    throw error;
  }
}

async function awaitTokenUnlessTimedOut(
  resendKey: string,
  query: MailQuery,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    return await awaitMailedToken(resendKey, query, timeoutMs);
  } catch (error) {
    if (error instanceof MailTimeoutError) return undefined;
    throw error;
  }
}

/**
 * A new password set through the recovery mail, or undefined when none arrives: recovery mails only a verified
 * address. The server sends one recovery mail a minute per account, so an agent's recent request can swallow
 * the first; the request is repeated once after that minute.
 */
async function recoverPassword(mail: StagingMail, email: string): Promise<string | undefined> {
  const waits = mail.waits ?? defaultMailWaits;
  const password = newPassword();
  const query = { kind: 'recover', to: email, origin: mail.origin } as const;
  // A link the agent asked for earlier is already in the list, and the new request invalidates it.
  const excludeIds = await sentMailIds(mail.resendKey, query);
  const fresh = { ...query, excludeIds };
  await requestPasswordRecovery(mail.origin, email);
  let token = await awaitTokenUnlessTimedOut(mail.resendKey, fresh, waits.recoveryCooldownMs);
  if (token === undefined) {
    // A first mail that arrives late carries a link the repeated request invalidates.
    const sentBeforeRetry = await sentMailIds(mail.resendKey, query);
    await requestPasswordRecovery(mail.origin, email);
    token = await awaitTokenUnlessTimedOut(
      mail.resendKey,
      { ...query, excludeIds: sentBeforeRetry },
      waits.deliveryMs,
    );
  }
  if (token === undefined) return undefined;
  await confirmPasswordRecovery(mail.origin, { token, newPassword: password });
  return password;
}

/**
 * Missing recovery mail means a re-registered, unverified address only while staging's mail is flowing: a probe
 * account receives and uses its verification mail now, and is deleted. Mail that stopped (a spent daily budget,
 * a Resend refusal) must fail teardown, not pass as a take-over.
 */
async function proveMailFlows(mail: StagingMail, recoveryAddress: string): Promise<void> {
  const deliveryMs = (mail.waits ?? defaultMailWaits).deliveryMs;
  const probe = {
    name: '합성 확인',
    email: resendTestAddress('blind-probe'),
    password: newPassword(),
  };
  const signedIn = await signUp(mail.origin, probe);
  try {
    await requestEmailVerification(signedIn, probe.password);
    const token = await awaitTokenUnlessTimedOut(
      mail.resendKey,
      { kind: 'verify', to: probe.email, origin: mail.origin },
      deliveryMs,
    );
    if (token === undefined)
      throw new Error(
        `No recovery mail reached ${recoveryAddress}, and staging's mail path is unproven: a probe account's verification mail did not arrive within ${deliveryMs} ms either`,
      );
    await confirmEmailVerification(signedIn, token);
  } finally {
    await deleteAccount(signedIn, probe.password);
  }
}

/**
 * The longest account removal can take: per account, a recovery attempt (the cooldown, then a full delivery
 * wait) and a probe's delivery wait.
 */
export function longestRemovalMs(
  accountCount: number,
  waits: MailWaits = defaultMailWaits,
): number {
  return accountCount * (waits.recoveryCooldownMs + 2 * waits.deliveryMs);
}

type RegainedAccount =
  | { type: 'signed-in'; account: BlindAccount; session: StagingSession; password: string }
  | { type: 'already-gone'; account: BlindAccount }
  | { type: 'taken-over'; account: BlindAccount };

/**
 * A session of the account, whatever the agent did to it: signed in with its password, or, when that is
 * refused, found gone (the agent deleted it), taken back through the recovery mail (it changed the password),
 * or found re-registered by the agent at the same address, which no recovery mail reaches.
 */
async function regainAccount(mail: StagingMail, account: BlindAccount): Promise<RegainedAccount> {
  const session = await signInUnlessRefused(mail.origin, account);
  if (session !== undefined)
    return { type: 'signed-in', account, session, password: account.password };
  if (await addressIsFree(mail.origin, account)) return { type: 'already-gone', account };
  const password = await recoverPassword(mail, account.email);
  if (password === undefined) {
    await proveMailFlows(mail, account.email);
    return { type: 'taken-over', account };
  }
  return {
    type: 'signed-in',
    account,
    session: await signIn(mail.origin, { email: account.email, password }),
    password,
  };
}

/** What became of the session's accounts at teardown, and the ones that could not be removed. */
export type BlindAccountRemovals = {
  removed: ReadonlyArray<{ email: string; removal: AccountRemoval }>;
  failures: ReadonlyArray<{ email: string; error: unknown }>;
};

type SignedInForRemoval = Extract<RegainedAccount, { type: 'signed-in' }>;

/**
 * Deletes every session account, handing each shared ledger it owns to a remaining member. A deletion refused
 * because of another member's rows is retried once the other session accounts are gone, since their rows go
 * with them; it fails only when a round removes nothing.
 */
export async function removeBlindAccounts(
  mail: StagingMail,
  accounts: ReadonlyArray<BlindAccount>,
): Promise<BlindAccountRemovals> {
  const removed: Array<{ email: string; removal: AccountRemoval }> = [];
  const failures: Array<{ email: string; error: unknown }> = [];
  let pending: SignedInForRemoval[] = [];
  for (const account of accounts) {
    try {
      const regained = await regainAccount(mail, account);
      if (regained.type === 'signed-in') pending.push(regained);
      else removed.push({ email: account.email, removal: regained.type });
    } catch (error) {
      failures.push({ email: account.email, error });
    }
  }
  while (pending.length > 0) {
    const refused: Array<{ signedIn: SignedInForRemoval; error: unknown }> = [];
    for (const signedIn of pending) {
      try {
        const successors = await deletionSuccessors(signedIn.session);
        await deleteAccount(signedIn.session, signedIn.password, successors);
        removed.push({ email: signedIn.account.email, removal: 'deleted' });
      } catch (error) {
        if (error instanceof StagingApiError && error.status === deletionRefusedStatus)
          refused.push({ signedIn, error });
        else failures.push({ email: signedIn.account.email, error });
      }
    }
    if (refused.length === pending.length) {
      failures.push(
        ...refused.map(({ signedIn, error }) => ({ email: signedIn.account.email, error })),
      );
      break;
    }
    pending = refused.map(({ signedIn }) => signedIn);
  }
  return { removed, failures };
}
