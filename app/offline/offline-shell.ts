import { Capacitor } from '@capacitor/core';

const shellWorkerPath = '/speely-sw.js';
const shellCachePrefix = 'speely-shell-';

/** The web keeps an offline shell; native shells bundle their own and drop any worker an older build left. */
export async function startOfflineShell(): Promise<void> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (Capacitor.isNativePlatform()) return removeShellWorker();

  await navigator.serviceWorker.register(shellWorkerPath, { updateViaCache: 'none' });
}

async function removeShellWorker(): Promise<void> {
  const servedByWorker = navigator.serviceWorker.controller !== null;
  const registrations = await navigator.serviceWorker.getRegistrations();

  await Promise.all(
    registrations.filter(registersShellWorker).map(registration => registration.unregister()),
  );

  for (const key of await caches.keys())
    if (key.startsWith(shellCachePrefix)) await caches.delete(key);

  // A reload that is still served by the worker must not reload again, or the app never settles.
  if (servedByWorker && !isReloadedPage()) location.reload();
}

function registersShellWorker(registration: ServiceWorkerRegistration): boolean {
  return [registration.installing, registration.waiting, registration.active].some(
    worker => worker !== null && new URL(worker.scriptURL).pathname === shellWorkerPath,
  );
}

function isReloadedPage(): boolean {
  const [navigation] = performance.getEntriesByType('navigation');
  return navigation !== undefined && 'type' in navigation && navigation.type === 'reload';
}
