import { signUpOnPhone } from '../helpers/device-pair';
import { test } from '../helpers/phone-acceptance-test';
import { relabelSharedCategory, togglePatternConsent } from '../scenarios/categories';

// Shared categories and the pattern-improvement consent set in the installed app against the deployment, with a
// desktop browser as the second device.

test('[P14] a shared category added, renamed, archived and restored on the phone relabels the list and the bars on both devices', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 공통 카테고리');
  await relabelSharedCategory(await signUpOnPhone({ onPhone, onWeb }, account), account);
});

test('[P15] turns the pattern-improvement consent on and off on the phone, and the choice holds across relaunches and in the browser', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  await togglePatternConsent(
    await signUpOnPhone({ onPhone, onWeb }, accounts.create('폰 패턴 동의')),
  );
});
