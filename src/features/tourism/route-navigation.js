let routeOrigin=null,routeOriginEpoch=0,routeApproachEpoch=0,routeOriginLoading=false,routeApproachLoading=false,routeOriginError='',routeApproachError='',routeApproach=null,routeApproachKey='',routeStartMarker=null;
function routeObjects(r=selectedRoute){return r?r.ids.map(id=>serverObjects.find(o=>o.id===id&&!o.demo)||null):[];}
function routeIndex(o){return selectedRoute?selectedRoute.ids.indexOf(o.id):-1;}
function routeFoodObject(f){return serverObjects.find(o=>!o.demo&&o.type==='business'&&(o.id===f.id||o.title.toLowerCase()===f.title.toLowerCase()))||null;}
function routeFoodMatches(o){return !!selectedRoute&&routeFood&&selectedRoute.food.some(f=>routeFoodObject(f)?.id===o.id);}
function routeItinerary(r=selectedRoute,includeFood=routeFood,remaining=false){if(!r)return [];const entries=r.ids.map((id,i)=>({id,i,o:serverObjects.find(o=>o.id===id&&!o.demo)||null,food:false}));if(includeFood)for(const f of r.food){const i=entries.findIndex(e=>e.id===(f.before||f.after));if(i<0)continue;const o=routeFoodObject(f);entries.splice(i+(f.before?0:1),0,{id:o?.id||f.id,o,food:true,f,anchor:f.before||f.after});}return entries.map((e,i)=>({...e,number:i+1})).filter(e=>!remaining||!(e.food?tourPlaceVisited(e.anchor):tourPlaceVisited(e.id)));}
function routeFirstObject(){return routeItinerary(selectedRoute,routeFood,true)[0]?.o||routeObjects()[tourNextIndex()];}
function remainingRouteIndices(){return selectedRoute?selectedRoute.ids.map((id,i)=>tourPlaceVisited(id)?-1:i).filter(i=>i>=0):[];}
function remainingRouteObjects(){const stops=routeObjects();return remainingRouteIndices().map(i=>stops[i]);}
function routeKey(){return selectedRoute?selectedRoute.id+':v3:'+routeMode+':'+Number(routeFood)+':'+remainingRouteIndices().join(',')+':'+routeItinerary(selectedRoute,routeFood,true).map(e=>e.o?(e.o.navCoords||e.o.coords).join(','):'?').join(';'):'';}
function routeDisplayed(){return !!selectedRoute&&routeShown;}
function routeIsActive(){return !!cityMap&&!mapLeaving&&routeDisplayed()&&!tourIsDone();}
function routeDisplayKey(owner=myUser?.id){return owner?'geoar.routeDisplay.v1.'+owner:'';}
function saveRouteDisplay(){const key=routeDisplayKey();if(!key||!selectedRoute||tourTestActive())return;try{localStorage.setItem(key,JSON.stringify({id:selectedRoute.id,mode:routeMode,shown:routeShown,started:routeStarted,food:routeFood}));}catch{}}
function restoreRouteDisplay(){const key=routeDisplayKey();if(!key)return;try{const p=JSON.parse(localStorage.getItem(key)||'null'),r=touristRoutes.find(x=>x.id===p?.id);if(r){selectedRoute=r;routeShown=p.shown===true;routeStarted=p.started===true;routeMode=p.mode==='car'?'car':'walk';routeFood=p.food!==false;}}catch{}}
function resetRouteGeometry(){routeRequestEpoch++;routeRequestKey='';routeResult=null;routeResultKey='';routeError='';resetRouteOrigin();}
function hideRouteDisplay(){if(routeDisplayed())geoarTrack('route_hide',selectedRoute.id);routeShown=false;routeStarted=false;routeFitPending=false;saveRouteDisplay();resetRouteGeometry();if(mapLayer==='routes')filterCity('all');else{renderTouristLine();renderRoutePanel();scheduleMapLayout();}}
function ensureRouteDisplay(){if(!routeIsActive())return;if(routeStarted&&!routeOrigin&&!routeOriginLoading&&Date.now()-routeOriginRefreshAt>30000)captureRouteOrigin();requestTouristGeometry();}
function clearRouteStartMarker(){if(routeStartMarker){routeStartMarker.remove();routeStartMarker=null;}}
function invalidateRouteApproach(){routeApproachEpoch++;routeApproach=null;routeApproachKey='';routeApproachLoading=false;routeApproachError='';}
function resetRouteOrigin(){routeOriginEpoch++;routeOrigin=null;routeOriginLoading=false;routeOriginError='';invalidateRouteApproach();clearRouteStartMarker();}
function approachKey(){return routeOrigin?routeKey()+':'+tourNextIndex()+':'+routeOrigin.join(','):'';}
function validRouteFix(f){return !!f&&Array.isArray(f.q)&&f.q.length===2&&f.q.every(Number.isFinite)&&Math.abs(f.q[0])<=180&&Math.abs(f.q[1])<=85&&Number.isFinite(f.t)&&Date.now()-f.t<=30000&&f.t<=Date.now()+1000&&Number.isFinite(f.accuracy)&&f.accuracy<=200;}
function captureRouteOrigin(force=false){
 resetRouteOrigin();if(!routeStarted||!routeIsActive()||tourIsDone())return;
 if(tourTestActive()){routeOriginRefreshAt=Date.now();routeOriginError='Тест: маршрут без GPS';renderRoutePanel();return;}
 routeOriginRefreshAt=Date.now();const epoch=routeOriginEpoch;
 const accept=f=>{
  if(epoch!==routeOriginEpoch||!routeIsActive())return;
  routeOriginLoading=false;
  if(!validRouteFix(f)){routeOriginError='Нет точной геопозиции. Маршрут без пути от тебя.';renderRoutePanel();return;}
  routeOrigin=f.q.map(n=>Math.round(n*100000)/100000);
  const first=routeFirstObject();if(first&&mapGpsDistance(routeOrigin,first.navCoords||first.coords)>100000){routeOrigin=null;routeOriginError='Ты далеко от Новгорода. Маршрут без пути от тебя.';renderRoutePanel();return;}
  renderTouristLine();renderRoutePanel();requestRouteApproach();
 };
 if(!force&&validRouteFix(mapGps.fix)){accept(mapGps.fix);return;}
 if(!navigator.geolocation){routeOriginError='Геолокация недоступна. Маршрут без пути от тебя.';renderRoutePanel();return;}
 routeOriginLoading=true;renderTouristLine();renderRoutePanel();
 navigator.geolocation.getCurrentPosition(p=>accept({q:[p.coords.longitude,p.coords.latitude],t:p.timestamp||Date.now(),accuracy:p.coords.accuracy}),()=>{
  if(epoch!==routeOriginEpoch||!routeIsActive())return;
  routeOriginLoading=false;routeOriginError='Нет геопозиции. Маршрут без пути от тебя.';renderRoutePanel();
 },{enableHighAccuracy:true,maximumAge:force?0:10000,timeout:15000});
}
async function requestRouteApproach(){
 if(!routeIsActive()||!routeOrigin||routeResultKey!==routeKey()||!routeResult)return;
 const key=approachKey();if(routeApproachKey===key||routeApproachLoading)return;
 const epoch=++routeApproachEpoch;routeApproachLoading=true;routeApproachError='';renderRoutePanel();
 try{
  const res=await fetch('./api/tourist-routes/'+encodeURIComponent(selectedRoute.id)+'/'+routeMode+'/approach',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin:routeOrigin,stopIndex:tourNextIndex(),food:routeFood}),cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(24000):undefined});
  const data=await res.json();if(!res.ok)throw Error(data.error||'Маршрут недоступен');
  if(!Number.isFinite(data.distance)||data.geometry&&(!Array.isArray(data.geometry.coordinates)||data.geometry.type!=='LineString'))throw Error('Неверные данные пути');
  if(epoch!==routeApproachEpoch||key!==approachKey()||!routeIsActive())return;
  routeApproach=data;routeApproachKey=key;
 }catch(e){if(epoch===routeApproachEpoch)routeApproachError='Не удалось построить путь от тебя. Обнови старт.';}
 finally{if(epoch===routeApproachEpoch){routeApproachLoading=false;renderTouristLine();renderRoutePanel();if(routeApproachKey===key&&routeIsActive()&&routeFitPending){routeFitPending=false;fitTouristRoute();}}}
}

function installTouristRoutes(){
 if(cityMap.getSource('geoar-tourist-route'))return;
 cityMap.addSource('geoar-tourist-route',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
 const mainFilter=['==',['get','kind'],'main'],approachFilter=['==',['get','kind'],'approach'];
 cityMap.addLayer({id:'geoar-route-outline',type:'line',source:'geoar-tourist-route',filter:mainFilter,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#fff','line-width':8,'line-opacity':.95}});
 cityMap.addLayer({id:'geoar-route-line',type:'line',source:'geoar-tourist-route',filter:mainFilter,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','color'],'line-width':5,'line-opacity':.97}});
 cityMap.addLayer({id:'geoar-route-approach',type:'line',source:'geoar-tourist-route',filter:approachFilter,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','color'],'line-width':3.5,'line-opacity':.9,'line-dasharray':[2,2.4]}});
 try{const arrow=document.createElement('canvas');arrow.width=18;arrow.height=18;const ctx=arrow.getContext('2d');ctx.strokeStyle='#fff';ctx.lineWidth=2.8;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(6,5);ctx.lineTo(11,9);ctx.lineTo(6,13);ctx.stroke();cityMap.addImage('geoar-route-arrow',ctx.getImageData(0,0,18,18),{pixelRatio:1});cityMap.addLayer({id:'geoar-route-direction',type:'symbol',source:'geoar-tourist-route',filter:mainFilter,layout:{'symbol-placement':'line','symbol-spacing':85,'icon-image':'geoar-route-arrow','icon-rotation-alignment':'map','icon-keep-upright':false,'icon-allow-overlap':true,'icon-ignore-placement':true}});}catch(e){console.warn('Route direction:',e.message);}
}
function clearRouteParking(){for(const m of routeParkingMarkers)m.remove();routeParkingMarkers=[];}
function renderTouristLine(){
 const source=cityMap?.getSource('geoar-tourist-route');if(!source)return;
 const active=routeIsActive(),features=[];
 if(active&&routeResultKey===routeKey()&&routeResult?.geometry?.coordinates?.length>1)features.push({type:'Feature',properties:{color:selectedRoute.color,kind:'main'},geometry:routeResult.geometry});
 if(active&&routeApproachKey===approachKey()&&routeApproach?.geometry?.coordinates?.length>1)features.unshift({type:'Feature',properties:{color:selectedRoute.color,kind:'approach'},geometry:routeApproach.geometry});
 source.setData({type:'FeatureCollection',features});
 clearRouteStartMarker();
 if(active&&routeOrigin&&(!meMarker||mapGpsDistance([meMarker.getLngLat().lng,meMarker.getLngLat().lat],routeOrigin)>25)){const el=document.createElement('span');el.className='routeStartMark';el.setAttribute('aria-label','Старт маршрута');routeStartMarker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(routeOrigin).addTo(cityMap);}
 clearRouteParking();
 if(active&&routeMode==='car'&&routeResultKey===routeKey()){
  for(const p of routeResult?.parking||[]){
   const el=document.createElement('button');el.type='button';el.className='routeParkingMark';el.textContent='P';el.setAttribute('aria-label',p.title||'Парковка');el.title=p.title||'Парковка';
   el.onclick=e=>{e.stopPropagation();const popup=new maplibregl.Popup({offset:18,closeButton:true}).setLngLat(p.coords).setText((p.title||'Парковка')+' · OpenStreetMap. Доступность и условия парковки не проверены.');popup.addTo(cityMap);};
   routeParkingMarkers.push(new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(p.coords).addTo(cityMap));
  }
 }
}
async function requestTouristGeometry(){
 if(!routeIsActive()||!mapMarkersReady)return;
 const key=routeKey();if(routeResultKey===key||routeRequestKey===key)return;
 const stops=remainingRouteObjects();if(!stops.length)return;if(stops.some(o=>!o)){routeError='Не все точки загружены';renderRoutePanel();return;}
 routeResult=null;routeResultKey='';routeError='';routeRequestKey=key;const epoch=++routeRequestEpoch;
 const cached=routeCache.get(key);
 if(cached){routeResult=cached;routeResultKey=key;routeRequestKey='';renderTouristLine();renderRoutePanel();requestRouteApproach();return;}
 renderTouristLine();renderRoutePanel();
 try{
  const res=await fetch('./api/tourist-routes/'+encodeURIComponent(selectedRoute.id)+'/'+routeMode+'?stops='+remainingRouteIndices().join(',')+'&food='+(routeFood?'1':'0'),{cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(24000):undefined});
  if(!res.ok)throw Error('HTTP '+res.status);const data=await res.json();
  if(!data||!Array.isArray(data.parking)||!Number.isFinite(data.distance)||data.geometry&&(!Array.isArray(data.geometry.coordinates)||data.geometry.type!=='LineString'))throw Error('Неверные данные маршрута');
  routeCache.set(key,data);if(epoch!==routeRequestEpoch||key!==routeKey()||!routeIsActive())return;
  routeResult=data;routeResultKey=key;routeError='';
 }catch(e){if(epoch===routeRequestEpoch)routeError='Путь пока недоступен. Повтори попытку.';}
 finally{if(epoch===routeRequestEpoch){routeRequestKey='';renderTouristLine();renderRoutePanel();requestRouteApproach();}}
}
function updateRouteNumber(m,entries){
 if(m.o.kind==='people')return;
 const entry=entries.get(m.o.id);
 let number=m.el.querySelector('.routeNumber');
 if(!entry){if(number)number.remove();return;}
 if(!number){number=document.createElement('span');number.className='routeNumber';number.setAttribute('aria-hidden','true');m.el.append(number);}
 const visual=entry.food?'food':routeVisitVisual(selectedRoute,entry.i),key=[visual,entry.number,selectedRoute.color].join('|');if(number.dataset.visualKey===key)return;number.dataset.visualKey=key;number.classList.toggle('visited',visual==='visited');number.classList.toggle('next',visual==='next');number.classList.toggle('food',entry.food);number.textContent=visual==='visited'?'✓':String(entry.number);number.style.setProperty('--route-color',selectedRoute.color);
}
function fitTouristRoute(){
 const stops=(tourIsDone()?routeObjects():remainingRouteObjects()).concat(routeFood?(selectedRoute?.food||[]).map(routeFoodObject):[]).filter(Boolean);if(!cityMap||!stops.length||routeCatalogOpen)return;
 mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');
 const bounds=new maplibregl.LngLatBounds();for(const o of stops)bounds.extend(o.coords);
 if(routeOrigin&&routeApproachKey===approachKey()){bounds.extend(routeOrigin);for(const q of routeApproach?.geometry?.coordinates||[])bounds.extend(q);}
 if(routeResultKey===routeKey())for(const p of routeResult?.parking||[])bounds.extend(p.coords);
 const h=cityMap.getContainer().clientHeight;
 const top=Math.min(Math.max(100,($('routePanel').hidden?$('routeCompact'):$('routePanel')).getBoundingClientRect().bottom+16),Math.round(h*.58));
 cityMap.fitBounds(bounds,{padding:{top,bottom:Math.min(150,Math.round(h*.21)),left:32,right:32},maxZoom:16.5,duration:650});
}
function routePointCount(n){return n+' '+(n%100>=11&&n%100<=14?'точек':n%10===1?'точка':n%10>=2&&n%10<=4?'точки':'точек');}
function placePhotoOptions(o,r=null){
 if(!o)return [];
 const photoOrder=["https://novgorod.travel/assets/media/skulpture/turistka.jpg","https://gpvn.ru/files/2024/12/vn18261.jpg","https://gpvn.ru/files/2024/12/vn18262.jpg","https://novgorod.travel/storage/app/uploads/public/68b/dc4/9af/68bdc49af1819838743369.jpg","https://novgorod.travel/storage/app/uploads/public/68b/dc3/713/68bdc3713e8f9492304582.jpg","https://novgorod.travel/storage/app/uploads/public/68b/dc3/720/68bdc37205ef5362673632.jpg","https://static.tildacdn.com/tild3965-3736-4234-b866-643662363266/photo.jpg","https://gpvn.ru/files/2024/08/vn16797.jpg","https://novgorod.travel/assets/media/places/IMG_8607.jpg","https://i.novgorod.ru/news/images/46/46/964646/big_964646.jpg","https://culttourism.ru/data/photos/7/9/7959487e05709c64f21270bebea3c274.jpg"];const rank=p=>{const i=photoOrder.indexOf(p.url);return i<0?999:i;};const refs=(o.referencePhotos||[]).slice().sort((a,b)=>rank(a)-rank(b)),ordinary=o.photo,theme=r?.photoTheme;
 const variants=(o.photos||[]).filter(p=>theme&&p.theme===theme);const shift=variants.length?Math.floor(Date.now()/86400000)%variants.length:0;const themed=theme?[...refs.filter(p=>p.theme===theme),...variants.slice(shift),...variants.slice(0,shift)]:[];
 const local=ordinary?.url?.startsWith('/api/assets/')?ordinary:null;
 const normalRefs=refs.filter(p=>!p.theme);
 const preferredReference=['680000000000000000000020','680000000000000000000006','68000000000000000000002c','68000000000000000000002d','68000000000000000000001f'].includes(o.id);const base=local?[local,...normalRefs]:preferredReference?[...normalRefs,ordinary]:[ordinary,...normalRefs];
 const pool=[...themed,...base].filter(p=>p?.url);
 return [...new Map(pool.map(p=>[p.url,p])).values()];
}
function routeThemedPhoto(o,r){return placePhotoOptions(o,r)[0]||null;}
function activePhotoRoute(o){return routeDisplayed()&&selectedRoute?.photoTheme&&(selectedRoute.ids.includes(o.id)||routeFoodMatches(o))?selectedRoute:null;}
function activePlacePhoto(o){return placePhotoOptions(o,activePhotoRoute(o))[0]||null;}
function loadActivePlacePhoto(img,o,small=false,failed=()=>{},loaded=()=>{},preferred=activePlacePhoto(o)){
 const r=preferred?.theme==='evening'?{photoTheme:'evening'}:null;
 const options=[preferred,...placePhotoOptions(o,r)].filter(p=>p?.url);
 const unique=[...new Map(options.map(p=>[p.url,p])).values()];let i=0;
 const next=()=>{const p=unique[i++];if(!p){img.hidden=true;failed();return;}loadPlacePhoto(img,p,small,next,()=>loaded(p));};next();
}
function routeCover(r,stops=routeObjects(r)){const o=serverObjects.find(o=>o.id===r.cover);return routeThemedPhoto(o,r)||stops.map(p=>routeThemedPhoto(p,r)).find(Boolean);}
function renderRoutePanel(){
 const panel=$('routePanel'),active=mapLayer==='routes',catalog=active&&routeCatalogOpen;
 const compact=$('routeCompact');compact.hidden=!routeDisplayed()||active;
 if(routeDisplayed()){compact.style.setProperty('--route-color',selectedRoute.color);$('routeCompactTitle').textContent=selectedRoute.title;const ready=routeResultKey===routeKey()&&routeResult,approach=routeApproachKey===approachKey()?routeApproach:null,dist=ready?ready.distance:null;$('routeCompactMeta').textContent=tourVisited()+'/'+selectedRoute.ids.length+' · '+(tourIsDone()?'Пройден':(routeMode==='car'?'На машине':'Пешком')+(dist!==null?' · '+(dist/1000).toLocaleString('ru-RU',{maximumFractionDigits:1})+' км':routeError?' · путь недоступен':' · строим путь'));}
 panel.hidden=!active;panel.classList.toggle('catalog',catalog);panel.closest('.mapTop').classList.toggle('routeCatalogOpen',catalog);
 if(!active)return;
 $('routeCatalogIntro').hidden=!catalog;$('routeChoices').hidden=!catalog;$('routeDetail').hidden=catalog||!selectedRoute;
 $('routeHeaderTitle').textContent=catalog?'Туристические маршруты':selectedRoute?.title||'Туризм';
 if(catalog){
  const rail=$('routeChoices');rail.replaceChildren();
  for(const r of touristRoutes){
   const button=document.createElement('button');button.type='button';button.className='routeChoice';button.style.setProperty('--route-color',r.color);
   const thumb=document.createElement('span');thumb.className='routeThumb';
   const stops=routeObjects(r),cover=routeCover(r,stops);
   const fallback=document.createElement('span');fallback.className='routeThumbFallback';fallback.textContent='Фото маршрута';thumb.append(fallback);
   if(cover){const img=document.createElement('img');img.alt='';thumb.prepend(img);const owner=serverObjects.find(o=>o.id===r.cover)||stops.find(o=>o&&placePhotoOptions(o,r).some(p=>p.url===cover.url));if(owner)loadActivePlacePhoto(img,owner,false,()=>img.remove(),()=>fallback.remove(),cover);else loadPlacePhoto(img,cover,false,()=>img.remove(),()=>fallback.remove());}
   const title=document.createElement('strong');title.textContent=r.title;const desc=document.createElement('small');desc.textContent=r.desc;const count=document.createElement('span');count.className='routeCount';count.textContent=routePointCount(r.ids.length+r.food.length)+' · '+r.duration+' · '+r.food.length+' гастропауза'+(r.food.length===1?'':'(ы)');button.append(thumb,title,desc,count);
   if(tourState(r)){const status=document.createElement('span');status.className='routeCatalogProgress';status.textContent=tourIsDone(r)?'✓ Маршрут пройден':tourVisited(r)+' из '+r.ids.length+' · продолжить';button.append(status);}
   button.onclick=()=>selectTouristRoute(r.id,true);rail.append(button);if(cover?.creditUrl){const credit=document.createElement('a');credit.className='routePhotoCredit';credit.href=cover.creditUrl;credit.target='_blank';credit.rel='noopener noreferrer';credit.textContent=cover.credit||'Фото и лицензия ↗';rail.append(credit);}
  }
  return;
 }
 if(!selectedRoute)return;
 renderRouteGuide(selectedRoute);renderTourProgress();$('routeHide').hidden=!routeShown;
 const stops=routeObjects(),result=routeResultKey===routeKey()?routeResult:null;
 const approach=routeApproachKey===approachKey()?routeApproach:null,total=result?result.distance:0;
 $('routeSummary').textContent=tourIsDone()?'Все точки пройдены':'Осталось: '+routePointCount(remainingRouteIndices().length)+(result?' · '+(total/1000).toLocaleString('ru-RU',{maximumFractionDigits:1})+' км':'');
 $('routeOriginStatus').textContent=tourIsDone()?'Маршрут завершён':!routeStarted?'Предпросмотр · начни маршрут, чтобы построить путь от тебя':routeOriginLoading?'Определяем твою позицию…':routeOriginError||routeApproachError||(routeApproachLoading?'Путь до следующей точки…':approach?'Пунктир от тебя · '+(approach.distance/1000).toLocaleString('ru-RU',{maximumFractionDigits:2})+(tourVisited()>0?' км до следующей точки':' км до старта'):routeOrigin?'Старт от тебя':'От первой точки');
 $('routeOriginRefresh').disabled=tourIsDone()||!routeStarted||!routeShown||routeOriginLoading||routeApproachLoading;
 for(const b of document.querySelectorAll('[data-route-mode]'))b.setAttribute('aria-pressed',String(b.dataset.routeMode===routeMode));
 $('routeToggleStops').textContent=routeStopsOpen?'Точки ▴':'Точки ▾';$('routeToggleStops').setAttribute('aria-expanded',String(routeStopsOpen));
 const list=$('routeStops');list.hidden=!routeStopsOpen;list.replaceChildren();
 if(routeStopsOpen)routeItinerary().forEach(entry=>{const {o,i}=entry;
  const button=document.createElement('button');button.type='button';button.className='routeStop';button.style.setProperty('--route-color',selectedRoute.color);button.disabled=!o;
  const visual=entry.food?'food':routeVisitVisual(selectedRoute,i);const n=document.createElement('span');n.className='routeStopNo'+(visual?' '+visual:'');button.classList.toggle('next',visual==='next');n.textContent=visual==='visited'?'✓':entry.number;button.append(n);
  const photo=routeThemedPhoto(o,selectedRoute);if(o&&photo?.thumbUrl){const img=document.createElement('img');img.className='routeStopPhoto';img.alt='';button.append(img);loadActivePlacePhoto(img,o,true,()=>img.remove(),()=>{},photo);}
  const title=document.createElement('span');title.className='routeStopName';title.textContent=(o?.title||entry.f?.title||'Точка недоступна')+(entry.food?' · по желанию':'');button.append(title);
  button.onclick=()=>{if(o)selectCityObject(o);};list.append(button);
 });
 const hint=$('routeHint');hint.replaceChildren();
 if(routeRequestKey===routeKey())hint.textContent='Прокладываем маршрут…';
 else if(routeError){hint.textContent=routeError+' ';const retry=document.createElement('button');retry.type='button';retry.style.color='#2459c4';retry.textContent='Повторить';retry.onclick=()=>requestTouristGeometry();hint.append(retry);}
 else if(result&&routeMode==='car')hint.textContent=result.parking.length?'P — парковки из OpenStreetMap. От них к достопримечательностям пешком. Условия парковки не проверены.':'Парковки рядом не найдены в каталоге.';
 hint.hidden=!hint.textContent;
 $('routeAttribution').hidden=!result;
}
function renderRouteGuide(r){
 const root=$('routeGuide');if(root.dataset.route!==r.id){root.dataset.route=r.id;$('routeGuideDetails').open=false;}
 $('routeGuideShort').textContent=r.desc;$('routeGuideText').textContent=r.detail;$('routeGuideTime').textContent=r.theme+' · '+r.duration+' (ориентир, без учёта очередей)';
 $('routeFoodToggle').checked=routeFood;
 const list=$('routeFoodCards');list.replaceChildren();
 for(const f of r.food){const o=routeFoodObject(f),b=document.createElement('button');b.type='button';b.className='routeFoodCard';b.disabled=!o;
  const icon=document.createElement('span');icon.className='routeFoodIcon';icon.innerHTML=mapIconSvg(o?mapIconCategory(o):'restaurant',false);
  const copy=document.createElement('span'),title=document.createElement('b'),note=document.createElement('small');title.textContent=o?.title||f.title;note.textContent=f.note;copy.append(title,note);b.append(icon,copy);b.onclick=()=>{if(o)selectCityObject(o);};list.append(b);}
}
$('routeFoodToggle').onchange=()=>{routeFood=$('routeFoodToggle').checked;saveRouteDisplay();resetRouteGeometry();renderTouristLine();renderRoutePanel();scheduleMapLayout();if(routeIsActive()){captureRouteOrigin();requestTouristGeometry();}};
function openTouristCatalog(){
 geoarTrack('route_catalog');if(!tourProgressLoaded)loadTourProgress();routeCatalogOpen=true;routeStopsOpen=false;filterCity('routes');$('routePanel').scrollTop=0;
}
function selectTouristRoute(id,fit=false){
 const r=touristRoutes.find(x=>x.id===id);if(!r)return;geoarTrack('route_select',id);
 const mode=selectedRoute?.id===id?routeMode:tourState(r)?.mode||r.defaultMode||'walk';if(selectedRoute?.id!==id){routeFood=true;routeStarted=false;}selectedRoute=r;routeShown=true;routeFitPending=fit;routeCatalogOpen=false;routeStopsOpen=false;routeMode=mode;tourProgressMessage='';saveRouteDisplay();resetRouteGeometry();routeOriginRefreshAt=Date.now();filterCity('routes');if(fit)fitTouristRoute();if(routeStarted)captureRouteOrigin();requestTouristGeometry();if(!tourProgressLoaded)loadTourProgress();
}
function renderCommunityRoutes(o){
 const page=$('communityPage'),isLandmark=['history','tourism'].includes(o.type);
 page.classList.toggle('landmarkPage',isLandmark);$('communityHeading').textContent=isLandmark?'PullUp! · Достопримечательности':'PullUp! · Места';
 const membership=$('communityRouteBlock');
 const matches=touristRoutes.filter(r=>r.ids.includes(o.id)||r.food.some(f=>routeFoodObject(f)?.id===o.id));membership.hidden=!isLandmark||!matches.length;
 const list=$('communityRouteList');list.replaceChildren();
 for(const r of matches){const button=document.createElement('button');button.type='button';button.className='communityRouteLink';const dot=document.createElement('span');dot.className='communityRouteDot';dot.style.background=r.color;const text=document.createElement('span');button.classList.toggle('visited',tourPlaceVisited(o.id));text.textContent=r.title+' · '+(tourPlaceVisited(o.id)?'✓ Посещено':r.ids.includes(o.id)?'точка '+(routeItinerary(r,r.id===selectedRoute?.id?routeFood:true).find(e=>e.id===o.id)?.number||r.ids.indexOf(o.id)+1):'гастрономическая остановка');button.append(dot,text);button.onclick=()=>{communityReturnOwn=false;closeCommunity();window.urbanCloseDirectory?.();selectTouristRoute(r.id,true);$('routePanel').scrollTop=0;};list.append(button);}
}
$('routeClose').onclick=()=>{routeCatalogOpen=false;routeFitPending=false;filterCity('all');};
$('routeCompactOpen').onclick=()=>{if(routeDisplayed()){routeCatalogOpen=false;filterCity('routes');}};
$('routeCompactHide').onclick=$('routeHide').onclick=hideRouteDisplay;
$('routeCatalogBack').onclick=openTouristCatalog;
$('routeSightseeing').onclick=()=>{routeCatalogOpen=false;filterCity('tourism');};
$('routeToggleStops').onclick=()=>{routeStopsOpen=!routeStopsOpen;renderRoutePanel();};
$('routeOriginRefresh').onclick=()=>captureRouteOrigin(true);
$('routeAction').onclick=routeProgressAction;
$('routeManualVisit').onclick=()=>submitTourVisit(null,null,false,selectedRoute);
$('communityVisitAction').onclick=()=>cardVisitAction(communityObject);
$('mapVisitAction').onclick=()=>cardVisitAction(mapSelected);
for(const b of document.querySelectorAll('[data-route-mode]'))b.onclick=()=>{if(routeMode===b.dataset.routeMode)return;routeMode=b.dataset.routeMode;saveRouteDisplay();resetRouteGeometry();renderTouristLine();renderRoutePanel();if(routeIsActive()){captureRouteOrigin();requestTouristGeometry();}};

