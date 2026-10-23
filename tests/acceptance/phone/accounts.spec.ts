import { signUpOnPhone } from '../helpers/device-pair';
import { test } from '../helpers/phone-acceptance-test';
import { changePasswordEndingOtherSession } from '../scenarios/accounts';

// A password changed in the installed app against the deployment, with a desktop browser as the other session.

test("[P11] a password changed on the phone ends the browser's session, and only the new password signs either back in", async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 비밀번호 변경');
  await changePasswordEndingOtherSession(await signUpOnPhone({ onPhone, onWeb }, account), {
    account,
    accounts,
  });
});
