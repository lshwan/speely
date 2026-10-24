import { signInByApi } from '../helpers/account-api';
import { expect, test } from '../helpers/ios-acceptance-test';
import {
  merchantAmounts,
  savedGroupCategories,
  savedTransactions,
  signInStatus,
} from '../helpers/ios-saved-records';
import { newPassword } from '../helpers/synthetic-accounts';

// The iOS app built for the deployment, on the simulator: sign-up, the session cookie across relaunches, a
// password change and account deletion, each read back through the API.

test('[I01] signs up in the iOS app, saves a manual record and reads pasted card text through Jev, both kept after a relaunch', async ({
  onSimulator,
  accounts,
  target,
}) => {
  const account = accounts.create('iOS Tester');
  await onSimulator.runAppTest({ method: 'testAccountManualAndPastedText', account });

  const session = await signInByApi(target.origin, account);
  expect(merchantAmounts(await savedTransactions(session))).toEqual([
    'IOS TEST CAFE:6500',
    'IOSMODELCAFE:9000',
  ]);
});

test('[I02] keeps the iOS session through eight relaunches, each reading the record back from the deployment', async ({
  onSimulator,
  accounts,
  target,
}) => {
  const account = accounts.create('iOS Session Tester');
  await onSimulator.runAppTest({ method: 'testSessionRepeatedRestart', account });

  const session = await signInByApi(target.origin, account);
  const transactions = await savedTransactions(session);
  expect(merchantAmounts(transactions)).toEqual(['IOS SESSION CAFE:7300']);
  expect(transactions[0]?.ownerId).toBe(session.userId);
});

test('[I03] changes the password in the iOS app; after a relaunch only the new one signs in', async ({
  onSimulator,
  accounts,
  target,
}) => {
  const account = accounts.create('iOS Password Tester');
  const changed = accounts.passwordChanging(account, newPassword());
  await onSimulator.runAppTest({
    method: 'testPasswordChange',
    account,
    changedPassword: changed.password,
  });

  expect(await signInStatus(target.origin, account)).toBe(401);
  const session = await signInByApi(target.origin, changed);
  expect((await savedGroupCategories(session)).map(category => category.name)).toEqual([
    'PASSWORD SESSION',
  ]);
});

test('[I04] deletes the account from the iOS app with a record and a draft on it; the deployment then refuses its sign-in', async ({
  onSimulator,
  accounts,
  target,
}) => {
  const account = accounts.create('iOS Deletion Tester');
  await onSimulator.runAppTest({ method: 'testAccountDeletion', account });

  expect(await signInStatus(target.origin, account)).toBe(401);
  accounts.deleted(account);
});
