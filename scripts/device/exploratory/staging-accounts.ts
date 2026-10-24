import { randomBytes } from 'node:crypto';
import {
  awaitMailedToken,
  resendTestAddress,
  sentMailIds,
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

/** Staging and the Resend key that reads back the mail staging sent its accounts. */
export type StagingMail = { origin: string; resendKey: string };

/** How an account left staging at teardown. */
export type AccountRemoval = 'deleted' | 'already-gone';

/** Two accounts, so sharing a household can be explored between them. */
export const blindAccountNames: ReadonlyArray<string> = Object.freeze(['합성 지민', '합성 서준']);

const mailTimeoutMs = 90000;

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
    mailTimeoutMs,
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

/** A new password set through the recovery mail, which reaches only a verified address. */
async function recoverPassword(mail: StagingMail, email: string): Promise<string> {
  const password = newPassword();
  const query = { kind: 'recover', to: email, origin: mail.origin } as const;
  // A link the agent asked for earlier is already in the list, and the new request invalidates it.
  const excludeIds = await sentMailIds(mail.resendKey, query);
  await requestPasswordRecovery(mail.origin, email);
  const token = await awaitMailedToken(mail.resendKey, { ...query, excludeIds }, mailTimeoutMs);
  await confirmPasswordRecovery(mail.origin, { token, newPassword: password });
  return password;
}

type RegainedAccount =
  | { type: 'signed-in'; account: BlindAccount; session: StagingSession; password: string }
  | { type: 'already-gone'; account: BlindAccount };

/**
 * A session of the account, whatever the agent did to it: signed in with its password, or, when that is
 * refused, found gone (the agent deleted it) or taken back through the recovery mail (it changed the password).
 */
async function regainAccount(mail: StagingMail, account: BlindAccount): Promise<RegainedAccount> {
  const session = await signInUnlessRefused(mail.origin, account);
  if (session !== undefined)
    return { type: 'signed-in', account, session, password: account.password };
  if (await addressIsFree(mail.origin, account)) return { type: 'already-gone', account };
  const password = await recoverPassword(mail, account.email);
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
      if (regained.type === 'already-gone')
        removed.push({ email: account.email, removal: 'already-gone' });
      else pending.push(regained);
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
