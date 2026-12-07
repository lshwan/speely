import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { shellCachePrefix, shellWorkerPath } from '../../app/offline/shell-worker-names';

export type ShellFile = { name: string; bytes: Uint8Array };

// Past this the shell document comes from the cache, so a stalled network cannot hold the app.
const shellDocumentNetworkTimeoutMs = 3000;

/** The build files the web worker precaches; fonts are left to load only on the screens that use them. */
export function shellFileNames(bundleNames: readonly string[]): string[] {
  return bundleNames
    .filter(name => name === 'index.html' || name.startsWith('assets/'))
    .filter(name => !name.endsWith('.woff2'))
    .sort();
}

// Only build output is eligible: never runtime URLs, API responses or models.
export function offlineShellPlugin(): Plugin {
  let nativeShell = false;

  return {
    name: 'speely-offline-shell',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      nativeShell = config.mode.startsWith('native');
    },
    async writeBundle(options, bundle) {
      const root = resolve(options.dir ?? 'dist');

      if (nativeShell) {
        await writeFile(resolve(root, '.' + shellWorkerPath), nativeShellWorker);
        return;
      }

      const names = shellFileNames(Object.keys(bundle));

      // Vite can finalize import references after generateBundle.
      const files = await Promise.all(
        names.map(async name => ({ name, bytes: await readFile(resolve(root, name)) })),
      );

      await writeFile(resolve(root, '.' + shellWorkerPath), renderShellWorker(files));
    },
  };
}

// Native shells serve their bundled files; an older build's worker would keep serving its own copy,
// and only this script runs early enough on the first launch after an update to stop it.
export const nativeShellWorker = `
const SHELL_PREFIX=${JSON.stringify(shellCachePrefix)};
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(SHELL_PREFIX))await caches.delete(key);
  await self.registration.unregister();
  const windows=await self.clients.matchAll({type:'window'});
  // A failed reload is harmless: the registration is gone, so the next launch loads the bundled shell.
  await Promise.all(windows.map(client=>client.navigate(client.url).catch(()=>undefined)));
})()));
`;

/** The service worker source that precaches one build's shell files. */
export function renderShellWorker(files: ReadonlyArray<ShellFile>): string {
  const sorted = [...files].sort((first, second) => (first.name < second.name ? -1 : 1));
  if (!sorted.some(file => file.name === 'index.html'))
    throw new Error('Offline shell requires index.html');

  const hash = createHash('sha256'),
    integrity: Record<string, string> = {};

  for (const file of sorted) {
    hash.update(file.name);
    hash.update(file.bytes);

    integrity['/' + file.name] =
      'sha256-' + createHash('sha256').update(file.bytes).digest('base64');
  }

  const urls = sorted.map(file => '/' + file.name);
  const cache = shellCachePrefix + hash.digest('hex').slice(0, 24);

  return `
const CACHE=${JSON.stringify(cache)};
const URLS=${JSON.stringify(urls)};
const INTEGRITY=${JSON.stringify(integrity)};
const SHELL_PREFIX=${JSON.stringify(shellCachePrefix)};
const DOCUMENT_TIMEOUT_MS=${shellDocumentNetworkTimeoutMs};
const ALLOWED=new Set(URLS);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const existed=await caches.has(CACHE),cache=await caches.open(CACHE);
  try{await cache.addAll(URLS.map(url=>new Request(url,{integrity:INTEGRITY[url],cache:'no-cache'})));}catch(error){if(!existed)await caches.delete(CACHE);throw error;}
})()));
// Let existing tabs finish with their current version before activation.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(SHELL_PREFIX)&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
})()));
// The document is network-first so a deploy runs on the next load; this worker may predate it.
async function shellDocument(request){
  let timer;
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(undefined),DOCUMENT_TIMEOUT_MS);});
  const network=fetch(request).catch(()=>undefined);
  const response=await Promise.race([network,timeout]);
  clearTimeout(timer);
  if(response&&response.ok)return response;
  const cached=await (await caches.open(CACHE)).match('/index.html');
  if(cached)return cached;
  // With nothing cached, a slow network is still the only way to load the app.
  return response||(await network)||Response.error();
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.search)return;
  const path=url.pathname==='/'?'/index.html':url.pathname;
  if(!ALLOWED.has(path))return;
  if(path==='/index.html'){event.respondWith(shellDocument(request));return;}
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    return (await cache.match(path))||fetch(request);
  })());
});
`;
}
