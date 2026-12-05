import {
  joinOwnersLedger,
  savedDashboards,
  signInByApi,
  signUpByApi,
} from '../helpers/account-api';
import { expect, test } from '../helpers/ios-acceptance-test';
import {
  merchantAmounts,
  savedGroupCategories,
  savedTransactions,
} from '../helpers/ios-saved-records';

// The iOS app's ledger against the deployment: an encrypted draft, duplicate review, a date the text left
// out, shared categories and the people on a record.

test('[I05] keeps an encrypted manual draft in the iOS app across a relaunch, and saves it once', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { account } = await onSimulator.runAppTest({
    method: 'testManualDraftRestart',
    prepare: () => ({ account: accounts.create('iOS Draft Tester') }),
  });

  const session = await signInByApi({ origin: target.origin, traces }, account);
  expect(merchantAmounts(await savedTransactions(session))).toEqual(['IOS DRAFT CAFE:9100']);
});

test('[I06] holds the same payment for review in the iOS app: linked as a duplicate it adds nothing, kept as separate it adds one', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { account } = await onSimulator.runAppTest({
    method: 'testDuplicatePaymentReview',
    prepare: () => ({ account: accounts.create('iOS Duplicate Tester') }),
  });

  const session = await signInByApi({ origin: target.origin, traces }, account);
  expect(merchantAmounts(await savedTransactions(session))).toEqual([
    'IOS DUP KIMBAP TWO:6000',
    'IOS DUP KIMBAP:6000',
  ]);
});

test('[I07] leaves a month-day of card text that is no calendar day for the user in the iOS app, and saves nothing until a date is given', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { account } = await onSimulator.runAppTest({
    method: 'testNativeMissingYear',
    prepare: () => ({ account: accounts.create('iOS Missing Year Tester') }),
  });

  const session = await signInByApi({ origin: target.origin, traces }, account);
  expect(await savedTransactions(session)).toEqual([]);
});

test('[I08] adds, renames, uses and archives a shared category in the iOS app; the record keeps it', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { account } = await onSimulator.runAppTest({
    method: 'testSharedCategories',
    prepare: () => ({ account: accounts.create('iOS Category Tester') }),
  });

  const session = await signInByApi({ origin: target.origin, traces }, account);
  const [category, ...otherCategories] = await savedGroupCategories(session);
  expect(otherCategories).toEqual([]);
  expect(category).toMatchObject({
    name: 'IOS SCHOOL',
    baseCategory: '식비',
    archived: true,
    revision: 3,
  });
  const transactions = await savedTransactions(session);
  expect(merchantAmounts(transactions)).toEqual(['IOS CATEGORY SHOP:6500']);
  expect(transactions[0]).toMatchObject({
    category: '식비',
    groupCategoryId: category?.id,
    classification: 'confirmed',
  });
});

test('[I09] sets who paid and who spent in the iOS app on a ledger shared with a partner, with a linked refund', async ({
  onSimulator,
  accounts,
  target,
  traces,
}) => {
  const { ownerSession, partnerSession } = await onSimulator.runAppTest({
    method: 'testTransactionPeople',
    prepare: async () => {
      const owner = accounts.create('iOS People Tester');
      const partner = accounts.create('iOS Partner');
      const owned = await signUpByApi({ origin: target.origin, traces }, owner);
      const joining = await signUpByApi({ origin: target.origin, traces }, partner);
      await joinOwnersLedger(owned, joining);
      return { account: owner, ownerSession: owned, partnerSession: joining };
    },
  });

  const transactions = await savedTransactions(ownerSession);
  expect(merchantAmounts(transactions)).toEqual([
    'IOS OTHER CARD:6000',
    'IOS PEOPLE CAFE:9000',
    'IOS PEOPLE REFUND:1000',
  ]);
  const byMerchant = new Map(transactions.map(transaction => [transaction.merchant, transaction]));
  const cafe = byMerchant.get('IOS PEOPLE CAFE');
  expect(cafe).toMatchObject({ kind: 'purchase', payerId: ownerSession.userId });
  expect(byMerchant.get('IOS OTHER CARD')).toMatchObject({
    kind: 'purchase',
    payerId: partnerSession.userId,
  });
  expect(byMerchant.get('IOS PEOPLE REFUND')).toMatchObject({
    kind: 'refund',
    refundOf: cafe?.id,
    payerId: ownerSession.userId,
  });
  for (const transaction of transactions)
    expect(transaction).toMatchObject({
      ownerId: ownerSession.userId,
      consumerId: ownerSession.userId,
      classification: 'confirmed',
    });

  // The last saved diary filter: card owner is the owner, every spender, this month.
  const [dashboard, ...otherDashboards] = await savedDashboards(ownerSession);
  expect(otherDashboards).toEqual([]);
  const totalWidget = dashboard?.document.widgets.find(widget => widget.kind === 'total');
  expect(totalWidget?.query).toMatchObject({
    payerId: ownerSession.userId,
    consumerId: null,
    ownerId: null,
    period: 'this-month',
  });
});
