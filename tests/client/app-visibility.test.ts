import { afterEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  isNative: false,
  sendState: undefined as ((state: { isActive: boolean }) => void) | undefined,
  remove: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.isNative } }));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_event: string, listener: (state: { isActive: boolean }) => void) => {
      native.sendState = listener;
      return { remove: native.remove };
    },
    getState: async () => ({ isActive: true }),
  },
}));

import { watchAppActivity, watchAppVisibility } from '../../app/native/app-visibility';

class FakeDocument extends EventTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';

  show(state: 'visible' | 'hidden') {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  native.isNative = false;
  native.sendState = undefined;
  native.remove.mockClear();
});

it('follows tab visibility on the web and stops listening when stopped', () => {
  const fakeDocument = new FakeDocument();
  vi.stubGlobal('document', fakeDocument);

  const receive = vi.fn();
  const stop = watchAppVisibility(receive);

  expect(receive).toHaveBeenLastCalledWith(true);
  fakeDocument.show('hidden');
  expect(receive).toHaveBeenLastCalledWith(false);
  fakeDocument.show('visible');
  expect(receive).toHaveBeenLastCalledWith(true);

  stop();
  fakeDocument.show('hidden');
  expect(receive).toHaveBeenLastCalledWith(true);
});

it('counts the native shell visible only while its Activity is in the foreground', async () => {
  native.isNative = true;
  const fakeDocument = new FakeDocument();
  vi.stubGlobal('document', fakeDocument);

  const receive = vi.fn();
  const stop = watchAppVisibility(receive);

  expect(receive).toHaveBeenLastCalledWith(false);
  await flush();
  expect(receive).toHaveBeenLastCalledWith(true);

  native.sendState?.({ isActive: false });
  expect(receive).toHaveBeenLastCalledWith(false);
  fakeDocument.show('visible');
  expect(receive).toHaveBeenLastCalledWith(false);
  native.sendState?.({ isActive: true });
  expect(receive).toHaveBeenLastCalledWith(true);

  stop();
  expect(native.remove).toHaveBeenCalledOnce();
});

it('reports the native Activity state for readers that need the app in the foreground', async () => {
  const receive = vi.fn();
  const failed = vi.fn();
  const stop = watchAppActivity(receive, failed);

  expect(receive).toHaveBeenLastCalledWith(false);
  await flush();
  expect(receive).toHaveBeenLastCalledWith(true);

  native.sendState?.({ isActive: false });
  expect(receive).toHaveBeenLastCalledWith(false);

  stop();
  expect(native.remove).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
});
