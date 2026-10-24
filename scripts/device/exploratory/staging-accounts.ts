import { randomBytes } from 'node:crypto';
import { awaitMailedToken, resendTestAddress } from '../../operations/staging/resend-mail';
import {
  confirmEmailVerification,
  confirmPasswordRecovery,
  deleteAccount,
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
  await requestPasswordRecovery(mail.origin, email);
  const token = await awaitMailedToken(
    mail.resendKey,
    { kind: 'recover', to: email, origin: mail.origin },
    mailTimeoutMs,
  );
  await confirmPasswordRecovery(mail.origin, { token, newPassword: password });
  return password;
}

/**
 * Deletes the account, whatever the agent did to it: signed in with its password, or, when that is refused, found
 * gone (the agent deleted it) or taken back through the recovery mail (the agent changed its password).
 */
export async function removeBlindAccount(
  mail: StagingMail,
  account: BlindAccount,
): Promise<AccountRemoval> {
  const session = await signInUnlessRefused(mail.origin, account);
  if (session !== undefined) {
    await deleteAccount(session, account.password);
    return 'deleted';
  }
  if (await addressIsFree(mail.origin, account)) return 'already-gone';
  const password = await recoverPassword(mail, account.email);
  await deleteAccount(await signIn(mail.origin, { email: account.email, password }), password);
  return 'deleted';
}
