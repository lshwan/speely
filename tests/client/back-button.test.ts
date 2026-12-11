import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

const native = vi.hoisted(() => ({
  platform: 'android',
  pressBack: undefined as (() => void) | undefined,
  remove: vi.fn(async () => {}),
  minimizeApp: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => native.platform } }));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_event: string, listener: () => void) => {
      native.pressBack = listener;
      return { remove: native.remove };
    },
    minimizeApp: native.minimizeApp,
  },
}));

import {
  closeInnerLayersFirst,
  createBackStack,
  watchAndroidBackButton,
} from '../../app/native/back-button';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function pressBack() {
  if (!native.pressBack) throw new Error('no Back listener was registered');
  native.pressBack();
}

afterEach(() => {
  native.platform = 'android';
  native.pressBack = undefined;
  native.remove.mockClear();
  native.minimizeApp.mockClear();
});

it('closes the innermost open layer first and backgrounds the app only when nothing is open', async () => {
  const stack = createBackStack();
  const stop = watchAndroidBackButton(stack);
  await flush();

  const closed: string[] = [];
  const closeSettingsSection = stack.push(() => closed.push('settings sub-screen'));
  const closeImportSheet = stack.push(() => closed.push('import sheet'));
  const closeIssuerPanel = stack.push(() => closed.push('issuer panel'));

  pressBack();
  closeIssuerPanel();
  pressBack();
  closeImportSheet();
  pressBack();
  closeSettingsSection();
  expect(closed).toEqual(['issuer panel', 'import sheet', 'settings sub-screen']);
  expect(native.minimizeApp).not.toHaveBeenCalled();

  pressBack();
  expect(native.minimizeApp).toHaveBeenCalledOnce();
  stop();
});

it('closes what a sheet opened inside it before the sheet, whatever order they registered in', async () => {
  const stack = createBackStack();
  const stop = watchAndroidBackButton(stack);
  await flush();

  const closed: string[] = [];
  const sheetChildren = createBackStack();
  const closeIssuerPanel = sheetChildren.push(() => closed.push('issuer panel'));
  stack.push(closeInnerLayersFirst(sheetChildren, () => closed.push('import sheet')));

  pressBack();
  closeIssuerPanel();
  pressBack();
  expect(closed).toEqual(['issuer panel', 'import sheet']);
  stop();
});

it('keeps a layer open on Back when its handler decides to stay', async () => {
  const stack = createBackStack();
  const stop = watchAndroidBackButton(stack);
  await flush();
  const stayOpen = vi.fn();
  stack.push(stayOpen);

  pressBack();
  pressBack();

  expect(stayOpen).toHaveBeenCalledTimes(2);
  expect(native.minimizeApp).not.toHaveBeenCalled();
  stop();
});

it('removes the native listener when stopped, even before it was added', async () => {
  const stack = createBackStack();
  watchAndroidBackButton(stack)();
  await flush();
  expect(native.remove).toHaveBeenCalledOnce();

  const stop = watchAndroidBackButton(stack);
  await flush();
  stop();
  expect(native.remove).toHaveBeenCalledTimes(2);
  pressBack();
  expect(native.minimizeApp).not.toHaveBeenCalled();
});

it('listens to nothing off Android', async () => {
  native.platform = 'ios';
  watchAndroidBackButton(createBackStack());
  await flush();
  expect(native.pressBack).toBeUndefined();
});

it('lets Capacitor hand Android Back to the app instead of finishing the Activity', async () => {
  const configSchema = z
    .object({
      plugins: z
        .object({ App: z.object({ disableBackButtonHandler: z.boolean() }).partial() })
        .partial(),
    })
    .partial();
  const config = configSchema.parse(JSON.parse(await readFile('capacitor.config.json', 'utf8')));
  expect(config.plugins?.App?.disableBackButtonHandler ?? false).toBe(false);
});
