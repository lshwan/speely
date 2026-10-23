import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _android, type AndroidDevice } from '@playwright/test';
import { connectDevice } from '../../../tests/device/helpers/app';
import { defaultAppApiPort } from '../../../tests/device/helpers/device-settings';
import { androidCurrentPage } from '../android/android-current-page';
import { screenDisplayId, speelyPackage } from '../android/physical-device';
import { foregroundPackage, screenElements, screenSize, shellInputText } from './android-readings';
import { launchSpeely, type PhoneFacts, type SessionAdb } from './android-phone-setup';
import {
  allowedForegroundPackages,
  inputEventArguments,
  type Orientation,
  type PhoneRequest,
  type ScreenFacts,
} from './phone-commands';
import type { PhoneDriver } from './phone-daemon';

const userRotationByOrientation: Readonly<Record<Orientation, string>> = Object.freeze({
  portrait: '0',
  landscape: '1',
  'reverse-portrait': '2',
  'reverse-landscape': '3',
});

const backgroundBeforeStopMs = 1000;

export type AdbPhoneDriver = PhoneDriver & { close: () => Promise<void> };

export type AdbPhoneDriverOptions = {
  adb: SessionAdb;
  facts: PhoneFacts;
  screensDirectory: string;
  serverPort: number;
};

function pause(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

/** The real phone over adb. No text from the agent reaches the phone's shell except `input text` limited to shell-safe ASCII. */
export async function createAdbPhoneDriver(
  options: AdbPhoneDriverOptions,
): Promise<AdbPhoneDriver> {
  const { adb, facts, screensDirectory, serverPort } = options;
  const shell = (...args: string[]) => adb.run('shell', ...args);
  const state: { device?: AndroidDevice } = {};

  async function webDevice(): Promise<AndroidDevice> {
    // WebView access over adb only: no Playwright driver apps are installed on the phone.
    state.device ??= await connectDevice(_android, adb.serial);
    return state.device;
  }

  async function displayArguments(): Promise<string[]> {
    const displayId = screenDisplayId((await shell('dumpsys', 'display')).stdout);
    return displayId === undefined ? [] : ['-d', displayId];
  }

  async function screenFacts(): Promise<ScreenFacts> {
    const size = screenSize((await shell('wm', 'size')).stdout);
    if (size === undefined) throw new Error('cannot read the screen size');
    return {
      foregroundPackage: foregroundPackage(
        (await shell('dumpsys', 'activity', 'activities')).stdout,
      ),
      heightPx: size.heightPx,
    };
  }

  async function screenshot(step: number): Promise<string> {
    const fileName = `${String(step).padStart(4, '0')}.png`;
    await writeFile(
      join(screensDirectory, fileName),
      await adb.runBinary('exec-out', 'screencap', '-p', ...(await displayArguments())),
    );
    return `saved screens/${fileName}`;
  }

  async function screenText(): Promise<string> {
    const dump = (await adb.run('exec-out', 'uiautomator', 'dump', '/dev/tty')).stdout;
    const elements = screenElements(dump, allowedForegroundPackages);
    return elements.length === 0 ? 'no Speely elements on screen' : elements.join('\n');
  }

  async function typeText(text: string): Promise<string> {
    const { foregroundPackage: front } = await screenFacts();
    if (front === speelyPackage) {
      const page = await androidCurrentPage(await webDevice(), () => shell('pidof', speelyPackage));
      await page.keyboard.insertText(text);
      return `typed ${text.length} characters`;
    }
    const plain = shellInputText(text);
    if (plain === undefined)
      throw new Error('outside Speely only letters, digits, spaces and . , @ _ - can be typed');
    await shell('input', 'text', plain);
    return `typed ${text.length} characters`;
  }

  async function relaunch(): Promise<string> {
    // Leave the app before stopping it, as a user would: a foreground force-stop can drop unflushed WebView cookies.
    await shell('input', 'keyevent', 'KEYCODE_HOME');
    await pause(backgroundBeforeStopMs);
    await shell('am', 'force-stop', speelyPackage);
    await launchSpeely(adb);
    return 'Speely restarted';
  }

  async function airplane(mode: 'on' | 'off'): Promise<string> {
    await shell('cmd', 'connectivity', 'airplane-mode', mode === 'on' ? 'enable' : 'disable');
    // The server is reached over USB, which airplane mode does not cut; the mapping goes with the radios.
    if (mode === 'on') await adb.run('reverse', '--remove', `tcp:${defaultAppApiPort}`);
    else await adb.run('reverse', `tcp:${defaultAppApiPort}`, `tcp:${serverPort}`);
    return `airplane mode ${mode}`;
  }

  async function fold(target: 'fold' | 'unfold'): Promise<string> {
    if (facts.fold.type === 'unsupported') return `unsupported: this phone cannot ${target}`;
    const stateId = target === 'fold' ? facts.fold.foldedId : facts.fold.unfoldedId;
    await shell('cmd', 'device_state', 'state', String(stateId));
    return target === 'fold' ? 'folded' : 'unfolded';
  }

  async function perform(request: PhoneRequest, step: number): Promise<string> {
    const input = inputEventArguments(request);
    if (input !== undefined) {
      await shell(...input);
      return request.action;
    }
    switch (request.action) {
      case 'screenshot':
        return screenshot(step);
      case 'ui':
        return screenText();
      case 'type':
        return typeText(request.text);
      case 'rotate':
        await shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
        await shell(
          'settings',
          'put',
          'system',
          'user_rotation',
          userRotationByOrientation[request.orientation],
        );
        return `rotated to ${request.orientation}`;
      case 'fold':
      case 'unfold':
        return fold(request.action);
      case 'airplane':
        return airplane(request.mode);
      case 'relaunch':
        return relaunch();
      case 'open':
        await launchSpeely(adb);
        return 'Speely in front';
      case 'wait':
        await pause(request.seconds * 1000);
        return `waited ${request.seconds} s`;
      case 'tap':
      case 'long-press':
      case 'swipe':
      case 'back':
      case 'home':
        throw new Error(`${request.action} has no input event`);
      default: {
        const unhandled: never = request;
        return unhandled;
      }
    }
  }

  return {
    screenFacts,
    perform,
    close: async () => {
      await state.device?.close();
    },
  };
}
