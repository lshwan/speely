import { signUpOnPhone } from '../helpers/device-pair';
import { test } from '../helpers/phone-acceptance-test';
import { whilePhoneOffline } from '../helpers/phone-network';
import { keepImportDraft } from '../scenarios/imports';
import {
  editPeopleFromStaleScreens,
  keepManualDraft,
  sendOfflineRecordOnce,
} from '../scenarios/ledger';

// The installed app's own storage and outbox against the deployment, with a desktop browser as the second device:
// a record saved offline, the encrypted manual and import drafts, and the people on a record.

test('[P07] keeps a record saved while the phone is offline in its native outbox and sends it exactly once on reconnect, alongside what the browser recorded meanwhile', async ({
  onPhone,
  onWeb,
  phone,
  accounts,
}) => {
  const account = accounts.create('폰 오프라인 기록');
  await sendOfflineRecordOnce(await signUpOnPhone({ onPhone, onWeb }, account), {
    account,
    whileOffline: work => whilePhoneOffline(phone.adb, work),
  });
});

test('[P08] keeps an encrypted manual draft on the phone across a relaunch, and saves it once', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 수동 초안');
  await keepManualDraft(await signUpOnPhone({ onPhone, onWeb }, account), account);
});

test('[P09] edits who paid and who spent on the phone, and settles the same edit made from a stale screen on either side', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 사람 정보');
  await editPeopleFromStaleScreens(await signUpOnPhone({ onPhone, onWeb }, account), account);
});

test('[P10] keeps an encrypted import draft on the phone across a relaunch, resumes it, and deletes it on request', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 가져오기 초안');
  await keepImportDraft(await signUpOnPhone({ onPhone, onWeb }, account), account);
});
