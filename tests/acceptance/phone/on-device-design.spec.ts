import { performance } from 'node:perf_hooks';
import { sampleAppMemoryDuring } from '../../device/helpers/app-memory';
import {
  deviceModelSizeBytes,
  installedModelSizeBytes,
  removeInstalledModel,
} from '../../device/helpers/device-model';
import { signUpOnPhone } from '../helpers/device-pair';
import { expect, test } from '../helpers/phone-acceptance-test';
import { designDiaryOnDevice } from '../scenarios/diary';

// The installed app downloads the whole design model from the deployment through its native download ticket, then
// designs the diary on the phone behind the deployment's Jev guard and review. Its own project runs it after every
// other phone case (playwright.acceptance-phone.config.ts): the download and generation take about 25 minutes.

// Measured at about 25 minutes over USB on the S24 (tests/device/on-device-design.spec.ts); half again for a
// download over the phone's own network.
const designTimeoutMs = 38 * 60 * 1000;
const caseSetupMarginMs = 7 * 60 * 1000;

test('[P16] downloads the design model from the deployment, designs the diary on the phone, and the saved design survives a relaunch and shows in the browser', async ({
  onPhone,
  onWeb,
  phone,
  accounts,
  target,
  traces,
}, testInfo) => {
  test.setTimeout(designTimeoutMs + caseSetupMarginMs);
  // The test phone's installed model is replaced: the app must download it from the deployment.
  await removeInstalledModel(phone.adb);
  await phone.relaunch();
  expect(await installedModelSizeBytes(phone.adb)).toBeUndefined();

  const account = accounts.create('폰 기기 디자인');
  const devices = await signUpOnPhone({ onPhone, onWeb }, account);
  const startedAtMs = performance.now();
  const appMemory = await sampleAppMemoryDuring(phone.adb, () =>
    designDiaryOnDevice(devices, {
      account,
      api: { origin: target.origin, traces },
      designTimeoutMs,
    }),
  );
  expect(await installedModelSizeBytes(phone.adb)).toBe(deviceModelSizeBytes);

  // Evidence, not thresholds: how long the download, generation and checks took, and the app's peak memory.
  await testInfo.attach('on-device-design-evidence', {
    contentType: 'application/json',
    body: JSON.stringify(
      { designedAndCheckedMs: Math.round(performance.now() - startedAtMs), appMemory },
      null,
      2,
    ),
  });
});
