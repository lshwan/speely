import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { screenDisplayId, type RunAdb } from '../../../scripts/device/android/physical-device';

const execFileAsync = promisify(execFile);
const adbTimeoutMs = 60000;

export type DeviceAdb = {
  serial: string;
  run: RunAdb;
  runSync: (...args: string[]) => string;
  screenshot: () => Promise<Buffer>;
};

export async function listAdbDevices(adbPath: string): Promise<string> {
  return (await execFileAsync(adbPath, ['devices'], { timeout: adbTimeoutMs })).stdout;
}

export function deviceAdb(adbPath: string, serial: string): DeviceAdb {
  const run: RunAdb = async (...args) =>
    execFileAsync(adbPath, ['-s', serial, ...args], { timeout: adbTimeoutMs });
  return {
    serial,
    run,
    runSync: (...args) =>
      execFileSync(adbPath, ['-s', serial, ...args], { timeout: adbTimeoutMs, encoding: 'utf8' }),
    screenshot: async () => {
      // With several displays and no -d, screencap prints a warning instead of a PNG.
      const displayId = screenDisplayId((await run('shell', 'dumpsys', 'display')).stdout);
      const display = displayId === undefined ? [] : ['-d', displayId];
      return (
        await execFileAsync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p', ...display], {
          timeout: adbTimeoutMs,
          encoding: 'buffer',
          maxBuffer: 64 * 1024 * 1024,
        })
      ).stdout;
    },
  };
}

/** The serial global setup admitted; specs never pick a device themselves. */
export function admittedDeviceAdb(adbPath: string): DeviceAdb {
  const serial = process.env.SPEELY_PHYSICAL_SERIAL;
  if (!serial)
    throw new Error(
      'Run device specs through playwright.device.config.ts so global setup admits the phone first',
    );
  return deviceAdb(adbPath, serial);
}
