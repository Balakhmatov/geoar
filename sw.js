/* PullUp! offline shell and bounded runtime map cache. No private API caching. */
const VERSION='geoar-offline-v2';
const SHELL=VERSION+'-shell-v23',MAP=VERSION+'-map',PUBLIC=VERSION+'-public';
const ROOT=new URL('./',self.registration.scope).href;
const CDN='https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/';
const MAX_MAP=700;
const STATIC=['manifest.webmanifest','favicon.svg','apple-touch-icon.png','icon-192.png','icon-512.png','LaunchCat.png','map-mascot.png'];
function routeKind(req){
 if(req.method!=='GET')return '';
 const u=new URL(req.url),same=u.origin===self.location.origin;
 if(req.mode==='navigate'&&same&&(u.pathname===new URL(ROOT).pathname||u.pathname===new URL('index.html',ROOT).pathname))return 'shell';
 if(same&&['/api/objects','/api/places'].includes(u.pathname)&&!u.search)return 'public';
 if(same&&STATIC.includes(u.pathname.slice(1)))return 'static';
 if(same&&['maplibre-gl.js','maplibre-gl.css'].some(name=>u.pathname===new URL('vendor/maplibre-gl-4.7.1/'+name,ROOT).pathname))return 'engine';
 if(u.origin==='https://cdn.jsdelivr.net'&&u.href.startsWith(CDN)&&['maplibre-gl.js','maplibre-gl.css'].includes(u.pathname.split('/').pop()))return 'engine';
 if(u.origin==='https://tiles.openfreemap.org')return 'map';
 return '';
}
async function timedFetch(req,ms){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),ms);
 try{return await fetch(req,{signal:ctrl.signal});}finally{clearTimeout(timer);}
}
function usable(r){return !!r&&(r.status===200||r.type==='opaque');}
async function save(cache,key,response){
 try{await cache.put(key,response.clone());}catch(e){}
}
let trimChain=Promise.resolve();
function trimMap(){
 trimChain=trimChain.catch(()=>{}).then(async()=>{
  const cache=await caches.open(MAP),keys=await cache.keys();
  if(keys.length>MAX_MAP)await Promise.all(keys.slice(0,keys.length-MAX_MAP).map(k=>cache.delete(k)));
 });
 return trimChain;
}
async function networkFirst(req,cacheName,key,timeout,allowFallback){
 let cache;try{cache=await caches.open(cacheName);}catch(e){return timedFetch(req,timeout);}
 try{
  const res=await timedFetch(new Request(req,{cache:'no-store'}),timeout);
  if(res.ok){await save(cache,key,res);return res;}
  if(!allowFallback(res))return res;
  const old=await cache.match(key);return old||res;
 }catch(e){const old=await cache.match(key);if(old)return old;throw e;}
}
async function cacheFirst(req,cacheName){
 let cache,old;try{cache=await caches.open(cacheName);old=await cache.match(req);}catch(e){return timedFetch(req,12000);}
 if(old)return old;
 const res=await timedFetch(req,12000);
 if(usable(res)){await save(cache,req,res);if(cacheName===MAP)await trimMap();}
 return res;
}
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(SHELL);
  const response=await timedFetch(new Request(ROOT,{cache:'reload',credentials:'omit'}),12000);
  if(!response.ok)throw Error('Offline shell unavailable');
  await cache.put(ROOT,response);
  await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith('geoar-offline-')&&![SHELL,MAP,PUBLIC].includes(k)).map(k=>caches.delete(k)));
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const req=event.request,kind=routeKind(req);
 if(!kind)return;
 if(kind==='shell'){
  event.respondWith(networkFirst(req,SHELL,ROOT,12000,r=>r.status>=500).catch(()=>new Response('PullUp! пока не сохранён на устройстве. Открой приложение при подключении к интернету.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})));return;
 }
 if(kind==='public'){
  event.respondWith(networkFirst(req,PUBLIC,req,4500,r=>r.status>=500||r.status===429).catch(()=>new Response(JSON.stringify({error:'offline'}),{status:503,headers:{'Content-Type':'application/json'}})));return;
 }
 event.respondWith(cacheFirst(req,kind==='static'?SHELL:MAP));
});