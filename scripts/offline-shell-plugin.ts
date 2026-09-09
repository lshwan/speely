import {createHash} from 'node:crypto';
import type {Plugin} from 'vite';

// Only build output is eligible: never runtime URLs, API responses or models.
export function offlineShellPlugin():Plugin {
  return {name:'speely-offline-shell',apply:'build',enforce:'post',
    generateBundle(_options,bundle){
      const files=Object.keys(bundle).filter(name=>name==='index.html'||name.startsWith('assets/')).sort();
      if(!files.includes('index.html'))throw new Error('Offline shell requires index.html');
      const hash=createHash('sha256');
      for(const name of files){const item=bundle[name];hash.update(name);hash.update(item.type==='chunk'?item.code:item.source);}
      const urls=files.map(name=>'/'+name);
      const cache='speely-shell-'+hash.digest('hex').slice(0,24);
      this.emitFile({type:'asset',fileName:'speely-sw.js',source:`
const CACHE=${JSON.stringify(cache)};
const URLS=${JSON.stringify(urls)};
const ALLOWED=new Set(URLS);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const existed=await caches.has(CACHE),cache=await caches.open(CACHE);
  try{await cache.addAll(URLS);}catch(error){if(!existed)await caches.delete(CACHE);throw error;}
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
`});
    }};
}
