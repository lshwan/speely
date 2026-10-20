import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only build output is eligible: never runtime URLs, API responses or models.
export function offlineShellPlugin(): Plugin {
  return {
    name: 'speely-offline-shell',
    apply: 'build',
    enforce: 'post',
    async writeBundle(options, bundle) {
      const files = Object.keys(bundle)
        .filter(name => name === 'index.html' || name.startsWith('assets/'))
        .sort();
      if (!files.includes('index.html')) throw new Error('Offline shell requires index.html');
      const root = resolve(options.dir ?? 'dist');

      const hash = createHash('sha256'),
        integrity: Record<string, string> = {};

      for (const name of files) {
        // Vite can finalize import references after generateBundle.
        const bytes = await readFile(resolve(root, name));

        hash.update(name);
        hash.update(bytes);

        integrity['/' + name] = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
      }

      const urls = files.map(name => '/' + name);
      const cache = 'speely-shell-' + hash.digest('hex').slice(0, 24);

      await writeFile(
        resolve(root, 'speely-sw.js'),
        `
const CACHE=${JSON.stringify(cache)};
const URLS=${JSON.stringify(urls)};
const INTEGRITY=${JSON.stringify(integrity)};
const ALLOWED=new Set(URLS);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const existed=await caches.has(CACHE),cache=await caches.open(CACHE);
  try{await cache.addAll(URLS.map(url=>new Request(url,{integrity:INTEGRITY[url],cache:'no-cache'})));}catch(error){if(!existed)await caches.delete(CACHE);throw error;}
})()));
// Let existing tabs finish with their current version before activation.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('speely-shell-')&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.search)return;
  const path=url.pathname==='/'?'/index.html':url.pathname;
  if(!ALLOWED.has(path))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    return (await cache.match(path))||fetch(request);
  })());
});
`,
      );
    },
  };
}
