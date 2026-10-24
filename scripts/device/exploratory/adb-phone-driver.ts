import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _android, type AndroidDevice } from '@playwright/test';
import { deviceAdb } from '../../../tests/device/helpers/adb';
import { connectDevice, stopApp } from '../../../tests/device/helpers/app';
import { defaultAppApiPort } from '../../../tests/device/helpers/device-settings';
import { androidCurrentPage } from '../android/android-current-page';
import { screenDisplayId, speelyPackage } from '../android/physical-device';
import {
  foregroundPackage,
  screenElements,
  screenLabels,
  screenSize,
  shellInputText,
  visibleWindows,
} from './android-readings';
import {
  launchSpeely,
  phoneScreenshotPath,
  type PhoneFacts,
  type PhoneRoute,
  type SessionAdb,
} from './android-phone-setup';
import {
  allowedForegroundPackages,
  inputEventArguments,
  ScreenCoveredError,
  windowsBlockingCapture,
  type Orientation,
  type PhoneRequest,
  type ScreenFacts,
} from './phone-commands';
import { filePickerPackages, judgePickerScreen } from './file-picker-labels';
import type { PhoneDriver, SpeelyFields } from './phone-daemon';

const userRotationByOrientation: Readonly<Record<Orientation, string>> = Object.freeze({
  portrait: '0',
  landscape: '1',
  'reverse-portrait': '2',
  'reverse-landscape': '3',
});

/** Whether Speely's WebView accepted a copy that replaces the owner's clipboard; Android gives no way to read it back. */
export type ClipboardOutcome = 'overwritten' | 'not-confirmed';

export type AdbPhoneDriver = PhoneDriver & {
  overwriteClipboard: () => Promise<ClipboardOutcome>;
  close: () => Promise<void>;
};

export type AdbPhoneDriverOptions = {
  adb: SessionAdb;
  facts: PhoneFacts;
  screensDirectory: string;
  route: PhoneRoute;
  /** The session keyboard's package: its window may be on screen during a screenshot. */
  keyboardPackage: string;
  /** The session's fixture files: the only file names the system picker may show. */
  fixtureNames: ReadonlySet<string>;
  /** Milliseconds on a monotonic clock; tests pass their own. */
  now?: () => number;
};

const clipboardScratchId = 'speely-session-clipboard';

const captureBracketMarker = '--speely-capture-bracket--';

// Android's shortest toast: two window reads closer together than this cannot both miss one shown at capture.
const shortestToastMs = 2000;

function pause(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

// The input types that hold typed text; a checkbox's or a date's value is not something the agent typed.
const textFieldTypes: ReadonlyArray<string> = Object.freeze([
  'text',
  'email',
  'search',
  'tel',
  'url',
]);

/** The real phone over adb. No text from the agent reaches the phone's shell except `input text` limited to shell-safe ASCII. */
export async function createAdbPhoneDriver(
  options: AdbPhoneDriverOptions,
): Promise<AdbPhoneDriver> {
  const { adb, facts, screensDirectory, route, now = () => performance.now() } = options;
  const shell = (...args: string[]) => adb.run('shell', ...args);
  const capturePackages: ReadonlySet<string> = new Set([
    ...allowedForegroundPackages,
    options.keyboardPackage,
  ]);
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

  async function blockingWindows(): Promise<string[]> {
    return windowsBlockingCapture(
      visibleWindows((await shell('dumpsys', 'window', 'windows')).stdout),
      capturePackages,
    );
  }

  async function uiDump(): Promise<string> {
    return (await adb.run('exec-out', 'uiautomator', 'dump', '/dev/tty')).stdout;
  }

  /** The picker browses the phone's real storage: anything but positive proof of the session's folder blocks capture. */
  function pickerBlocking(dump: string): string[] {
    const screen = judgePickerScreen(dump, options.fixtureNames);
    switch (screen.type) {
      case 'session-folder':
        return [];
      case 'unreadable':
        return ["the file picker's labels could not be read"];
      case 'not-session-folder':
        return ["the file picker does not show the session's folder"];
      case 'outside-session-folder':
        // A count only: the labels themselves may be the owner's file names or account.
        return [
          `the file picker shows ${screen.unknownLabelCount} labels outside the session's folder`,
        ];
      default: {
        const unhandled: never = screen;
        return unhandled;
      }
    }
  }

  async function screenFacts(): Promise<ScreenFacts> {
    const size = screenSize((await shell('wm', 'size')).stdout);
    if (size === undefined) throw new Error('cannot read the screen size');
    const front = foregroundPackage((await shell('dumpsys', 'activity', 'activities')).stdout);
    const pickerInFront = front !== undefined && filePickerPackages.has(front);
    return {
      foregroundPackage: front,
      heightPx: size.heightPx,
      blockingWindows: [
        ...(await blockingWindows()),
        ...(pickerInFront ? pickerBlocking(await uiDump()) : []),
      ],
    };
  }

  async function speelyPage() {
    return androidCurrentPage(await webDevice(), () => shell('pidof', speelyPackage));
  }

  /** Copies a single space from Speely's WebView, so a paste or a clipboard preview shows nothing of the owner's. */
  async function overwriteClipboard(): Promise<ClipboardOutcome> {
    const page = await speelyPage();
    await page.evaluate(id => {
      const area = document.createElement('textarea');
      area.id = id;
      area.value = ' ';
      document.body.append(area);
      area.focus();
      area.select();
    }, clipboardScratchId);
    // A key press from Playwright counts as a user gesture, which the copy command requires.
    await page.keyboard.press('Control+KeyC');
    const copied = await page.evaluate(id => {
      const area = document.getElementById(id);
      if (!(area instanceof HTMLTextAreaElement)) return false;
      area.select();
      const accepted = document.execCommand('copy');
      area.remove();
      return accepted;
    }, clipboardScratchId);
    return copied ? 'overwritten' : 'not-confirmed';
  }

  /**
   * Reads the windows, captures to a file on the phone and reads the windows again in one shell, so nothing
   * crosses USB between the reads; returns what blocked the capture, empty when both reads were clean.
   */
  async function bracketedCapture(): Promise<string[]> {
    const display = await displayArguments();
    const startedMs = now();
    const output = (
      await shell(
        [
          'dumpsys window windows',
          `echo ${captureBracketMarker}`,
          `screencap -p ${[...display, phoneScreenshotPath].join(' ')}`,
          `echo ${captureBracketMarker}`,
          'dumpsys window windows',
        ].join(' && '),
      )
    ).stdout;
    const bracketMs = now() - startedMs;
    const [before, , after, ...rest] = output.split(captureBracketMarker);
    if (before === undefined || after === undefined || rest.length > 0)
      return ['the capture bracket was unreadable'];
    const windowsBefore = visibleWindows(before);
    const windowsAfter = visibleWindows(after);
    const blocking = [
      ...windowsBlockingCapture(windowsBefore, capturePackages),
      ...windowsBlockingCapture(windowsAfter, capturePackages),
    ];
    if (bracketMs > shortestToastMs)
      return [...blocking, `the capture took ${Math.round(bracketMs)} ms`];
    if (blocking.length > 0) return blocking;
    const pickerVisible = [...windowsBefore, ...windowsAfter].some(
      window => window.packageName !== undefined && filePickerPackages.has(window.packageName),
    );
    // Read after the capture and before the image leaves the phone.
    return pickerVisible ? pickerBlocking(await uiDump()) : [];
  }

  async function screenshot(step: number): Promise<string> {
    const fileName = `${String(step).padStart(4, '0')}.png`;
    try {
      const blocking = await bracketedCapture();
      if (blocking.length > 0) throw new ScreenCoveredError(blocking);
      const image = await adb.runBinary('exec-out', 'cat', phoneScreenshotPath);
      await writeFile(join(screensDirectory, fileName), image);
      return `saved screens/${fileName}`;
    } finally {
      await shell('rm', '-f', phoneScreenshotPath);
    }
  }

  async function screenText(): Promise<string> {
    const dump = await uiDump();
    const pickerShown = screenLabels(dump, filePickerPackages).length > 0;
    const blocking = pickerShown ? pickerBlocking(dump) : [];
    if (blocking.length > 0) throw new ScreenCoveredError(blocking);
    const elements = screenElements(dump, allowedForegroundPackages);
    return elements.length === 0 ? 'no Speely elements on screen' : elements.join('\n');
  }

  async function typeText(text: string): Promise<string> {
    const { foregroundPackage: front } = await screenFacts();
    if (front === speelyPackage) {
      const page = await speelyPage();
      await page.keyboard.insertText(text);
      return `typed ${text.length} characters`;
    }
    const plain = shellInputText(text);
    if (plain === undefined)
      throw new Error('outside Speely only letters, digits, spaces and . , @ _ - can be typed');
    await shell('input', 'text', plain);
    return `typed ${text.length} characters`;
  }

  /** Every text field on Speely's page, password fields left out; refused unless Speely is in front. */
  async function readSpeelyFields(): Promise<SpeelyFields> {
    const { foregroundPackage } = await screenFacts();
    if (foregroundPackage !== speelyPackage) return { type: 'not-in-front' };
    const texts = await (
      await speelyPage()
    ).evaluate(types => {
      return [...document.querySelectorAll('input, textarea')].flatMap(field => {
        if (field instanceof HTMLTextAreaElement) return [field.value];
        return field instanceof HTMLInputElement && types.includes(field.type) ? [field.value] : [];
      });
    }, textFieldTypes);
    return { type: 'read', texts };
  }

  /** Selects one field's text and deletes it as a key press, so the app's own input handlers see it. */
  async function clearSpeelyField(index: number): Promise<void> {
    const page = await speelyPage();
    const found = await page.evaluate(
      ({ types, wanted }) => {
        const fields = [...document.querySelectorAll('input, textarea')].filter(
          field =>
            field instanceof HTMLTextAreaElement ||
            (field instanceof HTMLInputElement && types.includes(field.type)),
        );
        const field = fields[wanted];
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement))
          return false;
        field.focus();
        field.select();
        return true;
      },
      { types: textFieldTypes, wanted: index },
    );
    if (!found) throw new Error('the field to clear is no longer on the page');
    await page.keyboard.press('Backspace');
  }

  async function relaunch(): Promise<string> {
    await stopApp(deviceAdb(adb.adbPath, adb.serial));
    await launchSpeely(adb);
    return 'Speely restarted';
  }

  async function airplane(mode: 'on' | 'off'): Promise<string> {
    await shell('cmd', 'connectivity', 'airplane-mode', mode === 'on' ? 'enable' : 'disable');
    if (route.type === 'built-in-origin') return `airplane mode ${mode}`;
    // The server is reached over USB, which airplane mode does not cut; the mapping goes with the radios.
    if (mode === 'on') await adb.run('reverse', '--remove', `tcp:${defaultAppApiPort}`);
    else await adb.run('reverse', `tcp:${defaultAppApiPort}`, `tcp:${route.serverPort}`);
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
    readSpeelyFields,
    clearSpeelyField,
    overwriteClipboard,
    close: async () => {
      await state.device?.close();
    },
  };
}
