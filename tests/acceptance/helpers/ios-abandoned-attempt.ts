import type { SyntheticAccount } from '../../device/helpers/account-screens';
import type { AccountRegistry } from './synthetic-accounts';

type SignInStatus = (credentials: Pick<SyntheticAccount, 'email' | 'password'>) => Promise<number>;

/**
 * After a stalled attempt, forgets its account when the deployment refuses every password it may have:
 * the XCUITest stalled before signing it up, or after deleting it, and cleanup could never sign in.
 */
export async function settleAbandonedAccount(
  { account, changedPassword }: { account: SyntheticAccount; changedPassword?: string },
  {
    accounts,
    signInStatus,
  }: { accounts: Pick<AccountRegistry, 'deleted'>; signInStatus: SignInStatus },
): Promise<void> {
  const passwords =
    changedPassword === undefined ? [account.password] : [account.password, changedPassword];
  for (const password of passwords)
    if ((await signInStatus({ email: account.email, password })) !== 401) return;
  accounts.deleted(account);
}
