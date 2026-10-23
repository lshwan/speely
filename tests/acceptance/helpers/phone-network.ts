import { expect } from '@playwright/test';
import type { DeviceAdb } from '../../device/helpers/adb';

// The phone goes offline the way a user's does: airplane mode drops every network, the app's open native
// connections with it. adb stays up only over USB, so a phone attached over Wi-Fi is refused.

const networkChangeTimeoutMs = 30000;
const noDefaultNetwork = /Active default network: none/;
const networkSerial = /:\d+$|_adb-tls-connect/;

/** The test phone's network, which the suite may take offline and always brings back. */
export type PhoneNetwork = {
  /** Run the work with the phone in airplane mode, then bring its network back and wait until it is up. */
  whileOffline: (work: () => Promise<void>) => Promise<void>;
  /** Turn airplane mode off if the suite turned it on; the fixtures call it after every case. */
  restore: () => Promise<void>;
};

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

export function phoneNetwork(adb: DeviceAdb): PhoneNetwork {
  // Set before airplane mode is asked for, so a case cut off mid-way still has it turned off in teardown.
  let turnedOffline = false;

  const restore = async () => {
    if (!turnedOffline) return;
    await setAirplaneMode(adb, 'disable');
    turnedOffline = false;
  };

  const whileOffline = async (work: () => Promise<void>) => {
    if (networkSerial.test(adb.serial))
      throw new Error(
        'Airplane mode would cut adb to a phone attached over Wi-Fi; attach it by USB',
      );
    const airplaneMode = (await adb.run('shell', 'settings', 'get', 'global', 'airplane_mode_on'))
      .stdout;
    if (airplaneMode.trim() !== '0') throw new Error('The phone is already in airplane mode');
    turnedOffline = true;
    try {
      await setAirplaneMode(adb, 'enable');
      await work();
    } catch (error) {
      // The work's failure is the one to report; the fixture's teardown tries the restore again.
      await restore().catch(() => undefined);
      throw error;
    }
    await restore();
  };

  return { whileOffline, restore };
}
