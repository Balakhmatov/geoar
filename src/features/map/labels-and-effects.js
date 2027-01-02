const PLACE_LABEL_MIN_ZOOM=14;
function mapLabelOverlaps(a,b,gap=2){return a.left<b.right+gap&&a.right>b.left-gap&&a.top<b.bottom+gap&&a.bottom>b.top-gap;}
function ensurePlaceName(m){
 let label=m.el.querySelector('.placeName');
 if(!label){label=document.createElement('span');label.className='placeName';label.setAttribute('aria-hidden','true');label.textContent=m.o.title;m.el.append(label);}
 return label;
}
function layoutPlaceNames(zoom,visible,container){
 const names=[];
 for(const m of worldMarkers){
  if(m.o.kind==='people')continue;
  const show=zoom>=PLACE_LABEL_MIN_ZOOM&&visible.has(m.o.id);
  if(show)names.push({m,label:ensurePlaceName(m)});
  else m.el.querySelector('.placeName')?.classList.remove('is-visible');
 }
 if(!names.length)return;
 // Measure only visible pins and labels, then resolve label collisions without hiding pins.
 const occupied=[];
 for(const m of worldMarkers){
  if(m.el.hidden||m.el.getAttribute('aria-pressed')==='true')continue;
  occupied.push(m.el.getBoundingClientRect());
  if(m.o.kind==='people'){
   const name=m.el.querySelector('.personName');if(name&&!name.hidden)occupied.push(name.getBoundingClientRect());
  }
 }
 if(meMarker&&!meMarker.getElement().hidden)occupied.push(meMarker.getElement().getBoundingClientRect());
 const area=container.getBoundingClientRect();
 const bounds=names.map(({m,label})=>({m,label,box:label.getBoundingClientRect()}));
 bounds.sort((a,b)=>b.m.o.priority-a.m.o.priority||String(a.m.o.id).localeCompare(String(b.m.o.id)));
 for(const {label,box} of bounds){
  const outside=box.left<area.left+3||box.right>area.right-3||box.top<area.top+3||box.bottom>area.bottom-3;
  if(outside||occupied.some(r=>mapLabelOverlaps(box,r))){label.classList.remove('is-visible');continue;}
  label.classList.add('is-visible');
  occupied.push(box);
 }
}

const placeFxData=new Map(),placeFxFriends=new Map(),placeFxSeen=new Map();
let placeFxTimer=null,placeFxBusy=false,placeFxFriendEpoch=0,placeFxPreview=null;
const fxNames=['stars','here','circle','friends','event'];
const fxAchievementNames=['','Первые свои','Точка притяжения','Городской клуб'];
function fxTier(n){return n>=100?3:n>=50?2:n>=10?1:0;}
function fxCount(v){return Math.max(0,Math.min(99999,Math.floor(Number(v)||0)));}
function fxSeenAt(id){
 if(!placeFxSeen.has(id)){let t=0;try{t=Number(localStorage.getItem('geoar.circleSeen.'+id))||0;}catch{}placeFxSeen.set(id,t);}
 return placeFxSeen.get(id)||0;
}
function fxMarkCircleSeen(id,date){
 const t=Date.parse(date);if(!Number.isFinite(t)||t<=fxSeenAt(id))return;
 placeFxSeen.set(id,t);try{localStorage.setItem('geoar.circleSeen.'+id,String(t));}catch{}scheduleMapLayout();
}
function actualPlaceFx(o){
 const a=placeFxData.get(o.id)||{},fresh=Number(a.circleAt)>fxSeenAt(o.id),tier=fxTier(Math.max(fxCount(a.followers),fxCount(a.peakFollowers)));
 return {tier,here:fxCount(a.here),circle:fresh,friends:placeFxFriends.get(o.id)||[],event:Number(a.eventUntil)>Date.now(),demo:false};
}
function previewPlaceFx(){
 const p=placeFxPreview;
 return {tier:p.flags.has('stars')?p.tier:0,here:p.flags.has('here')?(p.hereCount||12):0,circle:p.flags.has('circle'),friends:p.flags.has('friends')?[{id:'sample1',name:'А',sample:true},{id:'sample2',name:'М',sample:true}]:[],event:p.flags.has('event'),demo:true};
}
function fxSvg(content){
 const el=document.createElementNS('http://www.w3.org/2000/svg','svg');el.setAttribute('viewBox','0 0 100 100');el.setAttribute('aria-hidden','true');el.setAttribute('class','placeFxDisc');el.innerHTML=content;return el;
}
function fxStar(x,y,r,dx1,dy1,dx2,dy2,delay){const k=r*.24;return '<path class="placeFxSpark" style="--spark-x1:'+dx1+'px;--spark-y1:'+dy1+'px;--spark-x2:'+dx2+'px;--spark-y2:'+dy2+'px;--spark-delay:'+delay+'s" d="M'+x+' '+(y-r)+' Q'+(x+k)+' '+(y-k)+' '+(x+r)+' '+y+' Q'+(x+k)+' '+(y+k)+' '+x+' '+(y+r)+' Q'+(x-k)+' '+(y+k)+' '+(x-r)+' '+y+' Q'+(x-k)+' '+(y-k)+' '+x+' '+(y-r)+'Z" fill="#efb43e" stroke="#fff4cc" stroke-width="1"/>';}
function updatePlaceFx(m,zoom){
 const o=m.o,existing=m.el.querySelector('.placeSocialFx');
 const demo=!!adminToken&&placeFxPreview?.id===o.id;
 const eligible=isCommunity(o);
 const data=eligible?(demo?previewPlaceFx():actualPlaceFx(o)):null;
 const tier=String(data?.tier||0);if(m.el.dataset.achievementTier!==tier)m.el.dataset.achievementTier=tier;
 const rankTab=m.el.querySelector('.pinRankTab');
 if(m.el.classList.contains('photoPin')&&Number(tier)>0){
  if(!rankTab){const tab=document.createElement('span');tab.className='pinRankTab';tab.setAttribute('aria-hidden','true');m.el.append(tab);}
  const tab=m.el.querySelector('.pinRankTab');if(tab.dataset.rank!==tier){tab.dataset.rank=tier;tab.replaceChildren();for(let i=0;i<Number(tier);i++){const dot=document.createElement('i');tab.append(dot);}}
 }else rankTab?.remove();
 if(!eligible||m.el.hidden||(!demo&&(mapLayer==='routes'||zoom<13.7))){
  existing?.remove();m.fxSignature='';return;
 }
 const detail=demo||zoom>=15;
 if(!detail){data.friends=[];data.circle=false;if(data.here<3)data.here=0;}
 const signature=JSON.stringify([data.tier,data.here,data.circle,data.friends.map(p=>[p.id,p.name,p.avatarPhoto]),data.event,data.demo]);
 if(existing&&m.fxSignature===signature)return;
 existing?.remove();m.fxSignature=signature;
 if(!data.here&&!data.circle&&!data.friends.length&&!data.event&&!data.demo)return;
 const wrap=document.createElement('span');wrap.className='placeSocialFx';wrap.setAttribute('aria-hidden','true');
 const back=document.createElement('span');back.className='placeFxBack';const front=document.createElement('span');front.className='placeFxFront';
 let backArt='',frontArt='';
 if(data.event){backArt+='<circle cx="50" cy="50" r="54" fill="#f83d42" opacity=".085"/>';frontArt+='<g class="placeFxOrbit"><circle cx="50" cy="50" r="52" stroke="#f83d42" stroke-width="2.5" stroke-dasharray="3 9" opacity=".85" fill="none"/><path d="M50-11l2.8 7.2L60-1l-7.2 2.8L50 9l-2.8-7.2L40-1l7.2-2.8z M-5 72l2 5 5 2-5 2-2 5-2-5-5-2 5-2z M104 68l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#f83d42" stroke="#fff" stroke-width="1"/></g>';}
 if(data.circle){frontArt+='<circle class="placeFxRing" cx="50" cy="50" r="44" stroke="#fff" stroke-width="6" fill="none"/><circle class="placeFxRing" cx="50" cy="50" r="44" stroke="#2563eb" stroke-width="3.7" fill="none"/>';}
 if(data.here){
  const n=data.here>=12?5:data.here>=5?3:2;
  for(let i=0;i<n;i++){
   const angle=-Math.PI*.78+i*2*Math.PI/n;
   const point=(a,r)=>[Math.round(50+Math.cos(a)*r),Math.round(50+Math.sin(a)*r)];
   const a=point(angle,61+i%2*4),b=point(angle+.37,66),c=point(angle-.43,59+i%2*5);
   frontArt+=fxStar(a[0],a[1],i%2===0?11:8.5,b[0]-a[0],b[1]-a[1],c[0]-a[0],c[1]-a[1],-i*1.17);
  }
 }
 if(backArt)back.append(fxSvg(backArt));if(frontArt)front.append(fxSvg(frontArt));
 if(data.here){const count=document.createElement('span');count.className='placeFxHere';count.textContent=data.here>99?'99+':String(data.here);front.append(count);}
 if(data.friends.length){const rail=document.createElement('span');rail.className='placeFxFriends'+(data.here?' hasCount':'');
  for(const p of data.friends.slice(0,2)){const face=document.createElement('span');face.className='placeFxFriend'+(p.sample?' sampleFriend':'');putAvatar(face,p.avatarPhoto||'',p.name);if(!p.sample&&p.id){face.style.pointerEvents='auto';bindProfileLink(face,p,{source:'map'});}rail.append(face);}front.append(rail);}
 if(data.demo){const badge=document.createElement('span');badge.className='placeFxDemo';badge.textContent='ТЕСТ';front.append(badge);}
 wrap.append(back,front);m.el.append(wrap);
}
async function refreshPlaceFx(){
 if(placeFxBusy||mapLeaving||document.hidden)return;
 placeFxBusy=true;const epoch=placeFxFriendEpoch;
 try{
  const res=await fetch('./api/place-activity',{cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(10000):undefined});
  if(res.ok){const rows=await res.json();if(Array.isArray(rows)){placeFxData.clear();for(const a of rows)if(typeof a.id==='string')placeFxData.set(a.id,a);}}
  if(myUser&&!myUser.guest){
   try{const rows=await profileRequest('/api/place-activity/friends');if(epoch===placeFxFriendEpoch&&Array.isArray(rows)){placeFxFriends.clear();for(const row of rows)if(typeof row.id==='string'&&Array.isArray(row.friends))placeFxFriends.set(row.id,row.friends);}}catch{if(epoch===placeFxFriendEpoch)placeFxFriends.clear();}
  }
 }catch{}finally{placeFxBusy=false;scheduleMapLayout();if(communityObject)renderPlaceAchievement();}
}
function startPlaceFx(){clearInterval(placeFxTimer);refreshPlaceFx();placeFxTimer=setInterval(refreshPlaceFx,20000);}
function renderPlaceAchievement(){
 const box=$('communityAchievements');if(!communityObject||!box)return;
 const tier=fxTier(Math.max(Number(communityData?.followers)||0,Number(placeFxData.get(communityObject.id)?.peakFollowers)||0));
 box.hidden=!tier;box.replaceChildren();if(!tier)return;
 const art=document.createElementNS('http://www.w3.org/2000/svg','svg');art.setAttribute('viewBox','0 0 32 32');art.innerHTML='<path d="M16 1l4.2 9.8L31 12l-8 7.3 2 11L16 25l-9 5.3 2-11L1 12l10.8-1.2z" fill="#efb43e" stroke="#db9e24" stroke-width="1"/>';
 const label=document.createElement('span');label.textContent=fxAchievementNames[tier]+' · '+[0,10,50,100][tier]+' подписчиков';box.append(art,label);
}
function closeAdminFx(){placeFxPreview=null;$('adminFxPanel').hidden=true;scheduleMapLayout();}
function focusAdminFxTarget(){
 const o=serverObjects.find(o=>o.id===placeFxPreview?.id);if(!o||!cityMap)return;
 mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');
 filterCity('all');cityMap.easeTo({center:o.coords,zoom:Math.max(16,cityMap.getZoom()),duration:450,offset:[0,-35]});scheduleMapLayout();
}
function renderAdminFx(){
 if(!placeFxPreview)return;
 for(const btn of document.querySelectorAll('[data-fx]'))btn.setAttribute('aria-pressed',String(placeFxPreview.flags.has(btn.dataset.fx)));
 $('adminFxTier').value=String(placeFxPreview.tier);$('adminFxHereCount').value=String(placeFxPreview.hereCount||12);scheduleMapLayout();
}
function openAdminFx(){
 if(!adminToken||adminBusy)return;
 const places=serverObjects.filter(isCommunity);if(!places.length){adminMsg('Сначала дождись загрузки мест.');return;}
 const select=$('adminFxTarget');select.replaceChildren();
 for(const o of places){const option=document.createElement('option');option.value=o.id;option.textContent=o.title;select.append(option);}
 const preferred=places.find(o=>/черчилль|churchill/i.test(o.title))||places.find(o=>o.type==='business')||places[0];
 placeFxPreview={id:preferred.id,tier:2,hereCount:12,flags:new Set(['stars'])};select.value=preferred.id;
 closeAdmin();$('adminFxPanel').hidden=false;renderAdminFx();focusAdminFxTarget();
}

function layoutMapObjects(full=true){
 if(!cityMap||mapLeaving||!mapMarkersReady)return;
 const zoom=cityMap.getZoom(),size=mapPinSize(zoom),canvas=cityMap.getContainer();
 const zoomValue=$('mapZoomValue');const zoomText='Zoom '+zoom.toFixed(2);if(zoomValue.textContent!==zoomText)zoomValue.textContent=zoomText;zoomValue.hidden=!adminToken;
 const w=canvas.clientWidth,h=canvas.clientHeight,obstacles=[],candidates=[];
 const entries=new Map(routeDisplayed()?routeItinerary().map(e=>[e.id,e]):[]);
 const inView=p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=-size&&p.y>=-size&&p.x<=w+size&&p.y<=h+size;
 for(const m of worldMarkers){
  const o=m.o,p=cityMap.project(o.coords),selected=mapSelected?.id===o.id;
  if(o.kind==='people'){
   if(!m.el.hidden&&!selected&&inView(p))obstacles.push({x:p.x,y:p.y,r:26});
   continue;
  }
  if(m.pinSize!==size){m.pinSize=size;m.el.style.setProperty('--pin-size',size+'px');m.el.style.setProperty('--pin-font',Math.round(size*.46)+'px');m.el.style.setProperty('--pin-radius',Math.round(size*.32)+'px');}
  if(layerMatches(o)&&inView(p)&&!selected)candidates.push({id:o.id,fixedAnchor:o.type==='business'&&!o.demo,mustShow:(o.type==='business'&&!o.demo)||(routeDisplayed()&&routeIndex(o)>=0),priority:adminToken&&placeFxPreview?.id===o.id?1000:routeDisplayed()&&routeIndex(o)>=0?100-routeIndex(o):o.priority,minZoom:adminToken&&placeFxPreview?.id===o.id?3:routeDisplayed()&&(routeIndex(o)>=0||routeFoodMatches(o))?3:o.minZoom,x:p.x,y:p.y-(m.el.classList.contains('categoryPin')?size*.52:0)});
 }
 if(meMarker){const q=meMarker.getLngLat(),p=cityMap.project(q);if(inView(p))obstacles.push({x:p.x,y:p.y,r:28});}
 const visible=chooseMapPins(candidates,obstacles,zoom);
 if(adminToken&&placeFxPreview&&candidates.some(p=>p.id===placeFxPreview.id))visible.add(placeFxPreview.id);
 for(const m of worldMarkers)if(m.o.kind!=='people'){
  const show=visible.has(m.o.id),changed=m.el.hidden===show;
  if(changed)m.el.hidden=!show;
  if(!show){if(changed)m.el.querySelector('.placeName')?.classList.remove('is-visible');if(changed||full)updatePlaceFx(m,zoom);continue;}
  if(m.offsetKey!=='0,0')applyPinOffset(m);
  if(changed||full){updateRouteNumber(m,entries);updateTourVisitMarker(m);refreshLandmarkMarkerPhoto(m.el,m.o);updatePlaceFx(m,zoom);}
 }
 if(full)layoutPlaceNames(zoom,visible,canvas);window.urbanMapSocialLayout?.();window.urbanHomeLayout?.();
}
function queueMapLayout(full){
 if(!cityMap||mapLeaving)return;
 mapLayoutFull=mapLayoutFull||full;
 if(mapLayoutFrame!==null)return;
 mapLayoutFrame=requestAnimationFrame(()=>{mapLayoutFrame=null;const complete=mapLayoutFull;mapLayoutFull=false;layoutMapObjects(complete);});
}
function scheduleMapLayout(){queueMapLayout(true);}
function scheduleMovingMapLayout(){const now=performance.now();if(now-mapMoveLayoutAt<80)return;mapMoveLayoutAt=now;queueMapLayout(false);}
function refreshLandmarkMarkerPhoto(el,o){
 if(!el.classList.contains('photoPin'))return;
 const p=activePlacePhoto(o),key=p?.url||'none';if(el.dataset.photoKey===key)return;el.dataset.photoKey=key;
 const placeholder=el.querySelector('.landmarkPhotoPlaceholder');if(!placeholder)return;
 el.querySelector('.pinPhoto')?.remove();placeholder.hidden=false;el.classList.add('landmarkNoPhoto');
 if(!p)return;const img=document.createElement('img');img.className='pinPhoto';img.alt='';img.decoding='async';img.fetchPriority='low';el.append(img);
 loadActivePlacePhoto(img,o,true,()=>{if(el.dataset.photoKey===key)el.classList.add('landmarkNoPhoto');},()=>{if(el.dataset.photoKey===key){placeholder.hidden=true;el.classList.remove('landmarkNoPhoto');}},p);
}
function addWorldMarker(o){const el=document.createElement('button');el.className='worldMarker'+(o.kind==='ai'?' ai':o.type?' '+o.type:'');el.type='button';if(o.kind==='people'){el.classList.add('person');if(o.friend)el.classList.add('friend');const face=document.createElement('span');face.className='personFace';face.style.setProperty('--avatar',o.avatar);putAvatar(face,o.photoAvatar||'',o.title);const dot=document.createElement('span');dot.className='personStatus';face.append(dot);const lastSeen=document.createElement('span');lastSeen.className='personLastSeen';lastSeen.hidden=true;lastSeen.setAttribute('aria-hidden','true');const name=document.createElement('span');name.className='personName';name.textContent=o.title;el.append(face,lastSeen,name);}else if(['history','tourism'].includes(o.type)){
 el.classList.add('photoPin');
 const placeholder=document.createElement('span');placeholder.className='landmarkPhotoPlaceholder';placeholder.textContent='Фото';el.append(placeholder);
 // Defer image requests until this pin is visible.
 }else setCategoryPin(el,o);el.setAttribute('aria-label',o.title);el.setAttribute('aria-pressed','false');el.onclick=e=>{e.stopPropagation();if(adminPicking){finishAdminPick({lng:o.coords[0],lat:o.coords[1]});return;}if(window.urbanHomeOpenPin?.(o))return;selectCityObject(o);};const marker=new maplibregl.Marker({element:el,anchor:o.kind!=='people'&&!el.classList.contains('photoPin')?'bottom':'center'}).setLngLat(o.coords).addTo(cityMap);worldMarkers.push({o,el,marker});if(o.kind!=='people')el.hidden=true;}

function syncWorldMarkers(){
 if(!cityMap||mapLeaving||!mapMarkersReady)return;
 if(mapSelected&&mapSelected.kind!=='people')closeCityCard();
 for(const m of worldMarkers.filter(m=>m.o.kind!=='people'))m.marker.remove();
 worldMarkers=worldMarkers.filter(m=>m.o.kind==='people');
 for(const o of worldOnMap())addWorldMarker(o);
 syncPoiSource();filterCity(mapLayer);if(arMapPlacePending){const place=serverObjects.find(o=>o.id===arMapPlacePending);if(place){arMapPlacePending='';requestAnimationFrame(()=>{if(!cityMap||mapLeaving)return;mapGps.follow=false;cityMap.easeTo({center:place.coords,zoom:16});selectCityObject(place);const u=new URL(location.href);u.searchParams.delete('place');history.replaceState(null,'',u.href);});}}
}
