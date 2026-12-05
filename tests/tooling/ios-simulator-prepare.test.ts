import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeSimctl = vi.hoisted(() => ({
  calls: new Array<string[]>(),
  state: 'Shutdown',
  screenshot: (): Buffer => {
    throw new Error('no screenshot scripted');
  },
}));

type ExecFileCallback = (error: Error | null, output?: { stdout: unknown; stderr: string }) => void;

const isExecFileCallback = (value: unknown): value is ExecFileCallback =>
  typeof value === 'function';

vi.mock('node:child_process', () => ({
  execFile: (...execFileArgs: unknown[]) => {
    const callback = execFileArgs.at(-1);
    const args = execFileArgs[1];
    if (!isExecFileCallback(callback) || !Array.isArray(args))
      throw new Error('execFile called without arguments and a callback');
    const simctlArgs = args.slice(1).map(String);
    fakeSimctl.calls.push(simctlArgs);
    try {
      callback(null, { stdout: answerSimctl(simctlArgs), stderr: '' });
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  },
}));

import { prepareSuiteSimulator, suiteSimulators } from '../../scripts/device/ios/ios-simulator';

const simulatorName = 'Speely_iOS_Synthetic';

const simulator = {
  name: simulatorName,
  deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16',
};

const simulatorUdid = 'SYNTHETIC-UDID';

function answerSimctl(args: readonly string[]): unknown {
  switch (args[0]) {
    case 'list':
      return JSON.stringify({
        devices: {
          'com.apple.CoreSimulator.SimRuntime.iOS-18-3': [
            { name: simulatorName, udid: simulatorUdid, state: fakeSimctl.state },
          ],
        },
      });
    case 'boot':
      fakeSimctl.state = 'Booted';
      return '';
    case 'shutdown':
      fakeSimctl.state = 'Shutdown';
      return '';
    case 'io':
      return fakeSimctl.screenshot();
    default:
      return '';
  }
}

/** A 32-bit top-down BMP of one flat colour, as `simctl io screenshot --type=bmp` writes it. */
function flatScreenshot(channel: number): Buffer {
  const pixelOffset = 14 + 124;
  const width = 8;
  const height = 8;
  const bitmap = Buffer.alloc(pixelOffset + width * height * 4, channel);
  bitmap.write('BM', 0, 'latin1');
  bitmap.writeUInt32LE(pixelOffset, 10);
  bitmap.writeInt32LE(width, 18);
  bitmap.writeInt32LE(-height, 22);
  bitmap.writeUInt16LE(32, 28);
  return bitmap;
}

/** The simctl verbs called after the first boot, in order. */
function callsAfterBoot(): string[] {
  const bootIndex = fakeSimctl.calls.findIndex(args => args[0] === 'boot');
  return fakeSimctl.calls.slice(bootIndex + 1).map(args => args[0] ?? '');
}

describe('preparing the suite simulator', () => {
  beforeEach(() => {
    fakeSimctl.calls = [];
    fakeSimctl.state = 'Shutdown';
  });

  it('creates a missing iPad suite simulator as the 13-inch iPad', async () => {
    const screens = [flatScreenshot(200), flatScreenshot(0), flatScreenshot(200)];
    fakeSimctl.screenshot = () => screens.shift() ?? flatScreenshot(200);

    await prepareSuiteSimulator(suiteSimulators.ipad);

    expect(fakeSimctl.calls).toContainEqual([
      'create',
      'Speely_iOS_Suite_iPad',
      'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB',
      'com.apple.CoreSimulator.SimRuntime.iOS-18-3',
    ]);
  });

  it('erases and shuts the simulator down when watching for the boot screen fails', async () => {
    fakeSimctl.screenshot = () => {
      throw new Error('screenshot failed');
    };

    await expect(prepareSuiteSimulator(simulator)).rejects.toThrow('screenshot failed');

    expect(callsAfterBoot().slice(-3)).toEqual(['list', 'shutdown', 'erase']);
    expect(fakeSimctl.state).toBe('Shutdown');
  });

  it('erases and shuts the simulator down when the run is interrupted mid-wait', async () => {
    const interrupted = new AbortController();
    fakeSimctl.screenshot = () => {
      interrupted.abort();
      return flatScreenshot(200);
    };

    await expect(prepareSuiteSimulator(simulator, interrupted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });

    expect(callsAfterBoot().slice(-3)).toEqual(['list', 'shutdown', 'erase']);
    expect(fakeSimctl.state).toBe('Shutdown');
  });

  it('leaves a simulator booted once its boot screen has come and gone', async () => {
    const screens = [flatScreenshot(200), flatScreenshot(0), flatScreenshot(200)];
    fakeSimctl.screenshot = () => screens.shift() ?? flatScreenshot(200);

    await expect(prepareSuiteSimulator(simulator)).resolves.toMatchObject({
      name: simulatorName,
      udid: simulatorUdid,
    });

    expect(callsAfterBoot()).not.toContain('erase');
    expect(fakeSimctl.state).toBe('Booted');
  });

  it('turns Password AutoFill off once booted, before any test opens a keyboard', async () => {
    const screens = [flatScreenshot(200), flatScreenshot(0), flatScreenshot(200)];
    fakeSimctl.screenshot = () => screens.shift() ?? flatScreenshot(200);

    await prepareSuiteSimulator(simulator);

    const autoFillOff = fakeSimctl.calls.findIndex(
      args =>
        args.join(' ') ===
        `spawn ${simulatorUdid} defaults write com.apple.WebUI AutoFillPasswords -bool false`,
    );
    const bootFinished = fakeSimctl.calls.findIndex(args => args[0] === 'bootstatus');
    const firstScreenshot = fakeSimctl.calls.findIndex(args => args[0] === 'io');
    expect(bootFinished).toBeGreaterThan(-1);
    expect(autoFillOff).toBeGreaterThan(bootFinished);
    expect(autoFillOff).toBeLessThan(firstScreenshot);
  });

  it('turns contact and card AutoFill off only for the form AutoFill experiment', async () => {
    const screens = [flatScreenshot(200), flatScreenshot(0), flatScreenshot(200)];
    fakeSimctl.screenshot = () => screens.shift() ?? flatScreenshot(200);
    const contactAutoFillOff = `spawn ${simulatorUdid} defaults write com.apple.WebUI AutoFillFromAddressBook -bool false`;
    const cardAutoFillOff = `spawn ${simulatorUdid} defaults write com.apple.WebUI AutoFillCreditCardData -bool false`;

    await prepareSuiteSimulator(simulator);
    const quietCalls = fakeSimctl.calls.map(args => args.join(' '));
    fakeSimctl.calls = [];
    fakeSimctl.state = 'Shutdown';
    screens.push(flatScreenshot(200), flatScreenshot(0), flatScreenshot(200));
    await prepareSuiteSimulator(simulator, undefined, 'quiet-without-form-autofill');
    const experimentCalls = fakeSimctl.calls.map(args => args.join(' '));

    expect(quietCalls).not.toContain(contactAutoFillOff);
    expect(experimentCalls).toEqual(expect.arrayContaining([contactAutoFillOff, cardAutoFillOff]));
    expect(experimentCalls.indexOf(contactAutoFillOff)).toBeLessThan(
      experimentCalls.findIndex(call => call.startsWith('io ')),
    );
  });
});
