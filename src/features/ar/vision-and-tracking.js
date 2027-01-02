function setCvState(text){cvState=text;lastStatus=-Infinity;}
function stopWorker(){if(visionWorker)visionWorker.terminate();visionWorker=null;clearTimeout(workerBootTimer);clearTimeout(workerJobTimer);workerReady=false;refsReady=false;workerPending=null;workerResult=null;lastQueued=-Infinity;}
function resetWorkerSearch(){workerGeneration++;workerResult=null;cvConfirmed=null;lastQueued=-Infinity;}
// Keep the worker alive when turning visual tracking off; ignore stale results.
function loadWorkerRefs(){
 if(!workerReady||!visionWorker)return;
 const owner=visionWorker,gen=workerGeneration;
 Promise.all(references.map(ref=>new Promise((resolve,reject)=>{
  const im=new Image();im.onload=()=>{try{const ca=document.createElement('canvas');ca.width=im.naturalWidth;ca.height=im.naturalHeight;const ctx=ca.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0);resolve({id:ref.id,W:ca.width,H:ca.height,rgba:ctx.getImageData(0,0,ca.width,ca.height).data.buffer,region:ref.region,anchor:ref.anchor,size:ref.size});}catch(e){reject(e);}};im.onerror=()=>reject(Error('Фото не прочитано'));im.src=ref.photo;
 }))).then(items=>{if(visionWorker!==owner)return;owner.postMessage({type:'refs',items,generation:gen},items.map(r=>r.rgba));}).catch(e=>setCvState('Ошибка эталона: '+e.message));
}
function initCv(legacy=(new URLSearchParams(location.search).get('engine')==='orb'?false:'template')){
 if(visionWorker)return;
 const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
 try{visionWorker=new Worker(url);}catch(e){setCvState('Worker недоступен: '+e.message);return;}finally{URL.revokeObjectURL(url);}
 const owner=visionWorker;setCvState(legacy?'Запуск локального поиска…':'Загрузка OpenCV в Worker…');
 owner.onmessage=e=>{
  if(visionWorker!==owner)return;const m=e.data;
  if(m.type==='notice'){setCvState(m.message);return;}
  if(m.type==='ready'){clearTimeout(workerBootTimer);workerReady=true;workerMode=m.mode;setCvState(m.mode+' · подготовка фото');loadWorkerRefs();return;}
  if(m.type==='refs'){refsReady=true;cvDiag.refs=m.features;setCvState(workerMode+' готов');return;}
  if(m.type==='error'){setCvState('Ошибка: '+m.message);return;}
  if(m.type==='result'){
   clearTimeout(workerJobTimer);const job=workerPending;workerPending=null;
   if(!job||m.id!==job.id||m.generation!==workerGeneration)return;
   cvDiag=m.diag;cvLastMs=m.ms;
   if(m.best)workerResult={...m.best,frame:job.frame,received:performance.now()};
   else{workerResult=null;cvConfirmed=null;}
   lastStatus=-Infinity;
  }
 };
 owner.onerror=e=>{if(visionWorker!==owner)return;stopWorker();setCvState('Worker: '+(e.message||'ошибка'));if(!legacy)initCv(true);};
 workerBootTimer=setTimeout(()=>{if(visionWorker===owner&&!workerReady){stopWorker();if(!legacy)initCv(true);else setCvState('Лёгкий поиск не запустился');}},12000);
 owner.postMessage({type:'init',legacy});
}
function captureSearch(){
 if(!v.videoWidth||!v.videoHeight)return null;
 // Limit the analysis image, not the camera preview.
 const k=workerMode==='TEMPLATE'?Math.min(1,240/w,420/h):Math.min(1,640/w,960/h),W=Math.round(w*k),H=Math.round(h*k);
 if(searchCanvas.width!==W||searchCanvas.height!==H){searchCanvas.width=W;searchCanvas.height=H;}
 const cover=Math.max(W/v.videoWidth,H/v.videoHeight),dw=v.videoWidth*cover,dh=v.videoHeight*cover;
 searchCtx.drawImage(v,(W-dw)/2,(H-dh)/2,dw,dh);
 return {W,H,rgba:searchCtx.getImageData(0,0,W,H).data.buffer};
}
function alignResult(result,f){
 const old=result.frame;
 if(old.W!==f.W||old.H!==f.H)return null;
 const pairs=[];
 for(const p of result.points.slice(0,24)){
  const q=patchSearch(old.gray,f.gray,f.W,f.H,p.x,p.y,p.x,p.y,16);
  if(q)pairs.push({x:p.x,y:p.y,u:q.x,v:q.y});
 }
 const m=robustMotion(pairs);if(!m)return null;
 const p=q=>({x:m.a*q.x-m.b*q.y+m.tx,y:m.b*q.x+m.a*q.y+m.ty});
 return {...result,frame:undefined,anchor:p(result.anchor),ref:p(result.ref),region:transformRegion(m,result.region),size:result.size*m.scale,points:m.points,W:f.W,H:f.H,kx:f.kx,ky:f.ky,gray:f.gray};
}
function recognize(f,t,geo){
 if(!visionWorker)initCv();
 let result=null;
 if(workerResult){const incoming=workerResult;workerResult=null;if(performance.now()-incoming.received<1200)result=alignResult(incoming,f);}
 if(workerReady&&refsReady&&!workerPending&&t-lastQueued>(lock?1500:700)){
  const hi=captureSearch();
  if(hi){
   const id=++workerJob,gen=workerGeneration,owner=visionWorker,copy=f.gray.slice();
   lastQueued=t;lastReference=t;workerPending={id,frame:f};
   owner.postMessage({type:'search',id,generation:gen,f:{W:f.W,H:f.H,kx:f.kx,ky:f.ky,gray:copy.buffer},hi},[copy.buffer,hi.rgba]);
   workerJobTimer=setTimeout(()=>{if(visionWorker===owner&&workerPending?.id===id){stopWorker();if(workerMode==='ORB')initCv('template');else setCvState('Поиск превысил лимит времени');}},7000);
  }
 }
 if(!result)return null;
 if(!lock&&(result.engine==='TEMPLATE'||result.count<18)){
  const prev=cvConfirmed;cvConfirmed={id:result.referenceId,anchor:result.anchor,t};
  if(!prev||prev.id!==result.referenceId||t-prev.t>3500||Math.hypot(result.anchor.x-prev.anchor.x,result.anchor.y-prev.anchor.y)>Math.max(30,result.size*.5))return null;
 }
 cvConfirmed=null;return result;
}
function cvStatus(){if(workerMode==='TEMPLATE')return cvState+' · сходство '+Math.round((cvDiag.score||0)*100)+'% · '+cvLastMs+' мс'+(cvDiag.error?' · '+cvDiag.error:'');return cvState+' · точки '+(cvDiag.refs||0)+' / '+(cvDiag.live||0)+' · пары '+(cvDiag.bestPairs||0)+' · подтверждено '+(cvDiag.bestInliers||0)+' · '+cvLastMs+' мс'+(cvDiag.error?' · '+cvDiag.error:'');}
function updateVision(t,geo){
 if(!visual)return;
 if(geo.dist>radius){if(lock)resetVision('Вне радиуса');visionMessage='Вне радиуса';return;}
 if(visionLost&&!references.length)return;
 if(t-lastVisionTime<(lock?90:180)||v.currentTime===lastVideoTime)return;
 lastVisionTime=t;lastVideoTime=v.currentTime;
 if(!lock&&references.length&&(!workerReady||!refsReady)){visionMessage='Подготовка поиска…';return;}
 if(!lock&&!pendingTap&&!geo.visible&&!references.length){visionMessage='Наведи на здание';return;}
 try{
 const f=captureGray();if(!f)return;
 const {gray,W,H,kx,ky}=f;
 if(references.length&&!pendingTap){
  if(!lock){
   const found=recognize(f,t,geo);
   if(found){lock=found;visionLost=false;badFrames=0;lastPhotoConfirm=t;correctionCandidate=null;visionMessage='ФОТО · '+found.count+' совпадений';return;}
   visionMessage='Поиск здания по '+references.length+' фото…';return;
  }
 }
 if(!lock||pendingTap){
  const tap=pendingTap;pendingTap=null;
  const anchor=tap?{x:tap.x*kx,y:(tap.y-Math.max(30,geo.size*.32))*ky}:{x:geo.px*kx,y:geo.py*ky};
  const ref=tap?{x:tap.x*kx,y:tap.y*ky}:{x:anchor.x,y:anchor.y+Math.max(22,geo.size*ky*.65)};
  const size=geo.size*kx;
  const points=grayFeatures(gray,W,H,trackRegion(ref,size,W,H));
  if(points.length<7){visionMessage='Мало деталей — наведи на фасад';return;}
  lock={anchor,ref,size,gray,points,W,H,kx,ky,count:points.length};badFrames=0;visionMessage='ЗАХВАТ · '+points.length+' точек';return;
 }
 if(lock.W!==W||lock.H!==H){resetVision('Поворот экрана — новый захват');return;}
 const pairs=[];
 for(const p of lock.points){
  const q=patchSearch(lock.gray,gray,W,H,p.x,p.y);if(!q)continue;
  const back=patchSearch(gray,lock.gray,W,H,q.x,q.y,p.x,p.y,5);
  if(back&&Math.hypot(back.x-p.x,back.y-p.y)<1.9)pairs.push({x:p.x,y:p.y,u:q.x,v:q.y});
 }
 const m=robustMotion(pairs);
 if(!m){
  if(++badFrames>=2){lock=null;visionLost=true;resetWorkerSearch();lastReference=-Infinity;refCandidate=null;visionMessage=references.length?'ПОТЕРЯН · ищем фото':'ПОТЕРЯН · нажми на фасад';}
  else visionMessage='Слабый захват…';
  return;
 }
 badFrames=0;
 const project=p=>({x:m.a*p.x-m.b*p.y+m.tx,y:m.b*p.x+m.a*p.y+m.ty});
 let anchor=project(lock.anchor),ref=project(lock.ref),size=clamp(lock.size*m.scale,12,440*kx);let region=lock.region?transformRegion(m,lock.region):null;const referenceId=lock.referenceId;
 if(ref.x<8||ref.x>W-8||ref.y<8||ref.y>H-8){lock=null;visionLost=true;resetWorkerSearch();lastReference=-Infinity;refCandidate=null;visionMessage=references.length?'ВНЕ КАДРА · ищем фото':'ВНЕ КАДРА · нажми на фасад';return;}
 let points=m.points;
 if(points.length<14){
  const fresh=grayFeatures(gray,W,H,region||trackRegion(ref,size,W,H));
  for(const p of fresh){if(points.every(q=>Math.hypot(q.x-p.x,q.y-p.y)>9))points.push(p);if(points.length>=24)break;}
 }
 lock={anchor,ref,size,gray,points,W,H,kx,ky,count:m.count,region,referenceId};
 if(referenceId){
 const found=recognize(f,t,geo);
 if(found){
 const dx=found.anchor.x-anchor.x,dy=found.anchor.y-anchor.y,gap=Math.hypot(dx,dy),prev=correctionCandidate;
 if(gap<Math.max(18,size*.35)){
  const k=.55;found.anchor={x:anchor.x+dx*k,y:anchor.y+dy*k};found.size=size+(found.size-size)*k;lock=found;lastPhotoConfirm=t;correctionCandidate=null;
 }else if(prev&&prev.id===found.referenceId&&t-prev.t<3200&&Math.hypot(dx-prev.dx,dy-prev.dy)<Math.max(15,size*.25)){
  lock=found;lastPhotoConfirm=t;correctionCandidate=null;
 }else{correctionCandidate={id:found.referenceId,dx,dy,t};}
 }
 }
 if(referenceId&&t-lastPhotoConfirm>10000){lock=null;visionLost=true;resetWorkerSearch();lastReference=-Infinity;refCandidate=null;correctionCandidate=null;visionMessage='Проверяем фасад заново';return;}
 visionMessage=(lock.referenceId?'ФОТО + ':'')+'ТРЕКЕР · '+lock.count+' точек';
 }catch(e){lock=null;visionLost=true;visionMessage='Ошибка визуального захвата';console.warn(e);}
}
function setVisual(value){visual=value;resetVision(value?'Наведи на здание':'ВЫКЛ');$('visual').textContent='Визуал: '+(value?'ВКЛ':'ВЫКЛ');$('visual').setAttribute('aria-pressed',String(value));lastStatus=-Infinity;}
$('visual').onclick=()=>{if(adminLab&&adminToken)setVisual(!visual);};
v.addEventListener('click',e=>{if(!adminLab||!visual||!active||!geoView||references.length)return;resetVision('Захват фасада…');pendingTap={x:e.clientX,y:e.clientY};});

let bubbleWidth=24,minBubblePx=136,renderWidth=null,renderSizeTime=null;
function desiredBubbleWidth(distance,viewport,widthM,minPx){
 const cap=Math.max(1,Math.min(440,viewport*.62));
 const floor=Math.min(cap,minPx);
 const focal=w>0?arCameraFocal()*viewport/w:viewport/(2*Math.tan(65*D/2));
 return Math.max(floor,Math.min(cap,focal*widthM/Math.max(1,distance)));
}
function getRenderWidth(t,q){
 // Use the filtered GPS position even when the comparison toggle shows raw GPS.
 const p=displayPos||pos,phi=(p.latitude+target.lat)*D/2;
 const distance=Math.hypot((target.lon-p.longitude)*D*R*Math.cos(phi),(target.lat-p.latitude)*D*R);
 const wanted=desiredBubbleWidth(Math.hypot(distance,height-AR_CAMERA_HEIGHT),w,bubbleWidth,minBubblePx);
 if(renderWidth===null||renderSizeTime===null)renderWidth=wanted;
 else {const dt=clamp((t-renderSizeTime)/1000,0,.2);renderWidth+=(wanted-renderWidth)*(1-Math.exp(-dt/1.2));}
 renderSizeTime=t;
 return clamp(renderWidth,Math.min(minBubblePx,w*.62,440),Math.min(w*.62,440));
}

let arSelected=null,arSelectedDistance=NaN,arGuideActive=false,arGuidePaused=false,arSpeechEpoch=0,arGuideUtterance=null,arGuideBoundaryTimer=null,arFocusCandidate='',arFocusSince=0,arDismissUntil=0,arTourCandidate=null,arTourBackoff=0;
const arMarkerNodes=new Map();
const legacyFacadeId='670000000000000000000001';let facadeLocalCache=null;
function isAdminFacade(o){return !!adminToken&&o?.id===legacyFacadeId&&o.demo===true;}
function localFacadeRefs(o){
 if(!isAdminFacade(o))return [];
 try{
  const key='geoar.refs.v1:'+o.coords[1].toFixed(6)+','+o.coords[0].toFixed(6);
  if(facadeLocalCache?.key===key)return facadeLocalCache.rows;
  const saved=JSON.parse(localStorage.getItem(key)||'[]');const rows=Array.isArray(saved)?saved.slice(0,6).filter(r=>r&&r.anchor&&r.region&&Array.isArray(r.points)&&r.points.length>=12&&typeof r.photo==='string'):[];facadeLocalCache={key,rows};return rows;
 }catch{return [];}
}
let arRouteCacheAt=-Infinity,arRouteCache=[];let arLastPinLayout=-Infinity;
function arAdminRefresh(){
 if(!adminToken)return;
 $('arAdminNorth').disabled=!rotation||arNeedsNorth(rotation);
 $('arFovValue').textContent=arFov.toFixed(1)+'°';
 $('arFovAuto').textContent=arFovLocked?'FOV: фикс.':'FOV: авто';
 $('arCrossToggle').textContent='Крестик: '+(arTestCross?'ВКЛ':'ВЫКЛ');
 const test=arAimTarget?.o; $('arBubbleValue').textContent=isAdminFacade(test)?arObjectHeight(test).toFixed(1)+' м':'Тестовый объект';
 $('arHeightValue').textContent=AR_CAMERA_HEIGHT.toFixed(1)+' м';
 $('arPitchValue').textContent=arManualPitch.toFixed(0)+'°';
 $('arAdminAim').disabled=!rotation||arNeedsNorth(rotation)||!arAimTarget||!pos;
 const m=$('arAdminSmooth'),vbtn=$('arAdminVision'),mag=$('arAdminMagnetic'),flow=$('arAdminFlow');
 flow.textContent='Трекер сцены: '+(arFlowEnabled?'ВКЛ':'ВЫКЛ');flow.setAttribute('aria-pressed',String(arFlowEnabled));
 m.textContent='Фильтр: '+(smoothing?'ВКЛ':'ВЫКЛ');m.setAttribute('aria-pressed',String(smoothing));
 vbtn.textContent='Фото: '+(arVisionDisabled?'ВЫКЛ':'ВКЛ');vbtn.setAttribute('aria-pressed',String(!arVisionDisabled));
 mag.textContent='Поправка севера: '+(arDeclinationEnabled?'ВКЛ':'ВЫКЛ');mag.setAttribute('aria-pressed',String(arDeclinationEnabled));
 $('arAdminOffset').textContent=(arManualCorrection>0?'+':'')+Math.round(arManualCorrection)+'°';
 const head=rotation?az(basis().forward[0],basis().forward[1]):NaN,raw=rawRotation?az(basis(rawRotation,false).forward[0],basis(rawRotation,false).forward[1]):NaN;
 $('arAdminReadout').textContent=sensorNote+'\nКамера: '+(Number.isFinite(head)?Math.round(head)+'°':'—')+' · датчик с поправкой: '+(Number.isFinite(raw)?Math.round(raw)+'°':'—')+'\nПоправка магнитного севера: '+(magneticCorrection(rawRotation)/D).toFixed(1)+'° · GPS: '+(rawPos?('±'+Math.round(rawPos.accuracy)+' м'):'—')+'\n'+(arVisionDisabled?'Режим GPS + компас':visionMessage+' · эталонов: '+references.length)+(references.length&&!arVisionDisabled?'\n'+cvStatus():'')+(arSensorRaw?'\nα '+Math.round(arSensorRaw.a)+'° β '+Math.round(arSensorRaw.b)+'° γ '+Math.round(arSensorRaw.g)+'° · компас '+(arSensorRaw.heading===null?'—':Math.round(arSensorRaw.heading)+'°')+'\nПривязка: '+(arCompassAnchor?(arCompassAnchor.anchored?'устойчивая':'предварительная'):'—')+' · FOV≈ '+Math.round(2*Math.atan(w/(2*arCameraFocal()))/D)+'°':'')+(arCompassAnchor?'\nСмещение компаса: '+(arCompassAnchor.offset/D).toFixed(1)+'° · '+arCompassAnchor.samples+' замеров · разброс '+(arCompassAnchor.spread/D).toFixed(1)+'°':'')+'\nGPS: '+arGpsState.mode+(rawPos&&pos?' · сдвиг '+separation(rawPos,pos).toFixed(1)+' м · опора ±'+Math.round(pos.accuracy)+' м':'')+(arManualAim?'\nРучная привязка к объекту':'')+(arObjectDebug?'\n'+arObjectDebug:'')+(arRouteDebug?'\nАзимуты точек: '+arRouteDebug:'')+'\nСцена: '+arFlowStatus+' · Δ азимут '+(arFlowYaw/D).toFixed(1)+'° · Δ наклон '+(arFlowPitch/D).toFixed(1)+'°';
}
$('arAdminReanchor').onclick=()=>{if(!adminToken)return;correction=0;arManualCorrection=0;arResetOrientation();lastStatus=-Infinity;$('status').hidden=false;$('status').textContent=arNorthHint;};
function arSetFov(value){if(!adminToken)return;arFov=clamp(value,35,85);arFovLocked=true;arFovSamples=[];arResetFlow(false);arAdminRefresh();}
$('arFovMinus').onclick=()=>arSetFov(arFov-3);
$('arFovPlus').onclick=()=>arSetFov(arFov+3);
$('arFovValue').onclick=()=>arSetFov(65);
$('arFovAuto').onclick=()=>{if(!adminToken)return;arFovLocked=!arFovLocked;arFovSamples=[];arResetFlow(false);arAdminRefresh();};
$('arCrossToggle').onclick=()=>{if(!adminToken)return;arTestCross=!arTestCross;arAdminRefresh();};
function arChangeBubble(n){if(!adminToken)return;const o=arAimTarget?.o;if(!isAdminFacade(o))return;arTestHeight=clamp(arObjectHeight(o)+n,0,100);arAdminRefresh();}
$('arBubbleMinus').onclick=()=>arChangeBubble(-1);
$('arBubblePlus').onclick=()=>arChangeBubble(1);
$('arBubbleValue').onclick=()=>{if(!adminToken)return;arTestHeight=null;arAdminRefresh();};
function arSetHeight(n){if(!adminToken)return;AR_CAMERA_HEIGHT=clamp(n,.5,100);arAdminRefresh();}
function arSetPitch(n){if(!adminToken)return;arManualPitch=clamp(n,-30,30);arResetFlow(false);arAdminRefresh();}
$('arHeightMinus').onclick=()=>arSetHeight(AR_CAMERA_HEIGHT-1);
$('arHeightPlus').onclick=()=>arSetHeight(AR_CAMERA_HEIGHT+1);
$('arHeightValue').onclick=()=>arSetHeight(1.5);
$('arPitchUp').onclick=()=>arSetPitch(arManualPitch-1);
$('arPitchDown').onclick=()=>arSetPitch(arManualPitch+1);
$('arPitchValue').onclick=()=>arSetPitch(0);
$('arAdminAim').onclick=()=>{
 if(!adminToken||!rotation||arNeedsNorth(rotation)||!arAimTarget||!pos)return;
 const q=arAimTarget;
 if(!Number.isFinite(q.bearing))return;
 arResetFlow();arManualCorrection=0;correction=0;
 const b=basis(rawRotation||rotation,false);
 correction=wrap(Math.atan2(b.forward[0],b.forward[1])-q.bearing*D);
 arManualAim=true;arAdminRefresh();
};
function arAdminSetOffset(n){if(!adminToken)return;arManualCorrection=clamp(n,-90,90);arResetFlow();arAdminRefresh();}
$('arAdminSettings').onclick=()=>{if(!adminToken)return;const open=$('arAdminPanel').hidden;$('arAdminPanel').hidden=!open;$('arAdminSettings').setAttribute('aria-expanded',String(open));if(open)arAdminRefresh();};
$('arAdminClose').onclick=()=>{$('arAdminPanel').hidden=true;$('arAdminSettings').setAttribute('aria-expanded','false');};
$('arAdminSmooth').onclick=()=>{if(adminToken){smoothing=!smoothing;arResetFlow();arAdminRefresh();}};
$('arAdminFlow').onclick=()=>{if(adminToken){arFlowEnabled=!arFlowEnabled;arResetFlow();arAdminRefresh();}};
$('arAdminVision').onclick=()=>{if(!adminToken)return;arVisionDisabled=!arVisionDisabled;if(arVisionDisabled)setVisual(false);else if(references.length){initCv();setVisual(true);if(workerReady){refsReady=false;loadWorkerRefs();}}autoScanAt=-Infinity;arAdminRefresh();};
$('arAdminMagnetic').onclick=()=>{if(adminToken){arDeclinationEnabled=!arDeclinationEnabled;arResetFlow();arAdminRefresh();}};
$('arAdminLeft').onclick=()=>arAdminSetOffset(arManualCorrection+2);
$('arAdminRight').onclick=()=>arAdminSetOffset(arManualCorrection-2);
$('arAdminReset').onclick=()=>{if(adminToken){correction=0;arManualAim=false;arAdminSetOffset(0);}};
$('arAdminNorth').onclick=()=>{if(!adminToken||!rotation||arNeedsNorth(rotation))return;arResetFlow();const b=basis();correction=wrap(correction+Math.atan2(b.forward[0],b.forward[1]));arManualAim=false;arAdminRefresh();};
function arDistanceText(d){return Number.isFinite(d)?(d>=1000?(d/1000).toFixed(1).replace('.',',')+' км':Math.max(1,Math.round(d))+' м'):'Расстояние уточняется';}
function arGuideText(o){return (touristGuideTexts[o.id]||o.description||'').trim();}
function arStopSpeech(){
 arSpeechEpoch++;clearTimeout(arGuideBoundaryTimer);arGuideBoundaryTimer=null;arGuideActive=false;arGuidePaused=false;arGuideUtterance=null;
 if('speechSynthesis' in window)window.speechSynthesis.cancel();
 $('arGuide').hidden=true;$('arStopGuide').hidden=true;$('arMore').hidden=false;$('arListen').textContent='▷ Слушать';
}
function arClearSelection(){
 arStopSpeech();arSelected=null;arSelectedDistance=NaN;arFocusCandidate='';arDismissUntil=performance.now()+1400;
 $('arPanel').hidden=true;$('arDetails').hidden=true;$('arMore').setAttribute('aria-expanded','false');$('arAim').hidden=false;
}
function arSelect(o,d){
 if(!o)return;
 if(arSelected?.id===o.id){if(Number.isFinite(d))arSelectedDistance=d;return;}
 arStopSpeech();arSelected=o;arSelectedDistance=d;$('arActivityActions').hidden=!o.activityEnabled;$('arClaimActivity').hidden=!o.activityEnabled;$('arActivityStatus').textContent='';$('arClaimActivity').disabled=false;$('arClaimActivity').textContent='Завершить активность';
 $('arPlaceTitle').textContent=o.title;$('arPlaceDistance').textContent=arDistanceText(d);$('arPanel').hidden=false;$('arAim').hidden=true;$('status').hidden=true;
 $('arListen').hidden=!arGuideText(o);$('arDetails').hidden=true;$('arMore').setAttribute('aria-expanded','false');$('arVisitMessage').textContent='';
}
function arUpdateVisit(){
 const o=arSelected,btn=$('arVisit');$('arActivityActions').hidden=!o?.activityEnabled;$('arClaimActivity').hidden=!o?.activityEnabled;btn.hidden=!isTourLandmark(o);
 if(btn.hidden)return;
 const visited=tourPlaceVisited(o.id);btn.disabled=visited||tourActionBusy;btn.textContent=visited?'✓ Посещено':tourTestActive()?'Я здесь был · тест':'Я здесь был';
}
function arStartGuide(){
 const o=arSelected;if(!o)return;
 if(arGuideActive){
  if(arGuidePaused){window.speechSynthesis.resume();arGuidePaused=false;$('arListen').textContent='Ⅱ Пауза';}
  else{window.speechSynthesis.pause();arGuidePaused=true;$('arListen').textContent='▷ Продолжить';}
  return;
 }
 const full=arGuideText(o);if(!full)return;
 if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined'){
  arOpenDetails();$('arVisitMessage').textContent='Озвучка недоступна на этом устройстве. Текст можно прочитать здесь.';return;
 }
 arStopSpeech();const epoch=++arSpeechEpoch;arGuideActive=true;arGuidePaused=false;
 $('arDetails').hidden=true;$('arMore').setAttribute('aria-expanded','false');$('arMore').hidden=true;$('arGuide').hidden=false;$('arStopGuide').hidden=false;$('arListen').textContent='Ⅱ Пауза';$('arTranscript').textContent='';
 const parts=full.match(/[^.!?…]+[.!?…]*/g)?.map(v=>v.trim()).filter(Boolean)||[full];
 const speech=window.speechSynthesis;
 function play(i){
  if(epoch!==arSpeechEpoch||!arGuideActive)return;
  if(i>=parts.length){arGuideActive=false;arGuidePaused=false;arGuideUtterance=null;$('arListen').textContent='▷ Повторить';$('arMore').hidden=false;$('arStopGuide').hidden=false;$('arAudioProgress').textContent='Рассказ завершён';return;}
  const line=parts[i],u=new SpeechSynthesisUtterance(line);arGuideUtterance=u;u.lang='ru-RU';u.rate=.91;
  const voice=speech.getVoices().find(v=>/^ru(?:-|_)/i.test(v.lang));if(voice)u.voice=voice;
  let boundaries=false,fallback=false;
  u.onstart=()=>{if(epoch!==arSpeechEpoch)return;$('arAudioProgress').textContent=(i+1)+' / '+parts.length+' · Можно опустить телефон';$('arTranscript').textContent=line.split(/\s+/)[0];clearTimeout(arGuideBoundaryTimer);arGuideBoundaryTimer=setTimeout(()=>{if(epoch===arSpeechEpoch&&!boundaries){fallback=true;$('arTranscript').textContent=line;}},850);};
  u.onboundary=e=>{if(epoch!==arSpeechEpoch||fallback||!Number.isFinite(e.charIndex))return;boundaries=true;const rest=line.slice(e.charIndex),word=rest.match(/^\S+/)?.[0]||'';$('arTranscript').textContent=line.slice(0,Math.min(line.length,e.charIndex+Math.max(e.charLength||0,word.length,1)));};
  u.onend=()=>{if(epoch!==arSpeechEpoch)return;clearTimeout(arGuideBoundaryTimer);$('arTranscript').textContent=line;play(i+1);};
  u.onerror=()=>{if(epoch!==arSpeechEpoch)return;arStopSpeech();arOpenDetails();$('arVisitMessage').textContent='Не удалось запустить озвучку. Текст доступен здесь.';};
  speech.speak(u);
 }
 play(0);
}
function arOpenDetails(){
 const o=arSelected;if(!o)return;
 $('arDetails').hidden=false;$('arMore').setAttribute('aria-expanded','true');$('arDetailText').textContent=arGuideText(o)||o.description||'Информация о месте';
 const img=$('arDetailPhoto');img.onload=null;img.onerror=null;img.hidden=true;img.removeAttribute('src');loadActivePlacePhoto(img,o,false,()=>{img.hidden=true;});
 arUpdateVisit();
}
$('arBack').onclick=()=>goMap();
$('arHelp').onclick=()=>{const show=$('arHelpText').hidden;$('arHelpText').hidden=!show;$('arHelp').setAttribute('aria-expanded',String(show));};
$('arPanelClose').onclick=arClearSelection;
$('arListen').onclick=arStartGuide;
$('arStopGuide').onclick=arStopSpeech;
$('arMore').onclick=()=>{if($('arDetails').hidden)arOpenDetails();else{$('arDetails').hidden=true;$('arMore').setAttribute('aria-expanded','false');}};
$('arShowOnMap').onclick=()=>goMap(arSelected);
$('arVisit').onclick=async()=>{
 const o=arSelected;if(!isTourLandmark(o)||tourPlaceVisited(o.id)||tourActionBusy)return;
 if(!myUser&&!tourTestActive()){$('arVisitMessage').textContent='Открой профиль на карте, чтобы сохранить посещение.';return;}
 if(!tourProgressLoaded&&!tourTestActive())await loadTourProgress();
 if(!tourProgressLoaded&&!tourTestActive()){$('arVisitMessage').textContent='Не удалось загрузить посещения.';return;}
 $('arVisit').disabled=true;$('arVisitMessage').textContent=tourTestActive()?'Тестируем посещение…':'Проверяем GPS…';
 await submitTourVisit(o);if(arSelected?.id!==o.id)return;
 arUpdateVisit();$('arVisitMessage').textContent=tourPlaceVisited(o.id)?'Посещение подтверждено.':cardVisitMessage||tourProgressMessage||'Не удалось подтвердить посещение.';
};
function processArTourFix(p){
 if(!publicAR||!active||tourTestActive()||!myUser||!tourProgressLoaded||tourActionBusy||document.hidden||routeDisplayed()&&!routeStarted||Date.now()<arTourBackoff)return;
 const fix={lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy,t:p.timestamp};
 if(!Number.isFinite(fix.accuracy)||fix.accuracy>35){arTourCandidate=null;return;}
 const o=nearestTourLandmark(fix,null,true);
 if(!o||tourPlaceVisited(o.id)){arTourCandidate=null;return;}
 if(!arTourCandidate||arTourCandidate.id!==o.id||fix.t-arTourCandidate.t>45000){arTourCandidate={id:o.id,t:fix.t};return;}
 if(fix.t-arTourCandidate.t>=12000){arTourCandidate=null;arTourBackoff=Date.now()+15000;submitTourVisit(o,fix,true);}
}
function renderArPins(placed){
 const keep=new Set();
 if(!arGuideActive)for(const p of placed){
  if(p.facadeBubble)continue;
  const id=p.o.id;keep.add(id);let el=arMarkerNodes.get(id);
  if(!el){
   el=document.createElement('button');el.type='button';el.className='arWorldPin';const orb=document.createElement('span'),caption=document.createElement('span');orb.className='arPinOrb';caption.className='arPinCaption';el.append(orb,caption);
   el.onclick=()=>{const q=el._arPoint;if(q)arSelect(q.o,q.dist);};
   $('arMarkers').append(el);arMarkerNodes.set(id,el);
  }
  el._arPoint=p;const selected=arSelected?.id===id;
  el.classList.toggle('route',!!p.entry);el.classList.toggle('next',!!p.next);el.classList.toggle('selected',selected);
  const label=p.entry?String(p.entry.number):p.o.icon;
  const text=(p.entry&&p.dist>1800&&!p.next&&!selected?'':p.o.title+' · ')+arDistanceText(p.dist);
  if(el.firstElementChild.textContent!==label)el.firstElementChild.textContent=label;
  if(el.lastElementChild.textContent!==text)el.lastElementChild.textContent=text;
  if(el.getAttribute('aria-label')!==p.o.title+', '+arDistanceText(p.dist))el.setAttribute('aria-label',p.o.title+', '+arDistanceText(p.dist));
  el.style.transform='translate3d('+Math.round(p.px-52)+'px,'+Math.round(p.py-24)+'px,0) scale('+p.scale.toFixed(2)+')';
 }
 for(const [id,el] of arMarkerNodes)if(!keep.has(id)){el.remove();arMarkerNodes.delete(id);}
}
function publicFrame(t){
 const status=$('status');
 if(!pos||!rotation){geoarExposure('ar_impression',[]);$('arRouteInfo').hidden=true;status.hidden=!!arSelected;status.textContent=!pos?'Определяем местоположение…':'Определяем направление камеры…';return;}
 if(arNeedsNorth(rotation)){
  renderArPins([]);$('arRouteInfo').hidden=true;status.hidden=false;status.textContent=arNorthHint;
  if(adminToken&&!$('arAdminPanel').hidden&&t-lastStatus>250){lastStatus=t;arAdminRefresh();}
  return;
 }
 const b=basis(),f=arCameraFocal(),candidates=[];
 if(t-arRouteCacheAt>400){arRouteCacheAt=t;arRouteCache=routeDisplayed()?routeItinerary(selectedRoute,routeFood,routeStarted&&!tourIsDone()):[];}
 const routeEntries=arRouteCache,entries=new Map(routeEntries.filter(e=>e.o).map(e=>[e.o.id,e])),next=routeEntries.find(e=>e.o)?.o?.id;
 for(const o of worldOnMap()){
  if((o.demo&&!isAdminFacade(o))||!o.ar)continue;
  const phi=(pos.latitude+o.coords[1])*D/2;
  const q=[(o.coords[0]-pos.longitude)*D*R*Math.cos(phi),(o.coords[1]-pos.latitude)*D*R,arObjectHeight(o)-AR_CAMERA_HEIGHT];
  const dist=Math.hypot(q[0],q[1]),entry=entries.get(o.id);
  if(dist>(entry?20000:arPlaceRange(o.radius)))continue;
  const physicalZ=dot(q,b.forward),size=desiredBubbleWidth(Math.hypot(dist,arObjectHeight(o)-AR_CAMERA_HEIGHT),w,o.width,110);
  const physical={px:w/2+f*dot(q,b.right)/Math.max(physicalZ,.01),py:h/2-f*dot(q,b.up)/Math.max(physicalZ,.01),size,dist,visible:false};physical.visible=arHorizontalFront(q,b)&&physicalZ>1&&physical.px>-size/2&&physical.px<w+size/2&&physical.py>-size/2&&physical.py<h+size/2;
  // Route beacons use the same physical projection as other places.
   const z=physicalZ,px=physical.px,py=physical.py;
   const scale=entry?clamp(1.18/(1+dist/1700),.55,1.18):clamp(1.18-dist/450,.55,1.18);
  const inFront=arHorizontalFront(q,b)&&z>1;
   // Non-route AR objects remain drawable until their full footprint leaves the camera.
   const visible=inFront&&(entry?px>30&&px<w-30&&py>Math.max(routeEntries.length?155:100,h*.13)&&py<h-95:arRectIntersects(isAdminFacade(o)?arBubbleBounds(px,py,size,!!o.assetUrl||o.type==='bonus'||o.mode==='hologram'):arPinBounds(px,py,scale,arSelected?.id===o.id),w,h));
  const facing=arHorizontalFront(q,b)&&physicalZ>1&&Math.abs(physical.px-w/2)<w*.85&&Math.abs(physical.py-h/2)<h*.85;
  const score=(Math.abs(physical.px-w/2)/w+Math.abs(physical.py-h*.43)/h)*100+dist*.12-(o.id===publicPreferred?20:0);
  candidates.push({o,px,py,size,scale,dist,visible,facing,score,entry,next:o.id===next,physical,bearing:az(q[0],q[1])});
 }
 if(t-autoScanAt>850&&!arGuideActive&&!arVisionDisabled){
  autoScanAt=t;const options=candidates.filter(p=>(p.facing||isAdminFacade(p.o))&&p.dist<=p.o.radius&&(p.o.arReferences?.length||isAdminFacade(p.o)&&localFacadeRefs(p.o).length)).sort((a,b)=>Number(isAdminFacade(b.o))-Number(isAdminFacade(a.o))||(b.o.id===arSelected?.id)-(a.o.id===arSelected?.id)||a.score-b.score);
  const current=options.find(p=>p.o.id===chosenWorld?.id),best=options[0];
  if(!current||(!lock&&best&&best.o.id!==current.o.id&&(isAdminFacade(best.o)&&!isAdminFacade(current.o)||best.score+14<current.score)&&t-autoTargetAt>2500)){
   const desired=best?.o||null;if(desired?.id!==chosenWorld?.id){selectPublicReference(desired);autoTargetAt=t;}
  }
 }
 const tracked=candidates.find(p=>p.o.id===chosenWorld?.id);
 if(tracked&&visual&&references.length&&!arGuideActive){geoView=tracked.physical;updateVision(t,tracked.physical);}
 const placed=[];
 const ordered=candidates.slice().sort((a,b)=>(b.o.id===arSelected?.id)-(a.o.id===arSelected?.id)||Number(b.next)-Number(a.next)||Number(!!b.entry)-Number(!!a.entry)||a.dist-b.dist);
 for(const p of ordered){
  if(isAdminFacade(p.o)){
   const confirmed=!arTestCross&&p.o.id===chosenWorld?.id&&visual&&lock?.referenceId&&!badFrames;
   if(confirmed){const px=lock.anchor.x/lock.kx,py=lock.anchor.y/lock.ky,ss=clamp(lock.size/lock.kx,70,Math.min(w*.8,440));if(arRectIntersects(arBubbleBounds(px,py,ss,!!p.o.assetUrl||p.o.type==='bonus'||p.o.mode==='hologram'),w,h)){drawObject(p.o,px,py,ss,t,p.dist);placed.push({...p,px,py,rect:{x:px-ss*.5,y:py-ss*.5,w:ss,h:ss*.8},facadeBubble:true});}}
   else if(p.visible&&(arTestCross||arVisionDisabled||!p.o.arReferences?.length&&!localFacadeRefs(p.o).length)){drawObject(p.o,p.px,p.py,p.size,t,p.dist);placed.push({...p,rect:{x:p.px-p.size*.5,y:p.py-p.size*.5,w:p.size,h:p.size*.8},facadeBubble:true});}
   continue;
  }
  if(p.o.id===chosenWorld?.id&&visual&&lock&&!badFrames&&p.dist<=65){
   p.px=lock.anchor.x/lock.kx;p.py=lock.anchor.y/lock.ky;
   p.visible=p.entry?p.px>30&&p.px<w-30&&p.py>100&&p.py<h-95:arRectIntersects(arPinBounds(p.px,p.py,p.scale,arSelected?.id===p.o.id),w,h);
  }
  if(!p.visible)continue;
  const rect={x:p.px-48*p.scale,y:p.py-25*p.scale,w:96*p.scale,h:84*p.scale};
  if(placed.some(q=>rect.x<q.rect.x+q.rect.w&&rect.x+rect.w>q.rect.x&&rect.y<q.rect.y+q.rect.h&&rect.y+rect.h>q.rect.y))continue;
  p.rect=rect;placed.push(p);if(placed.length>=6)break;
 }
 // Only existing, explicitly configured AR media are drawn. No fabricated 3D geometry.
 const selected=candidates.find(p=>p.o.id===arSelected?.id);
 if(arSelected&&!selected)arSelectedDistance=mapGpsDistance([pos.longitude,pos.latitude],arSelected.coords);
 if(selected){arSelectedDistance=selected.dist;const img=worldImage(selected.o);if(img&&selected.visible){const hh=clamp(selected.size*.45,50,180),ww=Math.min(w*.55,hh*img.naturalWidth/img.naturalHeight);x.save();x.globalAlpha=selected.o.mode==='hologram'?.72:1;x.drawImage(img,selected.px-ww/2,selected.py-hh-32,ww,hh);x.restore();}}
 if(t-arLastPinLayout>=33){arLastPinLayout=t;renderArPins(placed);}
 if(!arSelected&&t>arDismissUntil){
  const focus=placed.filter(p=>!p.facadeBubble&&p.dist<=p.o.radius&&Math.abs(p.px-w/2)<w*.24&&Math.abs(p.py-h*.43)<h*.17).sort((a,b)=>a.score-b.score)[0];
  if(focus?.o.id!==arFocusCandidate){arFocusCandidate=focus?.o.id||'';arFocusSince=t;}
  else if(focus&&t-arFocusSince>650)arSelect(focus.o,focus.dist);
 }
 if(t-lastStatus>250){
  lastStatus=t;arRouteDebug=placed.filter(p=>p.entry).map(p=>p.entry.number+': '+Math.round(p.bearing)+'°').join(' · ');
   if(adminToken){
    arAimTarget=candidates.find(p=>p.o.id===arSelected?.id)||candidates.find(p=>isAdminFacade(p.o))||candidates.find(p=>p.o.id===publicPreferred)||candidates.filter(p=>p.facing).sort((a,b)=>a.score-b.score)[0]||null;
    const a=arAimTarget,drawn=a&&placed.find(p=>p.o.id===a.o.id);
    arObjectDebug=a?a.o.title+' · '+Math.round(a.dist)+' м · азимут '+Math.round(a.bearing)+'°\nБабл: '+(drawn?Math.round(drawn.px)+', '+Math.round(drawn.py)+' px':'вне кадра')+' · GPS-проекция '+Math.round(a.physical.px)+', '+Math.round(a.physical.py):'Объект не выбран';
    if(!$('arAdminPanel').hidden)arAdminRefresh();
   }geoarExposure('ar_impression',arGuideActive?[]:placed.map(p=>p.o.id));
  const info=$('arRouteInfo'),nextPoint=candidates.find(p=>p.next),head=az(b.forward[0],b.forward[1]);
  info.hidden=!routeDisplayed()||arGuideActive;
  if(!info.hidden){
   $('arRouteName').textContent=selectedRoute.title+' · '+(routeStarted&&!tourIsDone()?'Маршрут начат':'Предпросмотр');
   if(nextPoint){
    const phi=(pos.latitude+nextPoint.o.coords[1])*D/2,dx=(nextPoint.o.coords[0]-pos.longitude)*D*R*Math.cos(phi),dy=(nextPoint.o.coords[1]-pos.latitude)*D*R;
    const turn=wrap((az(dx,dy)-head)*D)/D;
    $('arRouteArrow').firstElementChild.style.transform='rotate('+Math.round(turn)+'deg)';
    const instruction=nextPoint.visible?'В кадре':Math.abs(turn)>25?(turn>0?'Повернись вправо':'Повернись влево'):'Подними или опусти камеру';
    $('arRouteHint').textContent=nextPoint.o.title+' · '+arDistanceText(nextPoint.dist)+' · '+instruction+' · Меток: '+placed.filter(p=>p.entry).length;
   }else{$('arRouteArrow').firstElementChild.style.transform='';$('arRouteHint').textContent=routeEntries.length?'Точки маршрута вне радиуса 20 км или ещё загружаются':'Загружаем точки маршрута…';}
  }
  if(arSelected){$('arPlaceDistance').textContent=arDistanceText(arSelectedDistance);status.hidden=true;if(!$('arDetails').hidden)arUpdateVisit();}
  else{status.hidden=false;const facade=candidates.find(p=>isAdminFacade(p.o));status.textContent=facade?(facade.o.id===chosenWorld?.id?(references.length?'Тестовый фасад · '+visionMessage+' · эталонов: '+references.length:storageNote||'Загружаем эталоны фасада…'):'Тестовый фасад · эталонов: '+(facade.o.arReferences?.length||localFacadeRefs(facade.o).length)+' · '+(facade.o.arReferences?.length||localFacadeRefs(facade.o).length?'Наведи на здание':'Нет фото для распознавания · GPS')):placed.length?'Наведи камеру или нажми на метку':routeEntries.length?'Поверни телефон по стрелке маршрута':worldLoadState==='loading'?'Ищем места рядом…':worldLoadState==='error'?'Не удалось загрузить места. Проверь интернет.':candidates.length?'Повернись в сторону достопримечательностей':'Пока нет AR-объектов поблизости';}
 }
}

function selectPublicReference(o){
 sharedRefEpoch++;stopWorker();setVisual(false);references.length=0;refId=0;refScope='';storageNote='';
 chosenWorld=o;
 if(!o){target=null;return;}
 target={lat:o.coords[1],lon:o.coords[0]};height=o.height;radius=o.radius;bubbleWidth=o.width;
 $('lat').value=String(o.coords[1]);$('lon').value=String(o.coords[0]);
 refScope=scopeKey();if(isAdminFacade(o)&&!o.arReferences?.length){const saved=localFacadeRefs(o);if(saved.length){references.push(...saved);storageNote='локальные эталоны тестового фасада';refreshRefs();initCv();setVisual(true);if(workerReady){refsReady=false;loadWorkerRefs();}return;}}
 loadSharedReferences(o);
}
function frame(t){if(!active)return;requestAnimationFrame(frame);updateFilters(t);arFlowUpdate(t);x.clearRect(0,0,w,h);
if(publicAR){publicFrame(t);return;}
if(arNeedsNorth(rotation)){$('status').textContent=arNorthHint;$('status').hidden=false;return;}
 if(!pos||!target||!rotation){$('status').innerHTML='<strong>PullUp! 0.41 · DEMO</strong><br>'+(gpsError||(!pos?'Ожидаем GPS…':'Ожидаем датчики ориентации…'));return;}
const q=delta(), dist=Math.hypot(q[0],q[1]), b=basis(), head=az(b.forward[0],b.forward[1]), dest=az(q[0],q[1]);// Fixed height for repeatable comparison; no artificial bobbing.
const z=dot(q,b.forward), f=arCameraFocal(), px=w/2+f*dot(q,b.right)/Math.max(z,.01),py=h/2-f*dot(q,b.up)/Math.max(z,.01);
const size=getRenderWidth(t,q);
let shown=false,mainRect=null;let visible=arHorizontalFront(q,b)&&z>1&&px>-size/2&&px<w+size/2&&py>-size/2&&py<h+size/2;
visible=visible&&dist<=radius;geoView={px,py,size,visible,dist};
updateVision(t,geoView);
if(visual&&lock&&dist<=radius){
 const ax=lock.anchor.x/lock.kx,ay=lock.anchor.y/lock.ky,ss=size;
 if(!badFrames&&ax>-ss/2&&ax<w+ss/2&&ay>-ss/2&&ay<h+ss/2){bubble(ax,ay,ss,t);shown=true;mainRect={x:ax-ss*.5,y:ay-ss*.6,w:ss,h:ss*.84};}
}else if(visual&&references.length){/* photo mode: never show unconfirmed advertisement */}else if(visible){bubble(px,py,size,t);shown=true;mainRect={x:px-size*.5,y:py-size*.6,w:size,h:size*.84};}else{const diff=((dest-head+540)%360)-180;x.fillStyle='#152017d9';roundRect(w/2-92,h*.72,184,38,19);x.fill();x.fillStyle='#baff76';x.font='bold 14px system-ui';x.textAlign='center';x.fillText(Math.abs(diff)<12?'Подними / опусти камеру':diff>0?'Повернись вправо →':'← Повернись влево',w/2,h*.72+24);}
nearbyWorldInCamera(t,b,f,mainRect);
if(t-lastStatus>250){
 lastStatus=t;
 const rawBasis=basis(rawRotation,false), rawHead=az(rawBasis.forward[0],rawBasis.forward[1]);
 const drift=separation(rawPos,displayPos);
 $('status').innerHTML='<strong>PullUp! 0.41 · '+(smoothing?'ФИЛЬТР':'БЕЗ ФИЛЬТРА')+'</strong><br>Объект: '+Math.round(dist)+' м · азимут '+Math.round(dest)+'°<br>Камера: '+Math.round(head)+'° · датчик: '+Math.round(rawHead)+'°<br>GPS ±'+Math.round(rawPos.accuracy)+' м · разница позиций '+drift.toFixed(1)+' м<br>Отброшено GPS: '+rejected+' · '+(shown?'Бабл в кадре':'Бабл скрыт')+'<br>'+sensorNote+'<br><strong>Источник: '+(visual?(lock?(lock.referenceId?'ФОТО #'+(references.findIndex(r=>r.id===lock.referenceId)+1)+' + ТРЕКЕР':'ТРЕКЕР БЕЗ ФОТО'):(references.length?'ПОИСК ФОТО':'GPS + КОМПАС')):'GPS + КОМПАС')+'</strong><br>Визуал: '+visionMessage+'<br>Эталонов: '+references.length+' · радиус '+radius+' м · бабл '+Math.round(size)+' px'+(references.length?'<br>'+cvStatus():'');
}
}
$('cal').onclick=()=>{if(!adminLab||!adminToken||!rotation)return;if(visual)resetVision();const b=basis();const yaw=Math.atan2(b.forward[0],b.forward[1]);correction+=yaw;};
$('smooth').onclick=()=>{if(!adminLab||!adminToken)return;smoothing=!smoothing;$('smooth').textContent='Фильтр: '+(smoothing?'ВКЛ':'ВЫКЛ');$('smooth').setAttribute('aria-pressed',String(smoothing));lastStatus=-Infinity;};
$('reset').onclick=()=>{if(!adminLab||!adminToken)return;active=false;resetVision();stopWorker();if(watch!==null){navigator.geolocation.clearWatch(watch);watch=null;}if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}v.srcObject=null;removeEventListener('deviceorientationabsolute',orientation,true);removeEventListener('deviceorientation',orientation,true);x.clearRect(0,0,w,h);$('start').disabled=false;$('status').hidden=true;$('controls').hidden=true;$('setup').hidden=false;};
$('start').onclick=async()=>{if(!adminLab&&!publicAR)return;if(adminLab){loadScope();if(editing)return;}else{$('arPublicError').hidden=true;$('status').hidden=false;$('status').textContent='Открываем камеру…';$('controls').hidden=false;}const a=$('lat').value.trim(),b=$('lon').value.trim(),la=Number(a.replace(',','.')),lo=Number(b.replace(',','.'));height=Number($('height').value);radius=Number($('radius').value);bubbleWidth=Number($('bubbleWidth').value);minBubblePx=Number($('minBubblePx').value);if(!Number.isFinite(bubbleWidth)||bubbleWidth<1||bubbleWidth>200||!Number.isFinite(minBubblePx)||minBubblePx<100||minBubblePx>240){$('err').textContent='Ширина бабла: 1–200 м, минимум: 100–240 px';return;}renderWidth=null;renderSizeTime=null;if(!Number.isFinite(radius)||radius<10||radius>1000){$('err').textContent='Радиус от 10 до 1000 м';return;}if(!!a!==!!b||(a&&(!Number.isFinite(la)||!Number.isFinite(lo)||Math.abs(la)>85||Math.abs(lo)>180))||!Number.isFinite(height)||height<-20||height>100){$('err').textContent='Проверь координаты и высоту';return;}fixed=adminLab&&!!a;if(fixed)target={lat:la,lon:lo};if(!isSecureContext){if(publicAR){$('arPublicErrorText').textContent='Для камеры необходимо защищённое соединение.';$('arPublicError').hidden=false;$('status').hidden=true;}else $('err').textContent='Нужен HTTPS';return;}$('start').disabled=true;
try{if(typeof DeviceOrientationEvent!=='undefined'&&typeof DeviceOrientationEvent.requestPermission==='function'){const perm=await DeviceOrientationEvent.requestPermission();if(perm!=='granted')throw Error('Разреши доступ к датчикам движения');}
arResetOrientation();arGpsReset();addEventListener('deviceorientationabsolute',orientation,true);addEventListener('deviceorientation',orientation,true);
stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}},audio:false});v.srcObject=stream;await v.play();if(publicAR)geoarTrack('ar_ready',publicPreferred||'');watch=navigator.geolocation.watchPosition(gps,e=>{gpsError='GPS: '+e.message},{enableHighAccuracy:true,maximumAge:1000,timeout:20000});$('setup').hidden=true;$('status').hidden=false;$('controls').hidden=false;active=true;if(adminLab&&references.length){initCv();setVisual(true);}requestAnimationFrame(frame);
}catch(e){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;removeEventListener('deviceorientationabsolute',orientation,true);removeEventListener('deviceorientation',orientation,true);if(publicAR){geoarTrack('ar_error',publicPreferred||'');$('status').hidden=true;$('arPublicErrorText').textContent='Разреши доступ к камере, геопозиции и датчикам движения в настройках браузера.';$('arPublicError').hidden=false;}else $('err').textContent='Ошибка запуска: '+e.message;$('start').disabled=false;}};
addEventListener('pagehide',()=>{if(publicAR)arStopSpeech();active=false;resetVision();stopWorker();if(watch!==null)navigator.geolocation.clearWatch(watch);if(stream)stream.getTracks().forEach(t=>t.stop());});

