import { expect } from '@playwright/test';
import type { DeviceAdb } from '../../device/helpers/adb';

// The phone goes offline the way a user's does: airplane mode drops every network, the app's open native
// connections with it. adb stays up only over USB, so a phone attached over Wi-Fi is refused.

const networkChangeTimeoutMs = 30000;
const noDefaultNetwork = /Active default network: none/;
const networkSerial = /:\d+$|_adb-tls-connect/;

async function hasDefaultNetwork(adb: DeviceAdb): Promise<boolean> {
  return !noDefaultNetwork.test((await adb.run('shell', 'dumpsys', 'connectivity')).stdout);
}

async function setAirplaneMode(adb: DeviceAdb, mode: 'enable' | 'disable'): Promise<void> {
  await adb.run('shell', 'cmd', 'connectivity', 'airplane-mode', mode);
  await expect
    .poll(() => hasDefaultNetwork(adb), {
      message: `the phone's network after airplane mode ${mode}`,
      timeout: networkChangeTimeoutMs,
    })
    .toBe(mode === 'disable');
}

/** Run the work with the phone in airplane mode, then bring its network back and wait until it is up. */
export async function whilePhoneOffline(adb: DeviceAdb, work: () => Promise<void>): Promise<void> {
  if (networkSerial.test(adb.serial))
    throw new Error('Airplane mode would cut adb to a phone attached over Wi-Fi; attach it by USB');
  const airplaneMode = (await adb.run('shell', 'settings', 'get', 'global', 'airplane_mode_on'))
    .stdout;
  if (airplaneMode.trim() !== '0') throw new Error('The phone is already in airplane mode');
  try {
    await setAirplaneMode(adb, 'enable');
    await work();
  } finally {
    await setAirplaneMode(adb, 'disable');
  }
}
