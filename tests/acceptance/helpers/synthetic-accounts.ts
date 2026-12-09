import { expect, request, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import type { TracedOrigin } from './case-traces';
import { survivingDroppedConnections } from './dropped-connections';
import { appendKeptAccounts } from './kept-accounts';
import type { Mailbox } from './mailbox';

const deletionConfirmation = '계정과 데이터 삭제';
const retryAfterLimitSeconds = 60;
const rateLimitedAttempts = 3;

/** The accounts one case creates; whatever is left of them is deleted after the case, pass or fail. */
export type AccountRegistry = {
  /** A new synthetic account at a mailbox address; the case signs it up. */
  create: (name: string) => SyntheticAccount;
  /** Call before submitting a new password: cleanup tries it as well as the old one, whichever took. */
  passwordChanging: (account: SyntheticAccount, password: string) => SyntheticAccount;
  /** The case deleted it itself. */
  deleted: (account: SyntheticAccount) => void;
};

export function newPassword(): string {
  return randomBytes(12).toString('base64url');
}

/**
 * Send, waiting out the server's per-minute limit when it answers 429 (production's, and it stays on) and
 * resending a request whose connection dropped before any answer.
 */
export async function respectingRateLimit(send: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const response = await survivingDroppedConnections(send);
    if (response.status() !== 429 || attempt === rateLimitedAttempts) return response;

    const seconds = Number(response.headers()['retry-after']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > retryAfterLimitSeconds)
      throw new Error('Unexpected Retry-After on a rate-limited answer');
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
}

/** An account the case created, with every password it may have now, newest first. */
type TrackedAccount = { account: SyntheticAccount; passwords: string[] };

type SignedIn = { context: APIRequestContext; csrf: string; password: string };

const signedInSchema = z.object({ csrf: z.string(), user: z.object({ id: z.uuid() }) });

/** Sign in with the first candidate password the deployment accepts; undefined when it refuses them all. */
async function signInWithAny(
  { origin, traces }: TracedOrigin,
  { account, passwords }: TrackedAccount,
): Promise<SignedIn | undefined> {
  for (const password of passwords) {
    const context = await request.newContext({ baseURL: origin });
    let signedIn: SignedIn | undefined;
    try {
      const login = await respectingRateLimit(() =>
        context.post('/api/auth/login', {
          headers: { origin },
          data: { email: account.email, password },
        }),
      );
      traces.recordResponse(login);
      if (login.status() === 200) {
        const { csrf, user } = signedInSchema.parse(await login.json());
        // The phone's own requests show no trace id; its account's id is what ties them to the case.
        traces.recordAccountId(user.id);
        signedIn = { context, csrf, password };
        return signedIn;
      }
      expect(login.status(), `cleanup sign-in for ${account.name}`).toBe(401);
    } finally {
      if (!signedIn) await context.dispose();
    }
  }
  return undefined;
}

/** Delete the account as the settings panel does; a deployment that refuses every password fails loudly. */
async function deleteRemotely(target: TracedOrigin, tracked: TrackedAccount): Promise<void> {
  const { origin } = target;
  const signedIn = await signInWithAny(target, tracked);
  if (!signedIn)
    throw new Error(
      'the deployment refused every password the case gave it: the account may still be there, ' +
        'or the case failed before it signed the account up',
    );
  try {
    const deletion = await respectingRateLimit(() =>
      signedIn.context.post('/api/account/delete', {
        headers: { origin, 'x-csrf-token': signedIn.csrf },
        data: { currentPassword: signedIn.password, confirmation: deletionConfirmation },
      }),
    );
    target.traces.recordResponse(deletion);
    expect(deletion.status(), `cleanup deletion of ${tracked.account.name}`).toBe(200);
  } finally {
    await signedIn.context.dispose();
  }
}

/** A registry whose cleanup deletes, newest first, every account the case left; joined members go before owners. */
export function accountRegistry(mailbox: Mailbox): {
  registry: AccountRegistry;
  cleanUp: (target: TracedOrigin) => Promise<void>;
  /** In place of cleanup: append every account the case left to the file, to be found again later. */
  keep: (path: string) => Promise<void>;
} {
  const live = new Map<string, TrackedAccount>();

  const registry: AccountRegistry = {
    create: name => {
      const account = { name, email: mailbox.newAddress(), password: newPassword() };
      live.set(account.email, { account, passwords: [account.password] });
      return account;
    },
    passwordChanging: (account, password) => {
      const tracked = live.get(account.email);
      if (!tracked) throw new Error(`${account.name} is not an account this case created`);
      const changing = { ...account, password };
      live.set(account.email, { account: changing, passwords: [password, ...tracked.passwords] });
      return changing;
    },
    deleted: account => {
      live.delete(account.email);
    },
  };

  /** Delete one account, or say why it may still be on the deployment. */
  const cleanUpAccount = async (
    target: TracedOrigin,
    tracked: TrackedAccount,
  ): Promise<string | undefined> => {
    try {
      await deleteRemotely(target, tracked);
      live.delete(tracked.account.email);
      return undefined;
    } catch (error) {
      return `${tracked.account.name}: ${error instanceof Error ? error.message : String(error)}`;
    }
  };

  // Every account is attempted before one failure is reported, so a refused deletion leaves no others behind.
  const cleanUp = async (target: TracedOrigin) => {
    const failures: string[] = [];
    for (const tracked of [...live.values()].reverse()) {
      const failure = await cleanUpAccount(target, tracked);
      if (failure) failures.push(failure);
    }
    if (failures.length > 0)
      throw new Error(`Cleanup left accounts on the deployment:\n${failures.join('\n')}`);
  };

  const keep = (path: string) =>
    appendKeptAccounts(
      path,
      [...live.values()].map(({ account, passwords }) => ({
        name: account.name,
        email: account.email,
        passwords,
      })),
    );

  return { registry, cleanUp, keep };
}

/** After a case: keep its accounts in the named file when the run asks for that, else delete them. */
export async function settleCaseAccounts(
  { cleanUp, keep }: Pick<ReturnType<typeof accountRegistry>, 'cleanUp' | 'keep'>,
  { keptAccountsFile, ...target }: TracedOrigin & { keptAccountsFile: string | undefined },
): Promise<void> {
  if (keptAccountsFile) await keep(keptAccountsFile);
  else await cleanUp(target);
}
