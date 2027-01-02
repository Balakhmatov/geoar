const venueCanonOrder=["bar","coffee","restaurant","nightclub","bakery","confectionery","fastfood","shop","clothes","souvenir","beauty","hair","nails","spa","pharmacy","medical","fitness","hotel","culture","other"];
function venueCanonArt(category){
 const i=venueCanonOrder.indexOf(category);if(i<2)return '';
 const x=(i%5)*48,y=Math.floor(i/5)*48;
 return '<svg x="0" y="0" width="64" height="64" viewBox="'+x+' '+y+' 48 48" overflow="hidden"><image href="'+venueCanonAtlas+'" x="0" y="0" width="240" height="192"/></svg>';
}
function mapIconCategory(o){
 const isMax=o.type==='business'&&(/^(?:max|макс)(?:\s*[·—-]?\s*(?:ночной клуб|club|клуб))?$/i.test(o.title||'')||String(o.id||o._id)==='690000000000000000000006');
 if(isMax)return 'nightclub';
 if(o.type==='business'&&(String(o.id||o._id)==='690000000000000000000003'||/^(?:хочу\s*торт|khochu\s*tort|hochu\s*tort)$/i.test(o.title||''))&&(!o.mapCategory||o.mapCategory==='coffee'||o.mapCategory==='bakery'))return 'confectionery';
 const chosen=o.mapCategory;if(chosen&&Object.prototype.hasOwnProperty.call(categoryIcons,chosen))return chosen;
 const type=o.type||'',sub=String(o.subtype||'').toLowerCase(),name=String(o.title||'').toLowerCase(),legacy=String(o.icon||o.mapIcon||'');
 if(type==='history')return 'history';if(type==='bonus')return 'bonus';if(type==='event')return 'event';
 if(type==='ai_character')return 'other';
 if(type==='business'&&(o.osmRef==='node/5327934721'||String(o.id||o._id)==='690000000000000000000001'||/^(zavod|завод)(?:\s*[-–—]?\s*(?:бар|bar))?$/i.test(name)))return 'bar';
 if(sub==='nightclub'||/ночной клуб|nightclub/.test(name))return 'nightclub';
 if(/^(bar|pub|biergarten)$/.test(sub)||/(^|[\s\-·])(?:бар|паб|bar|pub)(?:$|[\s\-·])|churchill|черчилл/.test(name)||/🍸|🍺|🍷/.test(legacy))return 'bar';
 if(/^(confectionery|pastry|cake)$/.test(sub)||/кондитерск|торт|пирожн/.test(name))return 'confectionery';
 if(/^(cafe|coffee|coffee_shop)$/.test(sub)||/кофейн|coffee|кофе/.test(name)||legacy.includes('☕'))return 'coffee';
 if(sub==='bakery'||/пекар|булочн/.test(name))return 'bakery';
 if(sub==='fast_food'||/бургер|фастфуд/.test(name))return 'fastfood';
 if(sub==='restaurant'||/ресторан|столовая|трактир|кухня/.test(name)||/🍴|🍽/.test(legacy))return 'restaurant';
 if(/^(hairdresser|barber)$/.test(sub)||/парикмах|барбершоп|barber/.test(name))return 'hair';
 if(/^(nails|nail_salon|manicure)$/.test(sub)||/маникюр|ногтев|nail/.test(name))return 'nails';
 if(/^(spa|massage|beauty_spa|sauna)$/.test(sub)||/спа|\bspa\b|массаж/.test(name))return 'spa';
 if(sub==='beauty'||/красот|косметолог/.test(name))return 'beauty';
 if(sub==='pharmacy'||/аптек/.test(name))return 'pharmacy';
 if(/hospital|clinic|dentist|doctors|veterinary/.test(sub)||/клиник|стоматолог|больниц|медцентр/.test(name))return 'medical';
 if(/fitness|sports_centre|gym/.test(sub)||/фитнес|спортзал/.test(name))return 'fitness';
 if(/clothes|fashion|shoes/.test(sub)||/одежд|обув/.test(name))return 'clothes';
 if(/gift|souvenir/.test(sub)||/сувенир/.test(name))return 'souvenir';
 if(/hotel|hostel|guest_house/.test(sub)||/отель|гостиниц|хостел/.test(name))return 'hotel';
 if(/park|garden/.test(sub)||/парк|сквер/.test(name))return 'park';
 if(/theatre|cinema|museum|arts_centre/.test(sub)||/театр|кинотеатр|музей/.test(name))return 'culture';
 if(o.category==='transport')return 'transport';
 if(o.category==='shop'||/магазин|маркет|торговый/.test(name)||/🛍|🛒/.test(legacy))return 'shop';
 return type==='tourism'?'history':'other';
}
function mapIconSvg(category,pin=true){
 const shape=venueCanonArt(category)||(categoryIcons[category]||categoryIcons.other)[1]||venueCanonArt('other');
 if(!pin)return '<svg class="categoryItemArt" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'+shape+'</svg>';
 return '<svg class="categoryPinArt" viewBox="0 0 64 76" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M32 2C15 2 3 14 3 31c0 15 13 28 29 43 16-15 29-28 29-43C61 14 49 2 32 2z" fill="#ff353d"/><circle cx="32" cy="31" r="25.5" fill="#fff"/><g transform="translate(9 8) scale(.72)">'+shape+'</g><g class="pinRankPearls"><rect class="rankPearlBase" x="17" y="0" width="30" height="10" rx="5" fill="#ff353d"/><circle class="rankPearl1" cx="32" cy="4.8" r="2.8" fill="#fff"/><circle class="rankPearl2" cx="23.8" cy="4.8" r="2.8" fill="#fff"/><circle class="rankPearl3" cx="40.2" cy="4.8" r="2.8" fill="#fff"/></g></svg>';
}
function setCategoryPin(el,o){el.classList.remove('photoPin');el.classList.add('categoryPin');el.innerHTML=mapIconSvg(mapIconCategory(o));const color=({business:'#8581a4',event:'#f47771',bonus:'#e1a438',ai_character:'#535ccb'})[o.type]||'#8581a4';const path=el.querySelector('.categoryPinArt > path');if(path)path.setAttribute('fill',color);const pearl=el.querySelector('.rankPearlBase');if(pearl)pearl.setAttribute('fill',color);}

function standardARHeight(type,title=''){
 const t=String(title).toLowerCase();
 if(type==='business')return 8;
 if(type==='bonus'||type==='ai_character')return 2;
 if(type==='event')return 5;
 if(/уставшая туристка|скульптур|фонтан|памятник|бюст/.test(t))return 3;
 if(/собор|звонниц|колокольн|башн|крепость|детинец|кремль/.test(t))return 12;
 if(/церковь|храм|монастыр|театр|аркад|дворец/.test(t))return 9;
 if(/набережн|площадь|парк|сквер|городище|дворище|мост|пляж|аллея/.test(t))return 2.5;
 return 6;
}
function normalizeWorld(o){
 if(!o||!objectThemes[o.type]||!Number.isFinite(o.lat)||Math.abs(o.lat)>85||!Number.isFinite(o.lon)||Math.abs(o.lon)>180||!o._id||typeof o.title!=='string')return null;
 const theme=objectThemes[o.type];
 return {...mapRank(o),mapCategory:o.mapCategory||'',id:String(o._id),osmRef:o.osmRef||'',server:true,demo:!!o.demo,kind:o.type==='ai_character'?'ai':'places',type:o.type,title:o.type==='business'&&(/^(?:max|макс)$/i.test(o.title)||String(o._id)==='690000000000000000000006')?'MAX · ночной клуб':o.title,description:String(o.description||''),venueAddress:o.venueAddress||'',venueHours:o.venueHours||'',venueHoursSource:o.venueHoursSource||'',venueVerifiedAt:o.venueVerifiedAt||'',venueStatus:o.venueStatus||'',venuePhone:o.venuePhone||'',venueSpaces:Array.isArray(o.venueSpaces)?o.venueSpaces:[],photo:safeCover(o.photo),referencePhotos:(Array.isArray(o.referencePhotos)?o.referencePhotos:[]).slice(0,16).map(safeReferenceCover).filter(Boolean),photos:(Array.isArray(o.photos)?o.photos:[]).slice(0,12).map(p=>{const cover=safeCover(p);return cover?{...cover,theme:typeof p.theme==='string'?p.theme:''}:null;}).filter(Boolean),sourceUrl:typeof o.sourceUrl==='string'&&o.sourceUrl.startsWith('https://')?o.sourceUrl:'',tag:theme.label+(o.demo?' · ДЕМО':''),icon:String(o.mapIcon||theme.icon).slice(0,16),coords:[o.lon,o.lat],navCoords:Number.isFinite(o.navigationPoint?.lon)&&Number.isFinite(o.navigationPoint?.lat)?[o.navigationPoint.lon,o.navigationPoint.lat]:null,height:clamp(Number.isFinite(o.height)?o.height:1.5,-20,100),radius:clamp(Number(o.visibilityRadius)||300,10,1000),interactionRadius:clamp(Number(o.interactionRadius)||25,1,1000),width:(o.type==='business'?24:10)*clamp(Number(o.ar?.scale)||1,.1,10),mode:o.ar?.mode||'bubble',assetUrl:typeof o.ar?.assetUrl==='string'&&/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp|glb)$/.test(o.ar.assetUrl)?o.ar.assetUrl:'',scale:clamp(Number(o.ar?.scale)||1,.1,10),reward:o.reward||{type:'none'},communityDiscountPercent:Number(o.communityDiscountPercent)||0,studentDiscountPercent:Number(o.studentDiscountPercent)||0,activityEnabled:o.activityEnabled===true,socialEventUntil:o.socialEventUntil||null,eventStart:o.eventStart||null,eventEnd:o.activeTo||o.socialEventUntil||null,eventOrganizerType:o.eventOrganizerType||'',eventOrganizerName:o.eventOrganizerName||'',arReferences:safeSharedRefs(o.arReferences),ar:true};
}
function sameTarget(o,q){return !!q&&Math.abs(o.coords[0]-q.lon)<.000001&&Math.abs(o.coords[1]-q.lat)<.000001;}
function activeWorldObject(){return chosenWorld&&sameTarget(chosenWorld,target)?chosenWorld:worldOnMap().find(o=>sameTarget(o,target));}
let worldRetryCount=0;
async function loadWorld(){
 try{
   const res=await fetch('./api/objects',{cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(10000):undefined});
   if(!res.ok)throw Error('HTTP '+res.status);
   const rows=await res.json();if(!Array.isArray(rows))throw Error('Invalid object list');
   serverObjects=rows.map(normalizeWorld).filter(o=>o&&o.id!=='680000000000000000000006');
   worldLoadState='ready';window.urbanHomeRefreshWorld?.();
 }catch(e){worldLoadState='error';if(!mapLeaving&&worldRetryCount++<3)setTimeout(loadWorld,2500);}
 if(cityMap&&!mapLeaving&&mapMarkersReady){if(worldLoadState==='ready')syncWorldMarkers();else mapNotice(mapDefaultNotice());}
}
let mapMarkersReady=false,arMapPlacePending=params.get('place')||'';
function worldOnMap(){return serverObjects;}
function mapNotice(message){$('mapNotice').textContent=message;$('mapNotice').hidden=!message;const retry=$('mapRetry');if(retry)retry.hidden=mapMarkersReady||!/недоступ|не загруз|не удалось загруз|долго загружается|ещё не сохранена/i.test(message);}
function mapDefaultNotice(){if(mapLayer==='routes')return worldLoadState==='loading'?'Загрузка точек маршрутов…':worldLoadState==='error'?'Не удалось загрузить точки маршрутов.':'';if(mapLayer==='people'||mapLayer==='friends')return myUser?(mapLayer==='friends'?'Друзья · точность зависит от настроек каждого.':'Реальные пользователи · GPS по разрешению.'):'Войди в профиль, чтобы видеть людей на карте.';if(worldLoadState==='loading')return 'Загрузка объектов города…';if(worldLoadState==='error')return navigator.onLine===false?'Офлайн · каталог объектов ещё не сохранён.':'Сервер временно недоступен. Обнови страницу.';if(!serverObjects.length)return 'В базе пока нет объектов.';return !adminToken?'':(poiReady?'Места OSM: '+poiRows.length.toLocaleString('ru-RU'):'Места города · OpenStreetMap')+' · PullUp!: '+serverObjects.filter(o=>!o.demo).length;}
function layerMatches(o){if(o.id==='680000000000000000000006')return false;if(routeDisplayed()&&o.kind!=='people'&&(routeIndex(o)>=0||routeFoodMatches(o)))return true;if(mapLayer==='routes')return false;return mapLayer==='all'||mapLayer===o.kind||mapLayer===o.type||(mapLayer==='friends'&&o.kind==='people'&&o.friend);}
function renderPersonCard(o,now=Date.now()){
 const st=personState(o,now);
 $('mapCardText').textContent=(o.friend?'Друг · ':'Публичный профиль · ')+(o.bio||'Участник PullUp!');
 $('presenceDetails').hidden=false;
 $('presenceActivity').textContent=st.activity;$('presenceActivity').classList.toggle('live',st.online);
 $('presenceLocation').textContent=st.location+(o.exact?' · точная GPS'+(Number.isFinite(o.accuracy)?' (±'+Math.round(o.accuracy)+' м)':''):' · приблизительно');
 $('presenceVisibility').textContent=o.visibility==='public'?'Всем':o.visibility==='friends'?'Друзьям':'Никому';
 const btn=$('mapFriendAction'),state=o.friendState||'none';btn.hidden=!myUser;btn.disabled=state==='outgoing'||state==='accepted';btn.textContent=state==='accepted'?'В друзьях':state==='incoming'?'Принять заявку':state==='outgoing'?'Заявка отправлена':'Добавить в друзья';
}
function updatePresence(now=Date.now()){
 for(const m of worldMarkers){const o=m.o;if(o.kind!=='people')continue;const st=personState(o,now);
  m.el.hidden=!layerMatches(o)||!st.visible;
  if(st.online&&!m.wasOnline&&!m.el.hidden){m.el.classList.add('arriving');clearTimeout(m.arrivalTimer);m.arrivalTimer=setTimeout(()=>m.el.classList.remove('arriving'),800);}
  m.wasOnline=st.online;m.el.classList.toggle('online',st.online);m.el.classList.toggle('stale',st.stale);
  const badge=m.el.querySelector('.personLastSeen'),dot=m.el.querySelector('.personStatus');badge.textContent=st.badge;badge.hidden=!st.badge;dot.hidden=!st.online;
  m.el.setAttribute('aria-label',o.title+', '+st.activity+(o.friend?', друг':''));
 }
 if(mapSelected&&mapSelected.kind==='people'){if(!personState(mapSelected,now).visible)closeCityCard();else renderPersonCard(mapSelected,now);}scheduleMapLayout();
}
function closeCityCard(){mapSelected=null;updatePoiSelection();$('mapCard').hidden=true;for(const m of worldMarkers)m.el.setAttribute('aria-pressed','false');scheduleMapLayout();}
function selectCityObject(o){if(o.kind!=='people'&&!isCommunity(o))geoarTrack('place_open',o.id);if(o.kind==='people'){openSocialProfile(o);return;}if(isCommunity(o)&&!adminToken){openCommunity(o);return;}mapSelected=o;updatePoiSelection();showCardPhoto(o);$('poiDetails').hidden=true;$('poiWebsite').hidden=true;$('poiWebsite').removeAttribute('href');$('mapCardTag').textContent=o.tag;$('mapCardTitle').textContent=o.title;if(cardVisitTarget!==o.id&&!tourActionBusy){cardVisitTarget='';cardVisitMessage='';}renderTourVisitCard();if(isTourLandmark(o)&&myUser&&!tourProgressLoaded)loadTourProgress();$('presenceDetails').hidden=true;$('mapFriendAction').hidden=true;$('objectMeta').hidden=true;$('objectSource').hidden=true;$('objectSource').removeAttribute('href');if(o.kind==='people')renderPersonCard(o);else if(o.kind==='poi'){
 $('mapCardText').textContent=o.description||'Обычное место города · данные OpenStreetMap';
 $('poiDetails').textContent=[o.address?'Адрес: '+o.address:'',o.hours?'Часы работы (OSM): '+o.hours:'',o.phone?'Телефон: '+o.phone:''].filter(Boolean).join('\n');
 $('poiDetails').hidden=!$('poiDetails').textContent;
 if(o.website&&/^https?:\/\//i.test(o.website)){$('poiWebsite').href=o.website;$('poiWebsite').hidden=false;}
 if(o.sourceUrl){$('objectSource').href=o.sourceUrl;$('objectSource').hidden=false;}
 }else{
 $('mapCardText').textContent=o.description;
 const reward=o.reward?.type==='points'?'Награда: '+Number(o.reward.amount||0)+' баллов (получение позже)':o.reward?.type&&o.reward.type!=='none'?'Награда предусмотрена; получение пока недоступно':'';
 const mode=o.mode==='hologram'?'Голограмма (2D)':o.mode==='model3d'?'3D: файл, в камере пока плашка':o.mode==='image'?'AR-изображение':'AR-плашка';
 $('objectMeta').textContent=mode+' · радиус '+o.radius+' м'+(reward?'\n'+reward:'');$('objectMeta').hidden=false;if(o.sourceUrl){$('objectSource').href=o.sourceUrl;$('objectSource').hidden=false;}
 }$('mapCommunity').hidden=!isCommunity(o);$('mapCardAR').hidden=!o.ar;$('adminCardEdit').hidden=!adminToken||o.kind==='people';$('adminCardEdit').textContent=o.kind==='poi'?'Активировать в PullUp!':'Редактировать объект';$('mapCard').hidden=false;for(const m of worldMarkers)m.el.setAttribute('aria-pressed',String(m.o.id===o.id));scheduleMapLayout();}
function filterCity(layer){if(layer!=='routes'){routeCatalogOpen=false;}mapLayer=layer;closeCityCard();for(const b of document.querySelectorAll('#mapHome [data-layer]'))b.setAttribute('aria-pressed',String(b.dataset.layer===layer||(b.dataset.layer==='routes'&&layer==='tourism')));updatePresence();layoutMapObjects();updatePoiLayers();renderTouristLine();renderRoutePanel();if(cityMap){mapNotice(mapDefaultNotice());ensureRouteDisplay();}}
function destroyCityMap(){window.urbanMapSocialClear?.();clearInterval(placeFxTimer);placeFxFriendEpoch++;if(mapTrailTimer!==null){clearInterval(mapTrailTimer);mapTrailTimer=null;}mapTrailCanvas=null;routeRequestEpoch++;resetRouteOrigin();clearRouteParking();clearTimeout(restoreTimer);clearTimeout(poiRetryTimer);if(mapLayoutFrame!==null){cancelAnimationFrame(mapLayoutFrame);mapLayoutFrame=null;}stopMapTracking();clearInterval(realPeopleTimer);mapLeaving=true;clearTimeout(mapLoadTimer);for(const m of worldMarkers)clearTimeout(m.arrivalTimer);if(cityMap){cityMap.remove();cityMap=null;}worldMarkers=[];meMarker=null;}
async function loadSharedReferences(o){
 if(!o?.arReferences?.length||references.length)return;
 const key=refScope,epoch=sharedRefEpoch,items=[];
 storageNote='загружаем общие эталоны';refreshRefs();
 for(const [i,ref] of o.arReferences.entries()){
  try{
   const img=await new Promise((resolve,reject)=>{
    const im=new Image(),timeout=setTimeout(()=>reject(Error('Таймаут фото')),10000);
    im.onload=()=>{clearTimeout(timeout);resolve(im);};im.onerror=()=>{clearTimeout(timeout);reject(Error('Фото недоступно'));};im.src=ref.url;
   });
   if(key!==refScope||chosenWorld?.id!==o.id||epoch!==sharedRefEpoch)return;
   const ca=document.createElement('canvas'),W=img.naturalWidth,H=img.naturalHeight;
   if(!W||!H||W>1280||H>1280)continue;
   ca.width=W;ca.height=H;const ctx=ca.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
   const region={x0:ref.region.x0*W,y0:ref.region.y0*H,x1:ref.region.x1*W,y1:ref.region.y1*H};
   const anchor={x:ref.anchor.x*W,y:ref.anchor.y*H},points=detectReference(grayFrom(ctx,W,H),W,H,region);
   if(points.length>=12)items.push({id:-(i+1),points,region,anchor,size:(region.x1-region.x0)*.65,photo:ref.url,photoW:W,photoH:H});
   await new Promise(resolve=>setTimeout(resolve,0));
  }catch(e){console.warn('AR reference:',e.message);}
 }
 if(key!==refScope||chosenWorld?.id!==o.id||epoch!==sharedRefEpoch||references.length)return;
 const local=!items.length&&publicAR?localFacadeRefs(o):[];references.push(...(items.length?items:local));storageNote=items.length?'общие эталоны места':local.length?'локальные эталоны тестового фасада':'эталоны недоступны';refreshRefs();
 if(active&&references.length&&(!publicAR||!arVisionDisabled)){initCv();setVisual(true);if(workerReady){refsReady=false;loadWorkerRefs();}}
}
function showAR(startNow,o=null,lab=false){
 adminLab=!!lab&&!!adminToken;publicAR=!adminLab;
 if(lab&&!adminLab)return;
 if(publicAR){geoarTrack('ar_open',o?.id||'');
  document.body.classList.add('publicAR');publicPreferred=o?.id||null;facadeLocalCache=null;arVisionDisabled=false;arFlowEnabled=true;arManualCorrection=0;correction=0;$('arAdminSettings').hidden=!adminToken;$('arAdminPanel').hidden=true;$('publicArUI').hidden=false;document.body.append($('achievementPopup'),$('tourVisitToast'));arClearSelection();if(o)arSelect(o,NaN);if(!serverObjects.length)loadWorld();
  sharedRefEpoch++;chosenWorld=null;target=null;references.length=0;refScope='';setVisual(false);stopWorker();
  $('lat').value='';$('lon').value='';$('height').value='18';$('radius').value='300';$('bubbleWidth').value='24';$('minBubblePx').value='136';
  autoScanAt=-Infinity;autoTargetAt=-Infinity;
 }else if(o&&o.kind!=='people'){
  chosenWorld=o;$('lat').value=String(o.coords[1]);$('lon').value=String(o.coords[0]);$('height').value=String(o.height);$('radius').value=String(o.radius);$('bubbleWidth').value=String(o.width);loadScope();$('arObjectHint').textContent=o.title+' · '+o.tag;$('arObjectHint').hidden=false;loadSharedReferences(o);
 }
 if(adminLab)refreshRefs();
 destroyCityMap();$('mapHome').hidden=true;$('setup').hidden=publicAR;
 const u=new URL(location.href);u.searchParams.set('view','ar');history.replaceState(null,'',u.href);
 if(publicAR||startNow)$('start').click();
}
function goMap(place=null){
 if(publicAR)arStopSpeech();const u=new URL(location.href);if(place?.server&&place.id)u.searchParams.set('place',place.id);else u.searchParams.delete('place');
 if(adminLab){for(const id of ['lat','lon','height','radius','bubbleWidth','minBubblePx'])u.searchParams.set(id,$(id).value);if(chosenWorld){for(const [id,value] of Object.entries(mapBaseValues))u.searchParams.set(id,value);}}
 else for(const id of ['lat','lon','height','radius','bubbleWidth','minBubblePx'])u.searchParams.delete(id);
 u.searchParams.delete('view');location.href=u.href;
}
$('setupMapBack').onclick=goMap;$('backMap').onclick=goMap;$('arErrorBack').onclick=goMap;$('arErrorRetry').onclick=()=>{if(publicAR&&!active)$('start').click();};
$('mapOpenAR').onclick=()=>{if(needsPublicUsername()||mapLeaving||$('mapOpenAR').disabled)return;const modes=$('mapOpenAR').parentElement;modes.classList.add('switchingToAR');$('mapOpenAR').disabled=true;setTimeout(()=>{if(!mapLeaving)showAR(true);},window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:210);};$('mapSettings').onclick=()=>{if(adminToken)showAR(false,null,true);};$('mapCardAR').onclick=()=>showAR(true,mapSelected);$('closeMapCard').onclick=closeCityCard;
function invitePayload(){
 return {title:'PullUp!',text:'Залетай в PullUp! Давай исследовать город вместе.',url:'https://pullup.website/?utm_source=invite&utm_medium=share&utm_campaign=referral'};
}
let inviteBusy=false,inviteTimer=null;
function inviteFeedback(message){
 const el=$('inviteFeedback');el.textContent=message;el.hidden=false;clearTimeout(inviteTimer);inviteTimer=setTimeout(()=>{el.hidden=true;},3000);
}
$('inviteFriends').onclick=async()=>{
 if(inviteBusy)return;geoarTrack('invite');inviteBusy=true;
 const data=invitePayload();
 try{
  if(typeof navigator.share==='function'){
   try{await navigator.share(data);return;}catch(e){if(e?.name==='AbortError')return;}
  }
  try{
   if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
   await navigator.clipboard.writeText(data.text+' '+data.url);inviteFeedback('Приглашение скопировано!');
  }catch{window.prompt('Скопируй приглашение и отправь другу:',data.text+' '+data.url);}
 }finally{inviteBusy=false;}
};
$('mapResetView').onclick=()=>{filterCity('all');if(cityMap)cityMap.flyTo({center:[31.276,58.520],zoom:13.6,pitch:0,bearing:0});};
for(const b of document.querySelectorAll('#mapHome [data-layer]'))b.onclick=()=>{geoarTrack('map_filter','',b.dataset.layer);return b.dataset.layer==='routes'?openTouristCatalog():filterCity(b.dataset.layer);};
const mapGps={watch:null,fix:null,trail:[],lastPublish:0,publishing:false,publishAgain:false,publishError:'',publishAt:null,follow:false,received:0,timer:null,speedGate:{count:0,t:0},enabled:false,generation:0};
const GPS_PREF='geoar.locationEnabled',GPS_FIX='geoar.lastMapFix',GPS_FIX_TTL=30*60000;
try{mapGps.enabled=localStorage.getItem(GPS_PREF)==='1';}catch{}
function rememberMapTracking(enabled){
 mapGps.enabled=enabled;
 try{localStorage.setItem(GPS_PREF,enabled?'1':'0');}catch{}
 if(!enabled){try{sessionStorage.removeItem(GPS_FIX);}catch{}}
}
function validSavedMapFix(f,now=Date.now()){
 return !!f&&Array.isArray(f.q)&&f.q.length===2&&Number.isFinite(f.q[0])&&Math.abs(f.q[0])<=180&&Number.isFinite(f.q[1])&&Math.abs(f.q[1])<=85&&Number.isFinite(f.accuracy)&&f.accuracy>=0&&Number.isFinite(f.t)&&f.t<=now+1000&&now-f.t<=GPS_FIX_TTL;
}
function readMapFix(){
 try{const f=JSON.parse(sessionStorage.getItem(GPS_FIX)||'null');if(validSavedMapFix(f))return f;sessionStorage.removeItem(GPS_FIX);}catch{}
 return null;
}
function markSelfStale(stale){
 if(meMarker){const el=meMarker.getElement();el.classList.toggle('lastFix',stale);if(stale){setSelfMovement(null);el.setAttribute('aria-label','Моё последнее местоположение · ожидаем GPS');}}
}

function filterMapSpeed(gate,speed,accuracy,t){
 // Walking speeds are intentionally hidden. Require two fresh reliable fixes above threshold.
 if(!Number.isFinite(speed)||speed*3.6<10||speed>95||!Number.isFinite(accuracy)||accuracy>35||!Number.isFinite(t)){
  gate.count=0;gate.t=0;return null;
 }
 if(t<=gate.t)return null;
 gate.count=gate.t&&t-gate.t<=15000?gate.count+1:1;
 gate.t=t;
 return gate.count>=2?speed:null;
}
function setSelfMovement(speed){
 if(!meMarker)return;
 const el=meMarker.getElement(),badge=el.querySelector('.selfMovement'),label=el.querySelector('.selfSpeed');
 const moving=Number.isFinite(speed)&&speed*3.6>=10;
 badge.hidden=!moving;label.hidden=!moving;
 label.textContent=moving?Math.round(speed*3.6)+' км/ч':'';
 el.setAttribute('aria-label',moving?'Моё местоположение · движение '+label.textContent:'Моё местоположение и профиль');
}
function stopMapTracking(){
 clearTourCandidate();mapGps.generation++;
 setSelfMovement(null);
 if(mapGps.watch!==null){navigator.geolocation?.clearWatch(mapGps.watch);mapGps.watch=null;}
 clearInterval(mapGps.timer);mapGps.timer=null;mapGps.speedGate={count:0,t:0};mapLocationBusy=false;
 $('locateMe').setAttribute('aria-pressed',String(mapGps.enabled&&mapGps.follow));
}
function pauseMapTracking(){
 stopMapTracking();markSelfStale(true);mapGps.trail=[];drawMapTrail();
 if(mapGps.fix&&$('mapNotice').textContent.startsWith('Ты на карте'))mapNotice('Последняя позиция · обновим при возвращении');
}
function disableMapTracking(){
 rememberMapTracking(false);mapGps.follow=false;stopMapTracking();
 mapGps.trail=[];drawMapTrail();if(meMarker){meMarker.remove();meMarker=null;}
 mapGps.fix=null;mapGps.received=0;scheduleMapLayout();mapNotice(mapDefaultNotice());renderRoutePanel();
}
function mapGpsDistance(a,b){const rad=Math.PI/180,dy=(b[1]-a[1])*rad,dx=(b[0]-a[0])*rad;const h=Math.sin(dy/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dx/2)**2;return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));}

const MAP_TRAIL_FADE_MS=35000,MAP_COMET_LENGTH=190;
let mapTrailTimer=null,mapTrailCanvas=null,mapTrailPainted=false,mapTrailMoveAt=0;
function cometScreenPoints(points,maxLength=MAP_COMET_LENGTH){
 const out=[];let remaining=maxLength;
 for(let i=points.length-1;i>=0;i--){
  const p=points[i];if(!Number.isFinite(p.x)||!Number.isFinite(p.y))break;
  if(!out.length){out.push({...p});continue;}
  const last=out[out.length-1],d=Math.hypot(p.x-last.x,p.y-last.y);
  if(d<.05)continue;
  if(d>remaining){const k=remaining/d;out.push({x:last.x+(p.x-last.x)*k,y:last.y+(p.y-last.y)*k});break;}
  out.push({...p});remaining-=d;if(remaining<=.05)break;
 }
 return out.reverse();
}
function cometRibbon(points,halfWidth){
 const len=[0];for(let i=1;i<points.length;i++)len.push(len[i-1]+Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y));
 const total=len[len.length-1];if(total<1)return null;
 const left=[],right=[];
 for(let i=0;i<points.length;i++){
  const p=points[i],a=points[Math.max(0,i-1)],z=points[Math.min(points.length-1,i+1)];
  let dx=z.x-a.x,dy=z.y-a.y,d=Math.hypot(dx,dy);
  if(d<.01){dx=1;dy=0;d=1;}
  const width=halfWidth*Math.pow(len[i]/total,1.3);
  left.push({x:p.x-dy/d*width,y:p.y+dx/d*width});right.push({x:p.x+dy/d*width,y:p.y-dx/d*width});
 }
 return {left,right};
}
function smoothCometEdge(ctx,points){
 for(let i=1;i<points.length-1;i++){const p=points[i],n=points[i+1];ctx.quadraticCurveTo(p.x,p.y,(p.x+n.x)/2,(p.y+n.y)/2);}
 const last=points[points.length-1];ctx.lineTo(last.x,last.y);
}
function paintCometRibbon(ctx,points,width,color,shadow,dpr){
 const shape=cometRibbon(points,width);if(!shape)return;
 const head=points[points.length-1],tail=points[0];
 let gradient;
 if(Math.hypot(head.x-tail.x,head.y-tail.y)>1){gradient=ctx.createLinearGradient(tail.x,tail.y,head.x,head.y);gradient.addColorStop(0,'rgba(76,154,255,0)');gradient.addColorStop(.28,'rgba(76,154,255,.15)');gradient.addColorStop(.72,color[0]);gradient.addColorStop(1,color[1]);}else gradient=color[0];
 ctx.beginPath();ctx.moveTo(shape.left[0].x,shape.left[0].y);smoothCometEdge(ctx,shape.left);ctx.lineTo(shape.right[shape.right.length-1].x,shape.right[shape.right.length-1].y);smoothCometEdge(ctx,shape.right.slice().reverse());ctx.closePath();
 ctx.fillStyle=gradient;ctx.shadowColor='rgba(58,139,255,.8)';ctx.shadowBlur=shadow*dpr;ctx.fill();ctx.shadowBlur=0;
}
function installCometTrail(){
 const host=cityMap.getCanvasContainer(),canvas=document.createElement('canvas');canvas.id='mapCometTrail';canvas.setAttribute('aria-hidden','true');host.append(canvas);mapTrailCanvas=canvas;
 cityMap.on('move',()=>{if(mapGps.trail.length<2&&!mapTrailPainted)return;const now=performance.now();if(now-mapTrailMoveAt<33)return;mapTrailMoveAt=now;drawMapTrail();});cityMap.on('moveend',drawMapTrail);cityMap.on('resize',drawMapTrail);
}
function drawMapTrail(){
 if(!cityMap||!mapTrailCanvas)return;
 const now=Date.now();mapGps.trail=mapGps.trail.filter(t=>now-t.t<MAP_TRAIL_FADE_MS).slice(-80);
 const raw=mapGps.trail;if(raw.length<2){if(mapTrailTimer!==null){clearInterval(mapTrailTimer);mapTrailTimer=null;}if(!mapTrailPainted)return;}
 const canvas=mapTrailCanvas,host=cityMap.getContainer(),w=host.clientWidth,h=host.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
 const ctx=canvas.getContext('2d');if(!ctx)return;
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 mapTrailPainted=false;if(raw.length<2)return;
 const age=Math.max(0,Math.min(1,1-(now-raw[raw.length-1].t)/MAP_TRAIL_FADE_MS));
 const points=cometScreenPoints(raw.map(t=>cityMap.project(t.q)));
 if(points.length>=2&&age>0){
  mapTrailPainted=true;ctx.save();ctx.globalAlpha=Math.pow(age,1.65);
  paintCometRibbon(ctx,points,15,['rgba(78,155,255,.13)','rgba(78,155,255,.38)'],12,dpr);
  paintCometRibbon(ctx,points,8.5,['rgba(69,153,255,.44)','rgba(82,177,255,.9)'],5,dpr);
  paintCometRibbon(ctx,points,3.8,['rgba(98,189,255,.54)','rgba(220,247,255,.98)'],2,dpr);
  const p=points[points.length-1];const glow=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,17);glow.addColorStop(0,'rgba(224,249,255,.98)');glow.addColorStop(.23,'rgba(117,204,255,.82)');glow.addColorStop(.58,'rgba(65,151,255,.35)');glow.addColorStop(1,'rgba(65,151,255,0)');ctx.fillStyle=glow;ctx.fillRect(p.x-17,p.y-17,34,34);ctx.restore();
 }
 if(mapTrailTimer===null)mapTrailTimer=setInterval(drawMapTrail,100);
}
function placeSelfMarker(q){
 if(!meMarker){
 const el=document.createElement('button');el.className='selfPin';el.type='button';el.setAttribute('aria-label','Моё местоположение и профиль');
 const face=document.createElement('span');face.className='selfAvatar';const speedEl=document.createElement('span');speedEl.className='selfSpeed';speedEl.hidden=true;
 const movement=document.createElement('span');movement.className='selfMovement';movement.hidden=true;movement.setAttribute('aria-hidden','true');
 movement.innerHTML="<svg viewBox=\"0 0 64 44\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\"><ellipse cx=\"32\" cy=\"38\" rx=\"27\" ry=\"4\" fill=\"#26354a\" opacity=\".22\"/><path d=\"M5 25l5-8 9-3 9-9h15l10 12 6 4v12H5z\" fill=\"#ac202c\" stroke=\"#fff\" stroke-width=\"2.8\" stroke-linejoin=\"round\"/><path d=\"M7 23l5-6 10-3 8-7h12l10 12 5 3-2 8H8z\" fill=\"#f83d42\"/><path d=\"M24 15l7-7h10l6 9z\" fill=\"#a5d5f8\"/><path d=\"M16 19l7-3 24 2 6 4H14z\" fill=\"#ff7777\"/><path d=\"M7 25h50v6H7z\" fill=\"#df2835\"/><path d=\"M13 21l8-1 1 4h-9z\" fill=\"#fff5db\"/><path d=\"M52 22h6v4h-6z\" fill=\"#ffbd87\"/><circle cx=\"17\" cy=\"32\" r=\"8\" fill=\"#252c38\" stroke=\"#fff\" stroke-width=\"1.2\"/><circle cx=\"47\" cy=\"32\" r=\"8\" fill=\"#252c38\" stroke=\"#fff\" stroke-width=\"1.2\"/><circle cx=\"17\" cy=\"32\" r=\"3.7\" fill=\"#bbc6d4\"/><circle cx=\"47\" cy=\"32\" r=\"3.7\" fill=\"#bbc6d4\"/><path d=\"M35 9v8\" stroke=\"#6b9dc4\" stroke-width=\"1.6\"/><path d=\"M29 22h7\" stroke=\"#a81c2a\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>";
 el.append(face,movement,speedEl);el.onclick=e=>{e.stopPropagation();openOwnSocial();};
 meMarker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(q).addTo(cityMap);refreshMyAvatar();
 }else meMarker.setLngLat(q);

}
function updateMapPosition(p){
 if(!cityMap||mapLeaving||document.hidden||!mapGps.enabled)return;
 const q=[p.coords.longitude,p.coords.latitude],accuracy=p.coords.accuracy,now=p.timestamp||Date.now();mapGps.received=Date.now();
 if(!Number.isFinite(q[0])||!Number.isFinite(q[1])||!Number.isFinite(accuracy))return;geoarTrack('gps_ready','','',true);
 let speed=Number.isFinite(p.coords.speed)&&p.coords.speed>=0?p.coords.speed:null;
 if(speed===null&&mapGps.fix&&accuracy<=35&&mapGps.fix.accuracy<=35){
 const dt=(now-mapGps.fix.t)/1000,d=mapGpsDistance(mapGps.fix.q,q);
 if(dt>=1&&dt<=20&&d>Math.max(7,(accuracy+mapGps.fix.accuracy)*.45))speed=d/dt;
 }
 speed=filterMapSpeed(mapGps.speedGate,speed,accuracy,now);
 placeSelfMarker(q);markSelfStale(false);
 setSelfMovement(speed);
 const prev=mapGps.trail[mapGps.trail.length-1];if(prev&&now-prev.t>30000)mapGps.trail=[];if(accuracy<=45&&(!prev||mapGpsDistance(prev.q,q)>=Math.max(6,accuracy*.45)))mapGps.trail.push({q,t:now});
 mapGps.trail=mapGps.trail.filter(t=>now-t.t<120000).slice(-80);drawMapTrail();
 if(!window.urbanDemoActive?.()&&!routeDisplayed()&&mapLayer!=='routes'){if(!mapGps.fix)cityMap.flyTo({center:q,zoom:16});else if(mapGps.follow)cityMap.easeTo({center:q,duration:450});}
 mapGps.fix={q,t:now,accuracy};if(routeStarted&&routeIsActive()&&mapMarkersReady&&!routeOriginLoading&&!routeApproachLoading&&accuracy<=50&&Date.now()-routeOriginRefreshAt>=45000&&(!routeOrigin||mapGpsDistance(routeOrigin,q)>120))captureRouteOrigin();processAutoTourFix({lat:q[1],lon:q[0],t:now,accuracy});try{sessionStorage.setItem(GPS_FIX,JSON.stringify(mapGps.fix));}catch{}mapLocationBusy=false;scheduleMapLayout();
 mapNotice('Ты на карте · ±'+Math.round(accuracy)+' м'+(speed!==null?' · '+Math.round(speed*3.6)+' км/ч':'')+' · '+(myUser?.visibility==='public'?(myUser.exactPublic?'точная позиция открыта':'приблизительная позиция открыта'):myUser?.visibility==='friends'?'позиция видна друзьям':'позиция только тебе'));
 publishMapPosition();
}
function publishStatus(message){
 mapGps.publishError=message||'';
 const el=$('gpsPublishStatus');if(!el)return;
 el.textContent=message||(!myUser||myUser.visibility==='private'?'Позиция не передаётся другим.':mapGps.publishAt?'GPS передан серверу: '+new Date(mapGps.publishAt).toLocaleTimeString('ru-RU'):'Ожидаем свежие координаты…');
}
function canPublishFix(f,now=Date.now()){
 return !!f&&Array.isArray(f.q)&&f.q.length===2&&Number.isFinite(f.q[0])&&Number.isFinite(f.q[1])&&Number.isFinite(f.accuracy)&&f.accuracy>=0&&f.accuracy<=500&&Number.isFinite(f.t)&&f.t<=now+2000&&now-f.t<=30000;
}
async function publishMapPosition(force=false){
 if(!myUser||!['public','friends'].includes(myUser.visibility)||!mapGps.enabled||document.hidden||mapLeaving)return;
 if(mapGps.publishing){if(force)mapGps.publishAgain=true;return;}
 const fix=mapGps.fix;
 if(!canPublishFix(fix)){if(force)publishStatus('Ждём свежую позицию GPS.');return;}
 if(!force&&Date.now()-mapGps.lastPublish<15000)return;
 const epoch=authEpoch,owner=myUser.id;mapGps.publishing=true;mapGps.lastPublish=Date.now();
 try{
  const result=await profileRequest('/api/location','PUT',{lat:fix.q[1],lon:fix.q[0],accuracy:fix.accuracy});
  if(epoch!==authEpoch||myUser?.id!==owner)return;
  if(myUser.exactPublic===true&&result.exactPublic!==true){publishStatus('Сервер не подтвердил точную GPS. Проверь версию backend.');return;}
  mapGps.publishAt=result.locationAt||new Date().toISOString();publishStatus('');
 }catch(e){
  if(epoch===authEpoch&&myUser?.id===owner){publishStatus('GPS не передан: '+e.message);if(e.status===401)restoreProfile();}
 }finally{
  mapGps.publishing=false;
  if(mapGps.publishAgain){mapGps.publishAgain=false;publishMapPosition(true);}
 }
}
function startMapTracking(manual=false){
 if(!cityMap||mapLeaving||!mapMarkersReady||!navigator.geolocation){if(manual)mapNotice('Геолокация пока недоступна');return;}
 if(document.hidden)return;
 if(manual){rememberMapTracking(true);mapGps.follow=true;}
 if(!mapGps.enabled)return;
 $('locateMe').setAttribute('aria-pressed',String(mapGps.follow));
 if(mapGps.watch!==null){if(manual&&mapGps.fix)cityMap.easeTo({center:mapGps.fix.q,zoom:Math.max(cityMap.getZoom(),16)});return;}
 if(!mapGps.fix){
  const cached=readMapFix();
  if(cached){mapGps.fix=cached;placeSelfMarker(cached.q);markSelfStale(true);cityMap.jumpTo({center:cached.q,zoom:Math.max(cityMap.getZoom(),16)});scheduleMapLayout();}
  else mapGps.follow=true;
 }
 $('locateMe').setAttribute('aria-pressed',String(mapGps.follow));
 mapGps.speedGate={count:0,t:0};mapLocationBusy=true;
 mapNotice(mapGps.fix?'Последняя позиция · обновляем GPS…':'Определяем твоё местоположение…');
 const generation=++mapGps.generation;
 mapGps.watch=navigator.geolocation.watchPosition(p=>{
  if(generation===mapGps.generation)updateMapPosition(p);
 },e=>{
  if(generation!==mapGps.generation||mapLeaving||document.hidden)return;
  if(e.code===1){disableMapTracking();mapNotice('Геолокация отключена. Проверь разрешения.');renderRoutePanel();return;}
  // Timeout or a temporary unavailable fix is not a user opt-out.
  mapLocationBusy=false;markSelfStale(true);mapGps.speedGate={count:0,t:0};
  mapNotice(mapGps.fix?'Последняя позиция · ждём GPS…':'Ждём сигнал GPS…');
 },{enableHighAccuracy:true,timeout:15000,maximumAge:2000});
 mapGps.timer=setInterval(()=>{
  if(!cityMap)return;
  mapGps.trail=mapGps.trail.filter(t=>Date.now()-t.t<120000);drawMapTrail();
  if(meMarker&&Date.now()-mapGps.received>15000){
   markSelfStale(true);mapGps.speedGate={count:0,t:0};
   if($('mapNotice').textContent.startsWith('Ты на карте'))mapNotice('Последняя позиция · ждём GPS…');
  }
 },5000);
}
$('locateMe').onclick=()=>{
 if(mapGps.enabled&&mapGps.follow&&mapGps.watch!==null)disableMapTracking();
 else startMapTracking(true);
};
function resumeMapTracking(){
 if(!document.hidden&&!mapLeaving&&mapGps.enabled)startMapTracking();
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)pauseMapTracking();
 else resumeMapTracking();
});
addEventListener('pageshow',e=>{if(e.persisted)resumeMapTracking();});
// Screen-space collision layout. People never participate in zoom filtering.
let mapLayoutFrame=null,mapLayoutFull=false,mapMoveLayoutAt=-Infinity;
function mapPinSize(zoom){
 return Math.round(clamp(32+(zoom-12)*4,30,54));
}
function chooseMapPins(candidates,obstacles,zoom){
 const accepted=obstacles.slice(),visible=new Set(),size=mapPinSize(zoom);
 const ordered=candidates.slice().sort((a,b)=>Number(!!b.mustShow)-Number(!!a.mustShow)||Number(!!b.fixedAnchor)-Number(!!a.fixedAnchor)||b.priority-a.priority||a.minZoom-b.minZoom||String(a.id).localeCompare(String(b.id)));
 for(const p of ordered){
  p.offset=[0,0];if(zoom<p.minZoom)continue;
  const radius=size/2+3,overlap=accepted.some(q=>Math.abs(p.x-q.x)<radius+q.r&&Math.abs(p.y-q.y)<radius+q.r);
  // Geographic anchors are immutable. Optional low-priority markers can hide, never drift.
  if(overlap&&!p.fixedAnchor&&!p.mustShow)continue;
  visible.add(p.id);accepted.push({x:p.x,y:p.y,r:radius});
 }
 return visible;
}
function applyPinOffset(m){
 if(m.offsetKey!=='0,0'){m.offsetKey='0,0';m.marker.setOffset([0,0]);}
 m.el.querySelector('.pinDisplacement')?.remove();
}

const touristRoutes=[{"id":"heart","title":"Сердце Новгорода","desc":"От Софийской площади через Детинец к Волхову — главные символы города.","detail":"Начните с кофе или завтрака рядом с Софийской площадью. Посетите Музей изобразительных искусств и сквер Рахманинова, пройдите через парк в Детинец. В северной части Кремля познакомьтесь с Музеем письменности, Владычной палатой и Софийским собором, затем осмотрите звонницу, Тысячелетие России и музейные экспозиции. Завершите прогулку у Монумента Победы. Можно разделить маршрут на несколько дней: пройденные достопримечательности сохраняются.","duration":"2–4 часа без длительных экскурсий","theme":"История · первый визит","color":"#e73742","ids":["680000000000000000000005","680000000000000000000015","68000000000000000000000d","680000000000000000000001","68000000000000000000001b","680000000000000000000004","680000000000000000000002","680000000000000000000019","680000000000000000000003","680000000000000000000018","68000000000000000000000c"],"food":[{"id":"690000000000000000000009","title":"На Сенной","before":"680000000000000000000005","note":"Кофе и завтрак перед прогулкой"}],"cover":"680000000000000000000001"},{"id":"trade","title":"Торговая сторона","desc":"От Антониева монастыря до древнего Торга: фрески, купеческая история и Ганза.","detail":"Начните на севере Торговой стороны у Антониева монастыря, затем пройдите к храму Фёдора Стратилата на Ручью. На Ильиной улице осмотрите Спас Преображения и Знаменский собор, познакомьтесь с музыкальными древностями. После обеда в купеческом особняке спускайтесь к ансамблю Ярославова дворища, храмам древнего Торга, Ганзейскому фонтану и белой аркаде на берегу Волхова. Посещения музеев и храмов планируйте по их расписанию.","duration":"3–5 часов с остановками","theme":"История · культура","color":"#2563eb","ids":["68000000000000000000000f","680000000000000000000024","680000000000000000000009","68000000000000000000000a","68000000000000000000001d","680000000000000000000029","680000000000000000000008","680000000000000000000007","680000000000000000000025","68000000000000000000001a"],"food":[{"id":"690000000000000000000008","title":"Дом Берга","note":"Русская кухня в купеческом особняке · обед","before":"680000000000000000000029"}],"cover":"68000000000000000000001a"},{"id":"evening","title":"Вечерний Новгород","desc":"От Великой улицы через Софийскую набережную и вечерний Детинец к памятнику Александру Невскому.","detail":"Начните на Великой улице у драмтеатра. Пройдите мимо гостиницы «Интурист», сверните к Волхову и продолжайте прогулку вдоль Софийской набережной к фонтану Садко. Затем пройдите через Кремлёвский парк и Детинец к пешеходному мосту. На Торговой стороне посетите Ярославово дворище у аркады Гостиного двора и Уставшую туристку. Продолжите прогулку по набережной Александра Невского, при желании остановитесь во «Фрегате Флагман» и завершите маршрут у памятника Александру Невскому. Осматривайте театр с общественных участков; доступность дорожек и подсветки зависит от сезона.","duration":"2–4 часа · ужин во «Фрегате Флагман» по желанию","theme":"Панорамы · вечер","color":"#e77b13","ids":["680000000000000000000021","680000000000000000000020","68000000000000000000001e","68000000000000000000000d","680000000000000000000001","68000000000000000000000e","68000000000000000000001a","68000000000000000000001f","68000000000000000000002c","68000000000000000000002d"],"food":[{"id":"690000000000000000000005","title":"Фрегат Флагман","after":"68000000000000000000002c","note":"Ужин на Волхове · остановка по желанию"}],"cover":"680000000000000000000001","photoTheme":"evening"},{"id":"origins","title":"К истокам Руси","desc":"От оборонительной башни к Витославлицам, истоку Волхова и Рюрикову городищу.","detail":"Два самостоятельных этапа. Сначала Алексеевская башня, церковь Благовещения в Аркажах (внешний осмотр), Витославлицы, обед, Юрьев монастырь и Перынский скит. Затем — Спас на Нередице и Рюриково городище на другом берегу. Между этапами потребуется объезд через город: прямой автомобильной переправы у Перынского скита нет. Вторая часть подходит для отдельной поездки. Сохраняйте прогресс и возвращайтесь к маршруту в удобное время.","duration":"Полдня или два отдельных выезда","theme":"Загородная прогулка · история","color":"#239a60","ids":["68000000000000000000000b","68000000000000000000002a","680000000000000000000010","680000000000000000000011","680000000000000000000014","680000000000000000000013","680000000000000000000012"],"food":[{"id":"69000000000000000000000a","title":"Юрьевское подворье","note":"Региональная русская кухня · обед рядом с музеем","before":"680000000000000000000011"}],"cover":"680000000000000000000010","defaultMode":"car","stageAfter":"680000000000000000000014"},{"id":"family","title":"Новгород с детьми","desc":"Фарфор, музейные открытия, берестяные грамоты, былины и сладкая пауза.","detail":"Начните в сквере Воинской славы, затем отправляйтесь в Музейный цех фарфора и ансамбль Десятинного монастыря. По пути к Кремлю осмотрите церковь Власия и сделайте перерыв на семейный обед. В Детском музейном центре и музейных экспозициях познакомьтесь с прошлым Новгорода, рассмотрите памятник Тысячелетию России и древние грамоты. Завершите прогулку у фонтана Садко, в парке и кондитерской. Необязательно посещать все музеи за день: выбирайте занятия по возрасту ребёнка.","duration":"3–5 часов или несколько прогулок","theme":"Семья · интерактив","color":"#b05b45","ids":["68000000000000000000002b","680000000000000000000023","680000000000000000000022","680000000000000000000028","68000000000000000000001c","680000000000000000000018","680000000000000000000003","68000000000000000000001b","68000000000000000000001e","68000000000000000000000d"],"food":[{"id":"69000000000000000000000d","title":"Тепло","note":"Семейный обед","before":"68000000000000000000001c"},{"id":"690000000000000000000003","title":"ХочуТорт","after":"68000000000000000000000d","note":"Десерт и отдых после прогулки"}],"cover":"68000000000000000000001c"}];

let selectedRoute=null,routeMode='walk',routeFood=true,routeShown=false,routeStarted=false,routeFitPending=false,routeOriginRefreshAt=0,routeCatalogOpen=false,routeStopsOpen=false,routeResult=null,routeResultKey='',routeRequestKey='',routeRequestEpoch=0,routeError='',routeParkingMarkers=[];
const routeCache=new Map();


