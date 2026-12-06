import type { Locator, Page } from '@playwright/test';
import { tap, type PressOptions } from './app';
import type { PhoneSession } from './phone-session';

export type DeviceName = 'phone' | 'web';

/** One screen the suite drives: the installed app on the phone, or the web app in the Mac browser. */
export type Device = {
  name: DeviceName;
  page: () => Page;
  press: (target: Locator, options?: PressOptions) => Promise<void>;
  /** Start the app again: the phone relaunches the installed app, the web reloads the page. */
  restart: () => Promise<void>;
};

export function phoneDevice(phone: PhoneSession): Device {
  return {
    name: 'phone',
    page: () => phone.page(),
    press: (target, options) => tap(phone.adb, target, options),
    restart: async () => {
      await phone.relaunch();
    },
  };
}

export function webDevice(page: Page): Device {
  return {
    name: 'web',
    page: () => page,
    press: (target, options) => target.click({ timeout: options?.timeoutMs }),
    restart: async () => {
      await page.reload();
    },
  };
}

/** Each detailed flow runs once started on the phone and once started on the web. */
export const startingDevices: ReadonlyArray<DeviceName> = Object.freeze(['phone', 'web']);

/** The device a flow starts on, and the other one that must see its consequences. */
export function devicesFor(
  startedOn: DeviceName,
  { onPhone, onWeb }: { onPhone: Device; onWeb: Device },
): { actor: Device; observer: Device } {
  return startedOn === 'phone'
    ? { actor: onPhone, observer: onWeb }
    : { actor: onWeb, observer: onPhone };
}
