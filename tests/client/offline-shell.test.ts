import { afterEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ isNative: false }));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.isNative } }));

import { startOfflineShell } from '../../app/offline/offline-shell';

const origin = 'https://localhost';

function registrationFor(scriptPath: string) {
  return {
    installing: null,
    waiting: null,
    active: { scriptURL: origin + scriptPath },
    unregister: vi.fn(async () => true),
  };
}

/** A secure page with a service-worker container, shell caches and the given navigation type. */
function stubPage(options: { controlled: boolean; navigationType: 'navigate' | 'reload' }) {
  const shell = registrationFor('/speely-sw.js');
  const other = registrationFor('/other-sw.js');
  const cacheNames = new Set(['speely-shell-old', 'speely-shell-older', 'unrelated-cache']);
  const serviceWorker = {
    controller: options.controlled ? {} : null,
    register: vi.fn(async () => shell),
    getRegistrations: async () => [shell, other],
  };
  const reload = vi.fn();

  vi.stubGlobal('navigator', { serviceWorker });
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('performance', {
    getEntriesByType: () => [{ type: options.navigationType }],
  });
  vi.stubGlobal('caches', {
    keys: async () => [...cacheNames],
    delete: async (name: string) => cacheNames.delete(name),
  });

  return { shell, other, cacheNames, serviceWorker, reload };
}

afterEach(() => {
  vi.unstubAllGlobals();
  native.isNative = false;
});

it('registers the offline shell on the web without the HTTP cache', async () => {
  const page = stubPage({ controlled: false, navigationType: 'navigate' });

  await startOfflineShell();

  expect(page.serviceWorker.register).toHaveBeenCalledWith('/speely-sw.js', {
    updateViaCache: 'none',
  });
  expect(page.shell.unregister).not.toHaveBeenCalled();
});

it('in the native shell removes an old shell worker and reloads into the bundled build', async () => {
  native.isNative = true;
  const page = stubPage({ controlled: true, navigationType: 'navigate' });

  await startOfflineShell();

  expect(page.serviceWorker.register).not.toHaveBeenCalled();
  expect(page.shell.unregister).toHaveBeenCalled();
  expect(page.other.unregister).not.toHaveBeenCalled();
  expect([...page.cacheNames]).toEqual(['unrelated-cache']);
  expect(page.reload).toHaveBeenCalledTimes(1);
});

it('in the native shell does not reload a page that no worker served', async () => {
  native.isNative = true;
  const page = stubPage({ controlled: false, navigationType: 'navigate' });

  await startOfflineShell();

  expect(page.shell.unregister).toHaveBeenCalled();
  expect(page.reload).not.toHaveBeenCalled();
});

it('in the native shell does not reload again after its own reload', async () => {
  native.isNative = true;
  const page = stubPage({ controlled: true, navigationType: 'reload' });

  await startOfflineShell();

  expect(page.shell.unregister).toHaveBeenCalled();
  expect(page.reload).not.toHaveBeenCalled();
});
