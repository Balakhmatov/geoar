// Offline worker runs independently of the visible application.
const offlineReady=Promise.resolve().then(()=>{
 if(window.geoarEmbedded||!('serviceWorker' in navigator)||!window.isSecureContext)return false;
 const service=navigator.serviceWorker;
 const ready=service.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(()=>service.ready).then(()=>service.controller?true:new Promise(resolve=>{
  const done=()=>{service.removeEventListener('controllerchange',done);resolve(!!service.controller);};
  service.addEventListener('controllerchange',done,{once:true});setTimeout(done,1500);
 })).catch(()=>false);
 return Promise.race([ready,new Promise(resolve=>setTimeout(()=>resolve(false),5000))]);
}).catch(()=>false);
function updateNetworkBadge(){
 const el=$('offlineBadge');el.hidden=navigator.onLine!==false;
 if(!el.hidden)el.textContent='Офлайн · сохранённая карта';
}
window.addEventListener('online',()=>{updateNetworkBadge();if(!mapLeaving){loadWorld();if(cityMap&&mapMarkersReady){loadPoiCatalog();if(myUser)refreshRealPeople();}if(restorePending)restoreProfile();if(!cityMap)bootCityMap();}});
window.addEventListener('offline',updateNetworkBadge);
updateNetworkBadge();
function initCityMap(){
 if(mapLeaving||cityMap)return;
 if(!window.maplibregl){mapNotice('Не удалось загрузить картографический движок. AR-камера доступна отдельно.');return;}
 try{
  cityMap=new maplibregl.Map({container:'cityMap',style:'https://tiles.openfreemap.org/styles/liberty',center:[31.276,58.520],zoom:13.6,minZoom:3,maxZoom:20,attributionControl:true,maxPitch:60});
  cityMap.on('load',()=>{
   clearTimeout(mapLoadTimer);if(!cityMap||mapLeaving)return;
   installCometTrail();
   cityMap.on('move',scheduleMovingMapLayout);cityMap.on('moveend',scheduleMapLayout);cityMap.on('resize',scheduleMapLayout);
   cityMap.on('dragstart',()=>{mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');});
   installTouristRoutes();mapMarkersReady=true;geoarTrack('map_ready','','',true);syncWorldMarkers();startPlaceFx();window.urbanHomeLayout?.();
   if(myUser)refreshRealPeople();
   try{tuneCityBasemap();}catch(e){console.warn('Basemap tuning:',e.message);}
   try{installPoiLayers();cityMap.on('moveend',updatePoiLayers);}catch(e){console.warn('City POI overlay:',e.message);}
   filterCity(mapLayer);resumeMapTracking();
  });
  cityMap.on('click',e=>{if(adminPicking){finishAdminPick(e.lngLat);return;}if(!e.originalEvent?.target?.closest?.('.worldMarker')){const poi=adminToken?pickCityPoi(e):null;if(poi)selectCityObject(poi);else closeCityCard();}});
  cityMap.on('error',()=>{if(cityMap&&!cityMap.loaded()){geoarTrack('map_error','','',true);mapNotice('Часть карты недоступна. Проверь интернет. AR-камера работает отдельно.');}});
  mapLoadTimer=setTimeout(()=>{if(cityMap&&!cityMap.loaded())mapNotice('Карта долго загружается. Проверь интернет; AR доступна отдельно.');},15000);
 }catch(e){mapNotice('Карта недоступна на этом устройстве. AR-камера доступна отдельно.');}
}
let mapBooting=false;
$('mapRetry').onclick=()=>{
 if(mapLeaving)return;
 if(cityMap&&!mapMarkersReady){
  try{cityMap.remove();}catch(e){}
  cityMap=null;clearTimeout(mapLoadTimer);
 }
 if(!cityMap){$('mapRetry').hidden=true;mapNotice('Загружаем карту…');bootCityMap();}
};
function bootCityMap(){
 if(mapLeaving||cityMap||mapBooting)return;
 if(window.maplibregl){initCityMap();return;}
 mapBooting=true;
 const sources=['./vendor/maplibre-gl-4.7.1/','https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/','https://unpkg.com/maplibre-gl@4.7.1/dist/'];
 function loadCss(i){
  if(i>=sources.length||$('mapEngineCss'))return;
  const link=document.createElement('link');link.id='mapEngineCss';link.rel='stylesheet';if(i>0)link.crossOrigin='anonymous';link.href=sources[i]+'maplibre-gl.css';
  link.onerror=()=>{link.remove();loadCss(i+1);};document.head.append(link);
 }
 loadCss(0);
 function loadEngine(i){
  if(mapLeaving){mapBooting=false;return;}
  if(window.maplibregl){mapBooting=false;initCityMap();return;}
  if(i>=sources.length){mapBooting=false;mapNotice(navigator.onLine===false?'Карта ещё не сохранена. Открой её один раз с интернетом. AR-камера доступна отдельно.':'Картографический движок недоступен. AR-камера работает отдельно.');return;}
  const script=document.createElement('script');if(i>0)script.crossOrigin='anonymous';script.src=sources[i]+'maplibre-gl.js';script.async=true;
  let settled=false;const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);script.onload=null;script.onerror=null;if(window.maplibregl){mapBooting=false;initCityMap();}else{script.remove();loadEngine(i+1);}};
  const timer=setTimeout(finish,i===0?12000:10000);script.onload=finish;script.onerror=finish;document.head.append(script);
 }
 loadEngine(0);
 clearTimeout(mapLoadTimer);mapLoadTimer=setTimeout(()=>{if(!mapLeaving&&!cityMap)mapNotice('Карта долго загружается. Проверь подключение. AR-камера доступна отдельно.');},15000);
}
if(params.get('view')==='ar'){const u=new URL(location.href);u.searchParams.delete('view');history.replaceState(null,'',u.href);}setTimeout(bootCityMap,0);

