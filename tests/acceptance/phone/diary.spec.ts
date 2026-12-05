import { signUp } from '../../device/helpers/account-screens';
import { signUpOnPhone } from '../helpers/device-pair';
import { test } from '../helpers/phone-acceptance-test';
import { answerPersonQuestion, answerSpendingQuestion, keepDesignDraft } from '../scenarios/diary';

// The diary in the installed app against the deployment: the encrypted design draft, and the ledger chat
// through the deployment's real Jev.

test('[P12] keeps an encrypted design draft on the phone across a relaunch, restores it, and clears it once saved', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 디자인 초안');
  await keepDesignDraft(await signUpOnPhone({ onPhone, onWeb }, account), account);
});

test("[P13] answers a spending question on the phone through Jev with the ledger's exact total, and the answer saved to the diary survives a relaunch", async ({
  onPhone,
  accounts,
}) => {
  await signUp(onPhone, accounts.create('폰 소비 이야기'));
  await answerSpendingQuestion(onPhone);
});

test("[P19] answers a question about what a partner in a shared ledger spent on the phone through Jev with the ledger's exact total for that person, and the answer saved to the diary survives a relaunch", async ({
  onPhone,
  accounts,
  target,
  traces,
}) => {
  const owner = accounts.create('폰 사람 이야기 주인');
  await signUp(onPhone, owner);
  await answerPersonQuestion(onPhone, {
    owner,
    partner: accounts.create('짝꿍 하늘'),
    api: { origin: target.origin, traces },
  });
});
