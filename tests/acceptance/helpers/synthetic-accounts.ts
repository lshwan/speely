import { expect, request, test, type APIResponse } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import type { Mailbox } from './mailbox';

const deletionConfirmation = '계정과 데이터 삭제';
const retryAfterLimitSeconds = 60;
const rateLimitedAttempts = 3;

/** The accounts one case creates; whatever is left of them is deleted after the case, pass or fail. */
export type AccountRegistry = {
  /** A new synthetic account at a mailbox address; the case signs it up. */
  create: (name: string) => SyntheticAccount;
  /** Record the account's new password, so cleanup can still sign in. */
  passwordChanged: (account: SyntheticAccount, password: string) => SyntheticAccount;
  /** The case deleted it itself. */
  deleted: (account: SyntheticAccount) => void;
};

export function newPassword(): string {
  return randomBytes(12).toString('base64url');
}

/** Send, waiting out the server's per-minute limit when it answers 429; the limit is production's and stays on. */
export async function respectingRateLimit(send: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const response = await send();
    if (response.status() !== 429 || attempt === rateLimitedAttempts) return response;

    const seconds = Number(response.headers()['retry-after']);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > retryAfterLimitSeconds)
      throw new Error('Unexpected Retry-After on a rate-limited answer');
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
  }
}

type CleanupOutcome = 'deleted' | 'refused-credentials';

/** Sign in from a context of its own and delete the account, as the settings panel does. */
async function deleteRemotely(origin: string, account: SyntheticAccount): Promise<CleanupOutcome> {
  const context = await request.newContext({ baseURL: origin });
  try {
    const login = await respectingRateLimit(() =>
      context.post('/api/auth/login', {
        headers: { origin },
        data: { email: account.email, password: account.password },
      }),
    );
    if (login.status() === 401) return 'refused-credentials';
    expect(login.status(), `cleanup sign-in for ${account.name}`).toBe(200);
    const { csrf } = z.object({ csrf: z.string() }).parse(await login.json());

    const deletion = await respectingRateLimit(() =>
      context.post('/api/account/delete', {
        headers: { origin, 'x-csrf-token': csrf },
        data: { currentPassword: account.password, confirmation: deletionConfirmation },
      }),
    );
    expect(deletion.status(), `cleanup deletion of ${account.name}`).toBe(200);
    return 'deleted';
  } finally {
    await context.dispose();
  }
}

/** A registry whose cleanup deletes, newest first, every account the case left; joined members go before owners. */
export function accountRegistry(mailbox: Mailbox): {
  registry: AccountRegistry;
  cleanUp: (origin: string, { casePassed }: { casePassed: boolean }) => Promise<void>;
} {
  const live = new Map<string, SyntheticAccount>();

  const registry: AccountRegistry = {
    create: name => {
      const account = { name, email: mailbox.newAddress(), password: newPassword() };
      live.set(account.email, account);
      return account;
    },
    passwordChanged: (account, password) => {
      const changed = { ...account, password };
      live.set(account.email, changed);
      return changed;
    },
    deleted: account => {
      live.delete(account.email);
    },
  };

  /** Delete one account, or say why it is still on the deployment. */
  const cleanUpAccount = async (
    origin: string,
    { account, casePassed }: { account: SyntheticAccount; casePassed: boolean },
  ): Promise<string | undefined> => {
    try {
      const outcome = await deleteRemotely(origin, account);
      // A failed case may stop before signing up; a passing case that leaves an unknown password is a suite bug.
      if (outcome === 'refused-credentials' && casePassed)
        return `${account.name}: cleanup could not sign in; record password changes`;
      live.delete(account.email);
      return undefined;
    } catch (error) {
      return `${account.name}: ${error instanceof Error ? error.message : String(error)}`;
    }
  };

  // Every account is attempted before one failure is reported, so a refused deletion leaves no others behind.
  const cleanUp = async (origin: string, { casePassed }: { casePassed: boolean }) => {
    const failures: string[] = [];
    for (const account of [...live.values()].reverse()) {
      const failure = await cleanUpAccount(origin, { account, casePassed });
      if (failure) failures.push(failure);
    }
    if (failures.length > 0)
      throw new Error(`Cleanup left accounts on the deployment:\n${failures.join('\n')}`);
  };

  return { registry, cleanUp };
}
