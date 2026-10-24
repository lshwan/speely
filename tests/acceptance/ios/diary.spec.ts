import { savedDashboards, signInByApi } from '../helpers/account-api';
import { expect, test } from '../helpers/ios-acceptance-test';
import { savedTransactions } from '../helpers/ios-saved-records';

// The diary design in the iOS app against the deployment.

test('[I18] keeps a diary design as an encrypted draft in the iOS app across a relaunch, then saves it to the deployment', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { account } = await onSimulator.runAppTest({
    method: 'testDesignDraftRestart',
    prepare: () => ({ account: accounts.create('iOS Design Draft Tester') }),
  });

  const session = await signInByApi({ origin: target.origin, traces }, account);
  const [dashboard, ...otherDashboards] = await savedDashboards(session);
  expect(otherDashboards).toEqual([]);
  expect(dashboard?.document).toMatchObject({ theme: 'peach', font: 'hand' });
  expect(await savedTransactions(session)).toEqual([]);
});
