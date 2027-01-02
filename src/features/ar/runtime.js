
'use strict';
const $=id=>document.getElementById(id), v=$('video'), c=$('canvas'), x=c.getContext('2d'), R=6371000, D=Math.PI/180;
let pos=null, target=null, rotation=null, fixed=false, height=18, gpsError='', sensorNote='', correction=0, stream=null, watch=null, active=false, w=0,h=0;
let arManualCorrection=0,arVisionDisabled=false,arDeclinationEnabled=true;
function cityMagneticDeclination(p){return p&&Math.abs(p.latitude-58.52)<.5&&Math.abs(p.longitude-31.27)<.9?11.8:0;}
function magneticCorrection(source){return arDeclinationEnabled&&source?.magnetic?cityMagneticDeclination(pos||rawPos)*D:0;}
let rawPos=null, filteredPos=null, displayPos=null, rawRotation=null, filteredRotation=null, lastFix=0, lastFrame=0, lastStatus=-Infinity, rejected=0, smoothing=true;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const wrap=v=>Math.atan2(Math.sin(v),Math.cos(v));
function arQMul(a,b){return [a[0]*b[0]-a[1]*b[1]-a[2]*b[2]-a[3]*b[3],a[0]*b[1]+a[1]*b[0]+a[2]*b[3]-a[3]*b[2],a[0]*b[2]-a[1]*b[3]+a[2]*b[0]+a[3]*b[1],a[0]*b[3]+a[1]*b[2]-a[2]*b[1]+a[3]*b[0]];}
function arQZ(a){return [Math.cos(a/2),0,0,Math.sin(a/2)];}
function arQE(a,b,g){return arQMul(arQMul(arQZ(a),[Math.cos(b/2),Math.sin(b/2),0,0]),[Math.cos(g/2),0,Math.sin(g/2),0]);}
function arQDot(a,b){return a.reduce((v,n,i)=>v+n*b[i],0);}
function arQSlerp(a,b,k){let d=arQDot(a,b);if(d<0){b=b.map(n=>-n);d=-d;}d=clamp(d,-1,1);if(d>.9995){const q=a.map((n,i)=>n+(b[i]-n)*k),l=Math.hypot(...q);return q.map(n=>n/l);}const t=Math.acos(d),v=Math.sin(t);return a.map((n,i)=>(n*Math.sin((1-k)*t)+b[i]*Math.sin(k*t))/v);}
function arQBasis(q){const [a,b,c,d]=q;return {right:[1-2*(c*c+d*d),2*(b*c+a*d),2*(b*d-a*c)],up:[2*(b*c-a*d),1-2*(b*b+d*d),2*(c*d+a*b)],forward:[-2*(b*d+a*c),-2*(c*d-a*b),-(1-2*(b*b+c*c))]};}
function arHorizontalFront(q,b){const h=Math.hypot(b.forward[0],b.forward[1]),d=Math.hypot(q[0],q[1]);return d<1||h>.05&&(q[0]*b.forward[0]+q[1]*b.forward[1])>0;}
function arCompassOffset(previous,a,b,g,heading,accuracy,t){
 if(previous?.anchored)return previous;
 const safe=Math.abs(b)<=20*D&&Math.abs(g)<=20*D&&(accuracy==null||accuracy<=35);
 if(!safe)return null;
 const candidate=wrap(-heading-a);
 const start=()=>({offset:candidate,anchored:false,samples:1,at:t,first:t,a,b,g,heading,spread:0,accuracy});
 if(!previous?.samples||t-previous.at>300||
    Math.abs(wrap(candidate-previous.offset))>4*D||
    Math.abs(wrap(a-previous.a))>4*D||Math.abs(b-previous.b)>4*D||
    Math.abs(g-previous.g)>4*D||Math.abs(wrap(heading-previous.heading))>4*D)return start();
 const samples=previous.samples+1,spread=Math.max(previous.spread,Math.abs(wrap(candidate-previous.offset)));
 return {...previous,offset:wrap(previous.offset+wrap(candidate-previous.offset)/samples),
  anchored:samples>=8&&t-previous.first>=650,samples,at:t,spread,accuracy};
}
function arNeedsNorth(source){return !!source?.magnetic&&!source.anchored;}
const arNorthHint='Держи телефон горизонтально, экраном вверх, неподвижно около секунды. Затем наведи камеру на объект.';
let arCompassAnchor=null,arSensorRaw=null,arSensorTime=0,arRouteDebug='',arObjectDebug='',arAimTarget=null,arManualAim=false;
function arRotateAxis(v,a,t){const c=Math.cos(t),s=Math.sin(t),d=v[0]*a[0]+v[1]*a[1]+v[2]*a[2];return [v[0]*c+(a[1]*v[2]-a[2]*v[1])*s+a[0]*d*(1-c),v[1]*c+(a[2]*v[0]-a[0]*v[2])*s+a[1]*d*(1-c),v[2]*c+(a[0]*v[1]-a[1]*v[0])*s+a[2]*d*(1-c)];}
function arFlowBasis(b,yaw,pitch){const out={};for(const k of ['right','up','forward'])out[k]=arRotateAxis(b[k],[0,0,1],-yaw);const f=out.forward,h=Math.hypot(f[0],f[1]);if(h>.2){const a=[f[1]/h,-f[0]/h,0];for(const k of ['right','up','forward'])out[k]=arRotateAxis(out[k],a,pitch);}return out;}
function arFlowRay(b,x,y,cx,cy,f){const u=(x-cx)/f,v=(cy-y)/f;return b.forward.map((n,i)=>n+b.right[i]*u+b.up[i]*v);}
function arFlowAngles(v){return [Math.atan2(v[0],v[1]),Math.atan2(v[2],Math.hypot(v[0],v[1]))];}
function arFlowResidual(prev,current,p,cx,cy,f){const a=arFlowAngles(arFlowRay(prev,p.x,p.y,cx,cy,f)),b=arFlowAngles(arFlowRay(current,p.u,p.v,cx,cy,f));return [wrap(a[0]-b[0]),a[1]-b[1]];}
// Never low-pass real camera movement. Only filter near-stationary sensor noise.
function arQGap(a,b){return 2*Math.acos(clamp(Math.abs(arQDot(a,b)),0,1))/D;}
function arMotionSample(state,q,t){
 const samples=state.samples;
 if(samples.length&&t-samples[samples.length-1].t>250)samples.length=0;
 const prev=samples[samples.length-1];
 samples.push({q,t});while(samples.length>5||samples.length>1&&t-samples[0].t>100)samples.shift();
 const step=prev?arQGap(prev.q,q):0,net=arQGap(samples[0].q,q);
 let path=0;for(let i=1;i<samples.length;i++)path+=arQGap(samples[i-1].q,samples[i].q);
 // Fast turns react on their first sample; even slow coherent turns accumulate
 // enough evidence within a few sensor updates, without a 5-degree dead zone.
 if(step>=.32||(samples.length>=3&&net>=.18&&net>=path*.8))state.until=t+120;
 return state;
}
let arMotion={samples:[],until:-Infinity};
function arCameraMoving(t){return t<=arMotion.until;}
function arOrientationStep(filtered,raw,dt,moving){
 if(moving)return raw;
 const gap=arQGap(filtered,raw);
 // Bound stationary lag as well: no delayed catch-up larger than 0.45 degrees.
 const k=Math.max(1-Math.exp(-dt/.18),gap>.45?1-.45/gap:0);
 return arQSlerp(filtered,raw,k);
}
function arRectIntersects(r,W,H){return r.x+r.w>0&&r.x<W&&r.y+r.h>0&&r.y<H;}
function arBubbleBounds(px,py,size,media=false){const glow=15;return {x:px-size*.5-glow,y:py-size*(media?.53:.19)-glow,w:size+2*glow,h:size*(media?.72:.38)+2*glow};}
function arPinBounds(px,py,scale,selected=false){return {x:px-80*scale,y:py-(selected?110:28)*scale,w:160*scale,h:(selected?140:120)*scale};}
function arFlowMedian(a){const b=a.slice().sort((x,y)=>x-y),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2;}
function arFlowEstimate(rows){if(rows.length<7)return null;const y=arFlowMedian(rows.map(p=>p[0])),p=arFlowMedian(rows.map(p=>p[1]));const good=rows.filter(q=>Math.hypot(wrap(q[0]-y),q[1]-p)<1.5*D);if(good.length<7||good.length<rows.length*.7)return null;return {yaw:arFlowMedian(good.map(q=>q[0])),pitch:arFlowMedian(good.map(q=>q[1])),count:good.length};}
let arFlowEnabled=true,arFlowPrevious=null,arFlowAt=-Infinity,arFlowVideo=-1,arFlowYaw=0,arFlowPitch=0,arFlowRenderYaw=0,arFlowRenderPitch=0,arFlowStatus='Ожидаем кадры',arFlowCount=0;
function arResetFlow(clear=true){arFlowPrevious=null;arFlowAt=-Infinity;arFlowVideo=-1;arFlowCount=0;arFlowStatus='Ожидаем кадры';if(clear){arFlowYaw=arFlowPitch=arFlowRenderYaw=arFlowRenderPitch=0;}}
function arFlowProject(b,ray,f,cx,cy){const z=dot(ray,b.forward);if(z<.2)return null;return {x:cx+f*dot(ray,b.right)/z,y:cy-f*dot(ray,b.up)/z};}
function arFlowUpdate(t){
 if(!arFlowEnabled||!rawRotation||!smoothing||arNeedsNorth(rawRotation)){arFlowPrevious=null;arFlowStatus=arFlowEnabled?'Фильтр выключен':'ВЫКЛ';return;}
 if(t-arFlowAt<110||v.currentTime===arFlowVideo||!v.videoWidth||!v.videoHeight)return;
 const elapsed=t-arFlowAt;arFlowAt=t;arFlowVideo=v.currentTime;
 // The camera image and browser orientation events can have different latency.
 // Do not integrate that transient difference as a permanent compass correction.
 // Continue scene matching during turns; gate residual integration by speed and timing.
 // Small, full-frame grayscale image; reuse the facade tracker primitives.
 try{
  const f=captureGray();if(!f)return;
  const b=basis(rawRotation,false),focal=arCameraFocal()*f.kx,cx=f.W/2,cy=f.H/2;
  const prev=arFlowPrevious;
  const points=grayFeatures(f.gray,f.W,f.H,{x0:22,y0:22,x1:f.W-22,y1:f.H-22},20);
  const next={...f,b,points,focal,t,q:rawRotation.q,videoTime:v.currentTime,sensorAt:arSensorTime,source:rawRotation.magnetic,anchored:rawRotation.anchored};
  arFlowPrevious=next;
  if(!prev||elapsed>650||prev.W!==f.W||prev.H!==f.H||prev.source!==next.source||prev.anchored!==next.anchored||Math.abs(prev.focal-focal)>2){arFlowStatus='Захват сцены';arFlowCount=0;return;}
  if(Math.hypot(b.forward[0],b.forward[1])<.25||Math.hypot(prev.b.forward[0],prev.b.forward[1])<.25){arFlowStatus='Камера почти вертикально';return;}
  const frameDt=next.videoTime-prev.videoTime,sensorDt=(next.sensorAt-prev.sensorAt)/1000;
  const rate=arQGap(prev.q,next.q)/Math.max(.05,sensorDt),moving=arCameraMoving(t);
  const timingGood=frameDt>.035&&frameDt<.5&&sensorDt>.025&&Math.abs(frameDt-sensorDt)<.065&&t-next.sensorAt<100;
  const rows=[],pairs=[];
  for(const p of prev.points){
   const ray=arFlowRay(prev.b,p.x,p.y,cx,cy,focal),guess=arFlowProject(b,ray,focal,cx,cy);
   if(!guess||guess.x<7||guess.x>f.W-7||guess.y<7||guess.y>f.H-7)continue;
   const q=patchSearch(prev.gray,f.gray,f.W,f.H,p.x,p.y,guess.x,guess.y,moving?10:7);
   if(!q||!Number.isFinite(q.x)||!Number.isFinite(q.y))continue;
   const back=patchSearch(f.gray,prev.gray,f.W,f.H,q.x,q.y,p.x,p.y,3);
   if(!back||Math.hypot(back.x-p.x,back.y-p.y)>1.8)continue;
   const pair={x:p.x,y:p.y,u:q.x,v:q.y};pairs.push(pair);rows.push(arFlowResidual(prev.b,b,pair,cx,cy,focal));
  }
  // Recalibrate only on consistent rotations. Never infer FOV from a single frame.
  if(!arFovLocked&&timingGood&&rate>=8&&rate<=35&&pairs.length>=12&&arQGap(prev.q,next.q)>=1.2){
   const k=arFovFit(prev.b,b,pairs,cx,cy,focal);
   if(k!==null){
    const candidate=2*Math.atan(Math.tan(arFov*D/2)/k)/D;
    if(candidate>=35&&candidate<=85){
     arFovSamples.push(candidate);if(arFovSamples.length>7)arFovSamples.shift();
     if(arFovSamples.length>=5){
      const m=arFlowMedian(arFovSamples);
      if(arFovSamples.filter(a=>Math.abs(a-m)<3).length>=5){arFov=clamp(arFov+clamp((m-arFov)*.5,-3,3),35,85);arFovSamples=[];arFlowPrevious=null;arFlowStatus='Уточнение FOV';return;}
     }
    }
   }
  }
  const estimate=arFlowEstimate(rows);
  const spread=pairs.length?Math.max(...pairs.map(p=>p.x))-Math.min(...pairs.map(p=>p.x)):0;
  const spreadY=pairs.length?Math.max(...pairs.map(p=>p.y))-Math.min(...pairs.map(p=>p.y)):0;
  if(!estimate||spread<f.W*.25||spreadY<f.H*.2||Math.hypot(estimate.yaw,estimate.pitch)>4*D){arFlowStatus='Датчики · мало уверенных совпадений';arFlowCount=0;return;}
  arFlowCount=estimate.count;
  if(moving&&(!timingGood||rate>45||estimate.count<10||Math.hypot(estimate.yaw,estimate.pitch)>1.5*D)){
   arFlowStatus='Поворот · '+estimate.count+' точек, датчики';return;
  }
  arFlowStatus=(moving?'Поворот + сцена':'Сцена')+' · '+estimate.count+' точек';
  const gain=moving?.65:.55,limit=(moving?.35:.5)*D;
  arFlowYaw=clamp(arFlowYaw+clamp(estimate.yaw*gain,-limit,limit),-12*D,12*D);
  arFlowPitch=clamp(arFlowPitch+clamp(estimate.pitch*gain,-limit,limit),-8*D,8*D);
  if(moving){arFlowRenderYaw=arFlowYaw;arFlowRenderPitch=arFlowPitch;}
  // Both keyframes remain uncorrected; apply the offset only at render.
 }catch(e){arFlowPrevious=null;arFlowCount=0;arFlowStatus='Датчики · трекер недоступен';}
}

function arResetOrientation(){rotation=rawRotation=filteredRotation=null;arCompassAnchor=arSensorRaw=null;arSensorTime=0;lastFrame=0;arRouteDebug=arObjectDebug='';arAimTarget=null;arManualAim=false;arMotion={samples:[],until:-Infinity};arResetFlow();}
let arFov=65,arFovSamples=[],arFovLocked=true;
function arCameraFocal(){const vw=v.videoWidth,vh=v.videoHeight;if(!vw||!vh||!w||!h)return w/(2*Math.tan(arFov*D/2));const cover=Math.max(w/vw,h/vh);return Math.min(vw,vh)*cover/(2*Math.tan(arFov*D/2));}
// Fit effective optical FOV to rotational image motion, and reject ambiguous matches.
function arFovFit(prev,b,pairs,cx,cy,f){
 const scores=[];
 for(let k=.7;k<=1.51;k+=.025){
  const ff=f*k,errors=[];
  for(const p of pairs){const q=arFlowProject(b,arFlowRay(prev,p.x,p.y,cx,cy,ff),ff,cx,cy);if(q)errors.push(Math.hypot(q.x-p.u,q.y-p.v));}
  if(errors.length>=10)scores.push({k,error:arFlowMedian(errors)});
 }
 scores.sort((a,b)=>a.error-b.error);const best=scores[0];
 const base=scores.reduce((a,b)=>Math.abs(b.k-1)<Math.abs(a.k-1)?b:a,{k:Infinity});
 return best&&base.error>1.2&&best.error<1.6&&best.error<base.error*.65&&best.k>.725&&best.k<1.475?best.k:null;
}
function separation(a,b){return Math.hypot((b.latitude-a.latitude)*D*R,(b.longitude-a.longitude)*D*R*Math.cos((a.latitude+b.latitude)*D/2));}
function mixPosition(a,b,k){return {latitude:a.latitude+(b.latitude-a.latitude)*k,longitude:a.longitude+wrap((b.longitude-a.longitude)*D)/D*k,accuracy:b.accuracy};}
function updateFilters(t){
 const dt=lastFrame?clamp((t-lastFrame)/1000,0,.1):1/60;lastFrame=t;
 if(rawRotation){
  if(!filteredRotation||filteredRotation.absolute!==rawRotation.absolute||filteredRotation.magnetic!==rawRotation.magnetic||filteredRotation.anchored!==rawRotation.anchored)filteredRotation={...rawRotation};
  else{
   filteredRotation={...rawRotation,q:arOrientationStep(filteredRotation.q,rawRotation.q,dt,arCameraMoving(t))};
  }
  rotation=rawRotation; // No angular low-pass: markers follow the latest phone pose.
 }
 // Do not catch up with a stale independently smoothed offset after a turn.
 const fk=arCameraMoving(t)?1:1-Math.exp(-dt/.08);
 arFlowRenderYaw+=(arFlowYaw-arFlowRenderYaw)*fk;
 arFlowRenderPitch+=(arFlowPitch-arFlowRenderPitch)*fk;
 if(filteredPos){
  displayPos=displayPos?mixPosition(displayPos,filteredPos,1-Math.exp(-dt/.45)):{...filteredPos};
  pos=smoothing?displayPos:rawPos;
 }
}
let adminLab=false,publicAR=false,publicPreferred=null,autoScanAt=-Infinity,autoTargetAt=-Infinity,sharedRefEpoch=0;
const params=new URLSearchParams(location.search);if(!params.has('lat')&&!params.has('lon')&&params.get('view')!=='ar'){ $('lat').value='58.526708';$('lon').value='31.231747';$('height').value='20';}for(const k of ['lat','lon','height','radius','bubbleWidth','minBubblePx'])if(params.has(k))$(k).value=params.get(k);
function resize(){const d=Math.min(devicePixelRatio||1,2);w=innerWidth;h=innerHeight;c.width=w*d;c.height=h*d;x.setTransform(d,0,0,d,0,0)}addEventListener('resize',resize);resize();
function orientation(e){
 if(![e.alpha,e.beta,e.gamma].every(Number.isFinite))return;
 const a=e.alpha*D,b=e.beta*D,g=e.gamma*D,now=performance.now();
 const hasCompass=Number.isFinite(e.webkitCompassHeading)&&e.webkitCompassHeading>=0;
 const accuracy=Number.isFinite(e.webkitCompassAccuracy)?e.webkitCompassAccuracy:null;
 const magnetic=hasCompass&&(accuracy===null||accuracy>=0);
 if(rawRotation&&now-arSensorTime<1500&&((rawRotation.magnetic&&!magnetic)||(rawRotation.absolute&&!e.absolute&&!magnetic)))return;
 let q=arQE(a,b,g),anchored=!!e.absolute;
 if(magnetic){
  arCompassAnchor=arCompassOffset(arCompassAnchor,a,b,g,e.webkitCompassHeading*D,accuracy,now);
  q=arQMul(arQZ(arCompassAnchor?.anchored?arCompassAnchor.offset:0),q);anchored=!!arCompassAnchor?.anchored;
  sensorNote='Компас iOS'+(accuracy!==null?' ±'+Math.round(accuracy)+'°':'')+(anchored?' · относительная привязка к северу':' · ждём стабильное положение');
 }else if(!e.absolute&&arCompassAnchor){q=arQMul(arQZ(arCompassAnchor?.anchored?arCompassAnchor.offset:0),q);anchored=!!arCompassAnchor?.anchored;sensorNote='iOS · удержание привязки';}
 else sensorNote=e.absolute?'Абсолютная ориентация':'Относительная ориентация: север не подтверждён';
 arSensorRaw={a:e.alpha,b:e.beta,g:e.gamma,heading:hasCompass?e.webkitCompassHeading:null,accuracy};
 const next={q,magnetic:magnetic||(!e.absolute&&!!arCompassAnchor),absolute:!!e.absolute||magnetic||!!arCompassAnchor,anchored};
 if(rawRotation&&(rawRotation.magnetic!==next.magnetic||rawRotation.absolute!==next.absolute||rawRotation.anchored!==next.anchored))arMotion={samples:[],until:-Infinity};
 arMotionSample(arMotion,q,now);
 rawRotation=next;
 arSensorTime=now;
}
function basis(source=rotation,withFlow=true){
 const yaw=correction-arManualCorrection*D-magneticCorrection(source);
 let out=arQBasis(arQMul(arQZ(yaw),source.q));
 if(arManualPitch)out=arFlowBasis(out,0,arManualPitch*D);
 if(withFlow&&arFlowEnabled&&smoothing)out=arFlowBasis(out,arFlowRenderYaw,arFlowRenderPitch);
 const screenAngle=(screen.orientation?.angle??window.orientation??0)*D;
 if(screenAngle){const cs=Math.cos(screenAngle),sn=Math.sin(screenAngle),r=out.right,u=out.up;out.right=r.map((n,i)=>n*cs-u[i]*sn);out.up=u.map((n,i)=>n*cs+r[i]*sn);}
 return out;
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
let AR_CAMERA_HEIGHT=1.5; // Handheld height above object ground datum; admin can test from upper floors.
let arManualPitch=0,arTestCross=false,arTestHeight=null;
function arObjectHeight(o){return isAdminFacade(o)&&arTestHeight!==null?arTestHeight:o.height;}
const AR_MAX_PLACE_RANGE=300;
function arPlaceRange(radius){return Math.min(AR_MAX_PLACE_RANGE,Number.isFinite(Number(radius))?Number(radius):AR_MAX_PLACE_RANGE);}
function delta(){const phi=(pos.latitude+target.lat)*D/2;return [(target.lon-pos.longitude)*D*R*Math.cos(phi),(target.lat-pos.latitude)*D*R,height-AR_CAMERA_HEIGHT];}
function az(e,n){return (Math.atan2(e,n)/D+360)%360;}
let arGpsState={anchor:null,previous:null,streak:0,motion:0,moving:false,mode:'ожидание',at:0,quality:Infinity};
function arGpsReset(){rawPos=filteredPos=displayPos=pos=null;lastFix=0;rejected=0;arGpsState={anchor:null,previous:null,streak:0,motion:0,moving:false,mode:'ожидание',at:0,quality:Infinity};}
function arGpsUpdate(s,p,speed,now){
 const hasSpeed=Number.isFinite(speed)&&speed>=0;
 if(!s.anchor){s.anchor={...p};s.previous=p;s.at=now;s.quality=p.accuracy;s.mode='первый GPS';return s;}
 const gap=separation(s.anchor,p),dt=clamp((now-s.at)/1000,.2,20);
 if(p.accuracy>Math.max(20,s.quality*1.8)){
  s.mode='слабый GPS · удержание';s.streak=0;s.motion=0;return s;
 }
 const previous=s.previous,step=previous?separation(previous,p):0;
 const threshold=Math.max(4,Math.min(18,Math.max(p.accuracy,s.quality)*.85));
 const better=p.accuracy<Math.max(3,s.quality*.65)&&p.accuracy<s.quality;
 if(better&&!s.moving){
  s.anchor={...p};s.quality=p.accuracy;s.streak=0;s.motion=0;s.mode='уточнение GPS';s.previous=p;s.at=now;return s;
 }
 if(hasSpeed){
  s.motion=speed>.75?Math.min(3,s.motion+1):0;
  if(speed<.35)s.moving=false;
  if(s.motion>=2)s.moving=true;
 }else if(previous){
  const phi=(p.latitude+s.anchor.latitude)*D/2,dx=(p.longitude-s.anchor.longitude)*Math.cos(phi),dy=p.latitude-s.anchor.latitude,
   vx=(p.longitude-previous.longitude)*Math.cos(phi),vy=p.latitude-previous.latitude;
  const outward=dx*vx+dy*vy>0;
  if(gap>threshold&&step>=1&&outward)s.streak++;
  else if(gap<=threshold||step>1)s.streak=0;
  if(s.streak>=3)s.moving=true;
  if(step<1.2&&gap<threshold)s.moving=false;
 }
 if(s.moving&&p.accuracy<=Math.max(15,s.quality*1.5)&&gap>Math.max(1.2,p.accuracy*.28)){
  const gain=clamp(1-Math.exp(-dt/1.1),.2,.85);
  s.anchor=mixPosition(s.anchor,p,gain);s.quality=Math.min(p.accuracy,s.quality*1.1);s.mode='движение';
 }else{s.mode=s.moving?'движение · малый сдвиг':'стоит · позиция удерживается';}
 s.previous=p;s.at=now;return s;
}
function gps(p){
 const c=p.coords;
 if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||!Number.isFinite(c.accuracy))return;
 rawPos={latitude:c.latitude,longitude:c.longitude,accuracy:Math.max(1,c.accuracy)};
 gpsError='';
 const now=performance.now();
 arGpsUpdate(arGpsState,rawPos,c.speed,now);
 if(arGpsState.mode.startsWith('слабый'))rejected++;
 filteredPos={...arGpsState.anchor,accuracy:arGpsState.quality};lastFix=now;
 if(adminLab&&!target)target={lat:rawPos.latitude+150/R/D,lon:rawPos.longitude};if(publicAR)processArTourFix(p);
}
function roundRect(x0,y0,ww,hh,r){x.beginPath();x.roundRect(x0,y0,ww,hh,r);}
function legacyBubble(px,py,size,t){const scale=size/260;x.save();x.translate(px,py);x.scale(scale,scale);x.translate(-130,-60);
x.shadowColor='#9bff6d';x.shadowBlur=22;x.fillStyle='#13241e';x.strokeStyle='#baff76';x.lineWidth=1.5;roundRect(1,1,258,118,25);x.fill();x.stroke();x.shadowBlur=0;
x.font='42px system-ui';x.textAlign='center';x.fillText('◎',45,75);x.textAlign='left';x.fillStyle='#baff76';x.font='bold 11px system-ui';x.fillText('AR · КАЛИБРОВКА',82,32);x.fillStyle='#fff';x.font='bold 24px system-ui';x.fillText('Тест привязки',82,64);x.font='12px system-ui';x.fillStyle='#d3e2d5';x.fillText('Локальный тест камеры',82,87);x.restore();}

function shortCanvasText(value,maxWidth){let str=String(value||'');if(x.measureText(str).width<=maxWidth)return str;const a=Array.from(str);while(a.length&&x.measureText(a.join('')+'…').width>maxWidth)a.pop();return a.join('')+'…';}
const worldImageCache=new Map();
function worldImage(o){
 if(!o.assetUrl||! /\.(png|jpg|webp)$/.test(o.assetUrl))return null;
 if(!worldImageCache.has(o.assetUrl)){const image=new Image();image.src=o.assetUrl;worldImageCache.set(o.assetUrl,image);}
 const image=worldImageCache.get(o.assetUrl);
 return image.complete&&image.naturalWidth>0?image:null;
}
function drawObject(o,px,py,size,t,dist){
 if(arTestCross&&isAdminFacade(o)){x.save();x.strokeStyle='#ff3030';x.lineWidth=2;x.beginPath();x.moveTo(px-9,py);x.lineTo(px+9,py);x.moveTo(px,py-9);x.lineTo(px,py+9);x.stroke();x.restore();return;}
 const k=size/260;const theme=objectThemes[o.type]||objectThemes.tourism;
 x.save();x.translate(px,py);x.scale(k,k);
 const media=worldImage(o);
 if(media){const h=72,w=Math.min(190,h*media.naturalWidth/media.naturalHeight);x.save();x.globalAlpha=o.mode==='hologram'?.72:1;x.drawImage(media,-w/2,-49-h-7,w,h);x.restore();}
 // Decorative animated 2D effects. Actual GLB rendering is a separate step.
 if(!media&&o.type==='bonus'){
   const dy=Math.sin(t/600)*5;
   x.save();x.translate(0,-92+dy);
   const g=x.createRadialGradient(-13,-12,5,0,0,47);g.addColorStop(0,'#fff7c5aa');g.addColorStop(1,'#e6b44b20');
   x.fillStyle=g;x.strokeStyle='#ffdc8a';x.lineWidth=2;x.shadowColor='#ffd366';x.shadowBlur=18;x.beginPath();x.arc(0,0,44,0,Math.PI*2);x.fill();x.stroke();x.shadowBlur=0;x.textAlign='center';x.font='43px system-ui';x.fillText(o.icon,0,16);x.restore();
 }else if(!media&&o.mode==='hologram'){
   x.save();x.translate(0,-79+Math.sin(t/700)*3);x.strokeStyle=theme.glow;x.fillStyle=theme.glow;x.globalAlpha=.6;x.lineWidth=1.5;x.beginPath();x.ellipse(0,24,39,9,0,0,Math.PI*2);x.stroke();x.font='42px system-ui';x.textAlign='center';x.fillText(o.icon,0,8);x.globalAlpha=.28;for(let y=-26;y<24;y+=7){x.beginPath();x.moveTo(-30,y);x.lineTo(30,y);x.stroke();}x.restore();
 }
 x.translate(-130,-48);x.shadowColor=theme.glow;x.shadowBlur=15;x.fillStyle='#13241eeb';x.strokeStyle=theme.glow;x.lineWidth=1.6;roundRect(1,1,258,94,20);x.fill();x.stroke();x.shadowBlur=0;
 x.font='30px system-ui';x.textAlign='center';x.fillText(o.icon,35,57);
 x.textAlign='left';x.fillStyle=theme.glow;x.font='bold 11px system-ui';x.fillText(shortCanvasText((theme.label+(o.demo?' · ДЕМО':'')).toUpperCase(),181),62,22);
 x.fillStyle='#fff';x.font='bold 18px system-ui';x.fillText(shortCanvasText(o.title,184),62,47);
 x.font='12px system-ui';x.fillStyle='#d3e2d5';const label=Number.isFinite(dist)?Math.round(dist)+' м':o.mode==='hologram'?'Демо-голограмма':'Объект города';x.fillText(shortCanvasText(label,184),62,70);x.restore();
}
function bubble(px,py,size,t){const o=activeWorldObject();if(o){const q=delta();drawObject(o,px,py,size,t,Math.hypot(q[0],q[1]));}else legacyBubble(px,py,size,t);}
function nearbyWorldInCamera(t,b,f,mainRect){
 if(!pos||!rotation||!target)return;
 const candidates=[];
 for(const o of worldOnMap()){
   if(sameTarget(o,target))continue;
   const phi=(pos.latitude+o.coords[1])*D/2;
   const q=[(o.coords[0]-pos.longitude)*D*R*Math.cos(phi),(o.coords[1]-pos.latitude)*D*R,arObjectHeight(o)-AR_CAMERA_HEIGHT];
   const dist=Math.hypot(q[0],q[1]),z=dot(q,b.forward);
   if(dist>arPlaceRange(o.radius)||z<=1||!arHorizontalFront(q,b))continue;
   const px=w/2+f*dot(q,b.right)/z,py=h/2-f*dot(q,b.up)/z;
   const size=desiredBubbleWidth(Math.hypot(dist,arObjectHeight(o)-AR_CAMERA_HEIGHT),w,o.width,110);
   const rect={x:px-size*.5,y:py-size*.58,w:size,h:size*.77};
   if(!arRectIntersects(arBubbleBounds(px,py,size,!!o.assetUrl||o.type==='bonus'||o.mode==='hologram'),w,h))continue;
   candidates.push({o,px,py,size,dist,rect});
 }
 const placed=mainRect?[mainRect]:[];
 const overlaps=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
 for(const p of candidates.sort((a,b)=>a.dist-b.dist)){
   if(placed.some(q=>overlaps(q,p.rect)))continue;
   drawObject(p.o,p.px,p.py,p.size,t,p.dist);placed.push(p.rect);
   if(placed.length>=3)break;
 }
}

function grayFeatures(im,W,H,region,max=24){
 const a=[]; const l=Math.max(22,Math.ceil(region.x0)),rr=Math.min(W-23,Math.floor(region.x1)),top=Math.max(22,Math.ceil(region.y0)),bot=Math.min(H-23,Math.floor(region.y1));
 for(let y=top;y<bot;y+=3)for(let x=l;x<rr;x+=3){
 let xx=0,yy=0,xy=0;
 for(let j=-2;j<=2;j+=2)for(let i=-2;i<=2;i+=2){const p=(y+j)*W+x+i,gx=im[p+1]-im[p-1],gy=im[p+W]-im[p-W];xx+=gx*gx;yy+=gy*gy;xy+=gx*gy;}
 const score=(xx+yy-Math.sqrt((xx-yy)**2+4*xy*xy))/2;
 if(score>180)a.push({x,y,score});
 }
 a.sort((a,b)=>b.score-a.score);const out=[];
 for(const p of a){if(out.every(q=>(q.x-p.x)**2+(q.y-p.y)**2>100))out.push(p);if(out.length>=max)break;}
 return out;
}
function patchSearch(a,b,W,H,x,y,guessX=x,guessY=y,range=14){
 x=Math.round(x);y=Math.round(y);guessX=Math.round(guessX);guessY=Math.round(guessY);
 if(x<5||x>=W-5||y<5||y>=H-5)return null;
 const template=[];let mean=0;
 for(let j=-4;j<=4;j+=2)for(let i=-4;i<=4;i+=2){let v=a[(y+j)*W+x+i];template.push(v);mean+=v;}mean/=25;
 let energy=0;for(let i=0;i<25;i++){template[i]-=mean;energy+=template[i]**2;}if(energy<450)return null;
 function cost(u,v){if(u<5||u>=W-5||v<5||v>=H-5)return Infinity;let sum=0,sq=0,cross=0,k=0;for(let j=-4;j<=4;j+=2)for(let i=-4;i<=4;i+=2){const z=b[(v+j)*W+u+i];sum+=z;sq+=z*z;cross+=z*template[k++];}const en=sq-sum*sum/25;return en<250?Infinity:1-cross/Math.sqrt(en*energy);}
 let best=Infinity,bx=guessX,by=guessY;
 // Full integer search: avoids missing a one-pixel shift on high-frequency edges.
 for(let v=guessY-range;v<=guessY+range;v++)for(let u=guessX-range;u<=guessX+range;u++){const val=cost(u,v);if(val<best){best=val;bx=u;by=v;}}
 if(best>.24)return null;
 const sub=(l,m,r)=>{const denom=l+r-2*m;return Number.isFinite(denom)&&denom>1e-6?Math.max(-.5,Math.min(.5,(l-r)/(2*denom))):0;};
 return {x:bx+sub(cost(bx-1,by),best,cost(bx+1,by)),y:by+sub(cost(bx,by-1),best,cost(bx,by+1)),error:best};
}
function robustMotion(pairs){
 if(pairs.length<5)return null;
 const project=(m,p)=>({x:m.a*p.x-m.b*p.y+m.tx,y:m.b*p.x+m.a*p.y+m.ty});
 const inliers=m=>pairs.filter(p=>{const q=project(m,p);return Math.hypot(q.x-p.u,q.y-p.v)<2.4;});
 let best=[];
 for(let i=0;i<pairs.length;i++)for(let j=i+1;j<pairs.length;j++){
  const p=pairs[i],q=pairs[j],dx=q.x-p.x,dy=q.y-p.y,du=q.u-p.u,dv=q.v-p.v,d=dx*dx+dy*dy;if(d<225)continue;
  const a=(dx*du+dy*dv)/d,b=(dx*dv-dy*du)/d,scale=Math.hypot(a,b);
  if(scale<.87||scale>1.15||Math.abs(Math.atan2(b,a))>.17)continue;
  const m={a,b,tx:p.u-a*p.x+b*p.y,ty:p.v-b*p.x-a*p.y};const ok=inliers(m);if(ok.length>best.length)best=ok;
 }
 if(best.length<Math.max(5,Math.ceil(pairs.length*.55)))return null;
 const n=best.length;let x=0,y=0,u=0,v=0;for(const p of best){x+=p.x/n;y+=p.y/n;u+=p.u/n;v+=p.v/n;}
 let aa=0,bb=0,d=0;for(const p of best){const dx=p.x-x,dy=p.y-y,du=p.u-u,dv=p.v-v;aa+=dx*du+dy*dv;bb+=dx*dv-dy*du;d+=dx*dx+dy*dy;}
 if(d<100)return null;const a=aa/d,b=bb/d,scale=Math.hypot(a,b);
 if(scale<.87||scale>1.15||Math.abs(Math.atan2(b,a))>.17)return null;
 return {a,b,tx:u-a*x+b*y,ty:v-b*x-a*y,scale,points:best.map(p=>({x:p.u,y:p.v})),count:n};
}
const visionCanvas=document.createElement('canvas'), visionCtx=visionCanvas.getContext('2d',{willReadFrequently:true});
let radius=300,visual=false, lock=null, pendingTap=null, visionLost=false, visionMessage='ВЫКЛ', lastVisionTime=-Infinity, lastVideoTime=-1, geoView=null, badFrames=0;
function resetVision(reason='Наведи на здание'){
 lock=null;pendingTap=null;visionLost=false;badFrames=0;lastVisionTime=-Infinity;lastVideoTime=-1;visionMessage=reason;lastReference=-Infinity;refCandidate=null;lastPhotoConfirm=-Infinity;correctionCandidate=null;if(typeof workerGeneration!=='undefined')resetWorkerSearch();
}
function captureGray(){
 if(!v.videoWidth||!v.videoHeight||!w||!h)return null;
 const k=Math.min(1,240/w,420/h),W=Math.round(w*k),H=Math.round(h*k);
 if(visionCanvas.width!==W||visionCanvas.height!==H){visionCanvas.width=W;visionCanvas.height=H;}
 // Match the exact object-fit: cover crop of the displayed video.
 const cover=Math.max(W/v.videoWidth,H/v.videoHeight),dw=v.videoWidth*cover,dh=v.videoHeight*cover;
 visionCtx.drawImage(v,(W-dw)/2,(H-dh)/2,dw,dh);
 const rgba=visionCtx.getImageData(0,0,W,H).data,gray=new Uint8Array(W*H);
 for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(rgba[j]*77+rgba[j+1]*150+rgba[j+2]*29)>>8;
 return {gray,W,H,kx:W/w,ky:H/h};
}
function trackRegion(ref,size,W,H){
 const radius=Math.max(35,Math.min(83,size*.75));
 return {x0:ref.x-radius,x1:ref.x+radius,y0:ref.y-25,y1:ref.y+Math.max(45,radius)};
}

function detectReference(im,W,H,region,max=100){
 const list=[],l=Math.max(19,Math.ceil(region.x0)),rr=Math.min(W-19,Math.floor(region.x1)),top=Math.max(19,Math.ceil(region.y0)),bot=Math.min(H-19,Math.floor(region.y1));
 for(let y=top;y<bot;y+=2)for(let x=l;x<rr;x+=2){
 let xx=0,yy=0,xy=0;
 for(let j=-2;j<=2;j+=2)for(let i=-2;i<=2;i+=2){const p=(y+j)*W+x+i,gx=im[p+1]-im[p-1],gy=im[p+W]-im[p-W];xx+=gx*gx;yy+=gy*gy;xy+=gx*gy;}
 const score=(xx+yy-Math.sqrt((xx-yy)**2+4*xy*xy))/2;if(score>220)list.push({x,y,score});
 }
 list.sort((a,b)=>b.score-a.score);const out=[];
 for(const p of list){if(out.every(q=>(q.x-p.x)**2+(q.y-p.y)**2>49)){out.push(p);if(out.length>=max)break;}}
 return out.map(p=>({...p,descs:[7,11,16].map(rad=>descriptor(im,W,H,p.x,p.y,rad)).filter(Boolean)})).filter(p=>p.descs.length);
}
function descriptor(im,W,H,x,y,rad){
 const d=[];let avg=0,energy=0;
 for(let j=0;j<8;j++)for(let i=0;i<8;i++){
 const u=Math.round(x+(i-3.5)*rad/3.5),v=Math.round(y+(j-3.5)*rad/3.5);
 if(u<0||u>=W||v<0||v>=H)return null;
 const n=im[v*W+u];d.push(n);avg+=n/64;
 }
 for(let i=0;i<64;i++){d[i]-=avg;energy+=d[i]*d[i];}
 if(energy<1700)return null;const norm=Math.sqrt(energy);return d.map(n=>n/norm);
}
function descriptorDistance(a,b){let best=2;for(const x of a.descs)for(const y of b.descs){let c=0;for(let i=0;i<64;i++)c+=x[i]*y[i];best=Math.min(best,Math.max(0,1-c));}return best;}
function referencePairs(ref,live){
 const proposals=[];
 for(const p of ref){
 let best=2,second=2,q=null;
 for(const v of live){const d=descriptorDistance(p,v);if(d<best){second=best;best=d;q=v;}else if(d<second)second=d;}
 if(q&&best<.24&&best<second*.78)proposals.push({x:p.x,y:p.y,u:q.x,v:q.y,cost:best});
 }
 proposals.sort((a,b)=>a.cost-b.cost);const out=[];
 for(const p of proposals)if(out.every(q=>Math.hypot(p.u-q.u,p.v-q.v)>4))out.push(p);
 return out;
}
function referenceTransform(pairs){
 if(pairs.length<8)return null;
 const project=(m,p)=>({x:m.a*p.x-m.b*p.y+m.tx,y:m.b*p.x+m.a*p.y+m.ty});
 const inliers=m=>pairs.filter(p=>{const q=project(m,p);return Math.hypot(q.x-p.u,q.y-p.v)<4;});
 let best=[],bestM=null;
 for(let i=0;i<pairs.length;i++)for(let j=i+1;j<pairs.length;j++){
 const p=pairs[i],q=pairs[j],dx=q.x-p.x,dy=q.y-p.y,du=q.u-p.u,dv=q.v-p.v,d=dx*dx+dy*dy;if(d<400)continue;
 const a=(dx*du+dy*dv)/d,b=(dx*dv-dy*du)/d,scale=Math.hypot(a,b);
 if(scale<.35||scale>3||Math.abs(Math.atan2(b,a))>.65)continue;
 const m={a,b,tx:p.u-a*p.x+b*p.y,ty:p.v-b*p.x-a*p.y};
 const ok=inliers(m);if(ok.length>best.length){best=ok;bestM=m;}
 }
 if(best.length<Math.max(8,Math.ceil(pairs.length*.4)))return null;
 const n=best.length;let x=0,y=0,u=0,v=0;for(const p of best){x+=p.x/n;y+=p.y/n;u+=p.u/n;v+=p.v/n;}
 let aa=0,bb=0,d=0;for(const p of best){const dx=p.x-x,dy=p.y-y,du=p.u-u,dv=p.v-v;aa+=dx*du+dy*dv;bb+=dx*dv-dy*du;d+=dx*dx+dy*dy;}
 if(d/n<120)return null;
 const a=aa/d,b=bb/d,scale=Math.hypot(a,b);
 if(scale<.35||scale>3||Math.abs(Math.atan2(b,a))>.65)return null;
 const m={a,b,tx:u-a*x+b*y,ty:v-b*x-a*y,scale};
 const ok=inliers(m);if(ok.length<Math.max(8,Math.ceil(pairs.length*.4)))return null;
 return {...m,count:ok.length,points:ok.map(p=>({x:p.u,y:p.v}))};
}
const references=[];let editing=null,refCorner=null,lastReference=-Infinity,refCandidate=null,refId=0,refScope='',photoToken=0,storageNote='',lastPhotoConfirm=-Infinity,correctionCandidate=null;
const refCanvas=$('refPreview'),refCtx=refCanvas.getContext('2d',{willReadFrequently:true});
function grayFrom(ctx,W,H){const rgba=ctx.getImageData(0,0,W,H).data,gray=new Uint8Array(W*H);for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(rgba[j]*77+rgba[j+1]*150+rgba[j+2]*29)>>8;return gray;}
function scopeKey(){
 const a=$('lat').value.trim(),b=$('lon').value.trim(),lat=Number(a.replace(',','.')),lon=Number(b.replace(',','.'));
 return 'geoar.refs.v1:'+(a&&b&&Number.isFinite(lat)&&Number.isFinite(lon)?lat.toFixed(6)+','+lon.toFixed(6):'demo');
}
function packRefs(refs){return JSON.stringify(refs.map(r=>({...r,points:r.points.map(p=>({x:p.x,y:p.y,descs:p.descs.map(d=>d.map(n=>Math.round(n*1000)/1000))}))})));}
function persistRefs(){
 if(!adminLab||!adminToken)return false;
 try{localStorage.setItem(refScope,packRefs(references));storageNote='сохранены на устройстве';return true;}
 catch(e){storageNote='НЕ сохранены: хранилище недоступно/переполнено';return false;}
}
function refreshRefs(){
 $('refCount').textContent='Эталонов: '+references.length+' / 6 · '+(storageNote||'на устройстве');
 $('clearRefs').hidden=!references.length;
 $('publishRefs').hidden=!adminLab||!chosenWorld?.server||!references.length;
 const list=$('refList');list.replaceChildren();
 references.forEach((ref,i)=>{
 const btn=document.createElement('button');btn.type='button';
 if(ref.photo){const img=document.createElement('img');img.src=ref.photo;img.alt='';btn.append(img);}
 btn.append(document.createTextNode('Ракурс '+(i+1)));btn.onclick=()=>openPhoto(ref.photo,ref);list.append(btn);
 });
}
function closeEditor(){photoToken++;editing=null;refCorner=null;refCanvas.hidden=true;$('refActions').hidden=true;$('saveRef').disabled=true;$('start').disabled=false;}
function loadScope(){
 if(!adminLab)return;
 const key=scopeKey();if(key===refScope)return;closeEditor();refScope=key;references.length=0;refId=0;storageNote='';
 try{const saved=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(saved)){for(const r of saved.slice(0,6)){if(r&&r.anchor&&r.region&&Array.isArray(r.points)&&r.points.length>=12&&typeof r.photo==='string'){references.push(r);refId=Math.max(refId,Number(r.id)||0);}}}storageNote=references.length?'восстановлены с устройства':'на устройстве';}
 catch(e){storageNote='хранилище недоступно';}
 refreshRefs();
}
for(const id of ['lat','lon'])$(id).addEventListener('change',loadScope);
function drawEditor(){
 if(!editing)return;refCtx.putImageData(editing.image,0,0);
 refCtx.strokeStyle='#baff76';refCtx.fillStyle='#baff76';refCtx.lineWidth=1.5;
 if(editing.region){const r=editing.region;refCtx.strokeRect(r.x0,r.y0,r.x1-r.x0,r.y1-r.y0);}
 else if(refCorner){refCtx.fillRect(refCorner.x-3,refCorner.y-3,6,6);}
 if(editing.anchor){const a=editing.anchor;refCtx.fillStyle='#13241e';refCtx.fillRect(a.x-26,a.y-11,52,22);refCtx.strokeRect(a.x-26,a.y-11,52,22);refCtx.fillStyle='#baff76';refCtx.font='10px sans-serif';refCtx.textAlign='center';refCtx.fillText('БАБЛ',a.x,a.y+3);}
}
function openPhoto(src,old=null,revoke=false){
 const token=++photoToken,img=new Image();$('start').disabled=true;
 img.onload=()=>{try{if(token!==photoToken)return;const k=Math.min(1,960/img.naturalWidth,1280/img.naturalHeight);refCanvas.width=Math.max(1,Math.round(img.naturalWidth*k));refCanvas.height=Math.max(1,Math.round(img.naturalHeight*k));refCtx.drawImage(img,0,0,refCanvas.width,refCanvas.height);
 const photo=old?old.photo:refCanvas.toDataURL('image/jpeg',.90);
 editing={id:old?old.id:null,photoW:refCanvas.width,photoH:refCanvas.height,gray:grayFrom(refCtx,refCanvas.width,refCanvas.height),image:refCtx.getImageData(0,0,refCanvas.width,refCanvas.height),photo,region:old?{...old.region}:null,points:old?old.points:null,anchor:old?{...old.anchor}:null};
 refCorner=null;refCanvas.hidden=false;$('refActions').hidden=false;$('deleteRef').hidden=!editing.id;$('saveRef').disabled=!editing.anchor;drawEditor();$('refHint').textContent=old?'Нажми новое место бабла и сохрани.':'Нажми верхний левый, затем нижний правый угол фасада.';
 }catch(e){if(token===photoToken){closeEditor();$('refHint').textContent='Не удалось обработать фото.';}}finally{if(revoke)URL.revokeObjectURL(src);}};
 img.onerror=()=>{if(revoke)URL.revokeObjectURL(src);if(token===photoToken){closeEditor();$('refHint').textContent='Не удалось открыть фото. Попробуй JPEG или скриншот.';}};img.src=src;
}
$('photo').onchange=()=>{
 if(!adminLab||!adminToken)return;
 const file=$('photo').files[0];$('photo').value='';if(!file)return;loadScope();if(references.length>=6){$('refHint').textContent='Максимум 6 фотографий';return;}
 openPhoto(URL.createObjectURL(file),null,true);
};
$('cancelRef').onclick=()=>{closeEditor();$('refHint').textContent='Добавь фото или выбери сохранённый ракурс.';};
$('clearRefs').onclick=()=>{if(!adminLab||!adminToken)return;if(!confirm('Удалить все эталоны этого здания?'))return;closeEditor();references.length=0;persistRefs();refreshRefs();};
$('deleteRef').onclick=()=>{if(!adminLab||!adminToken||!editing||!editing.id)return;const i=references.findIndex(r=>r.id===editing.id);if(i>=0)references.splice(i,1);closeEditor();persistRefs();refreshRefs();};
refCanvas.onclick=e=>{
 if(!adminLab||!adminToken||!editing)return;
 const box=refCanvas.getBoundingClientRect(),p={x:(e.clientX-box.left)*refCanvas.width/box.width,y:(e.clientY-box.top)*refCanvas.height/box.height};
 if(editing.region){editing.anchor=p;drawEditor();$('saveRef').disabled=false;$('refHint').textContent='Положение бабла отмечено. Можно изменить нажатием или сохранить.';return;}
 if(!refCorner){refCorner=p;drawEditor();$('refHint').textContent='Теперь нижний правый угол фасада';return;}
 const x0=Math.min(refCorner.x,p.x),y0=Math.min(refCorner.y,p.y),x1=Math.max(refCorner.x,p.x),y1=Math.max(refCorner.y,p.y);
 if(x1-x0<32||y1-y0<24){refCorner=null;drawEditor();$('refHint').textContent='Слишком маленькая область. Выбери фасад заново.';return;}
 const region={x0,y0,x1,y1},points=detectReference(editing.gray,refCanvas.width,refCanvas.height,region);
 if(points.length<12){refCorner=null;drawEditor();$('refHint').textContent='Мало характерных деталей. Выбери другую область или фото.';return;}
 editing.region=region;editing.points=points;refCorner=null;drawEditor();$('refHint').textContent='Теперь нажми точку, где должен висеть бабл (например, над крышей).';
};
$('saveRef').onclick=()=>{
 if(!adminLab||!adminToken||!editing||!editing.anchor||!editing.points)return;
 const r={id:editing.id||++refId,points:editing.points,region:editing.region,anchor:editing.anchor,size:(editing.region.x1-editing.region.x0)*.65,photo:editing.photo,photoW:editing.photoW,photoH:editing.photoH};
 const i=references.findIndex(q=>q.id===r.id);if(i>=0)references[i]=r;else references.push(r);
 closeEditor();const ok=persistRefs();refreshRefs();$('refHint').textContent=ok?'Эталон сохранён. Можно добавить другой ракурс или открыть камеру.':'Эталон доступен в текущем тесте, но не сохранён на устройстве.';
};
loadScope();
function transformPoint(m,p){return {x:m.a*p.x-m.b*p.y+m.tx,y:m.b*p.x+m.a*p.y+m.ty};}
function transformRegion(m,r){const corners=[{x:r.x0,y:r.y0},{x:r.x1,y:r.y0},{x:r.x0,y:r.y1},{x:r.x1,y:r.y1}].map(p=>transformPoint(m,p));return {x0:Math.min(...corners.map(p=>p.x)),y0:Math.min(...corners.map(p=>p.y)),x1:Math.max(...corners.map(p=>p.x)),y1:Math.max(...corners.map(p=>p.y))};}
function recognizeLegacy(f,t,geo){
 if(t-lastReference<850)return null;lastReference=t;
 const {gray,W,H,kx,ky}=f;
 const live=detectReference(gray,W,H,{x0:0,y0:0,x1:W,y1:H},140);
 let best=null;
 for(const ref of references){
 const m=referenceTransform(referencePairs(ref.points,live));if(!m)continue;
 const anchor=transformPoint(m,ref.anchor),region=transformRegion(m,ref.region),refPoint={x:(region.x0+region.x1)/2,y:(region.y0+region.y1)/2};
 if(refPoint.x<5||refPoint.x>W-5||refPoint.y<5||refPoint.y>H-5)continue;
 if(!best||m.count>best.count)best={anchor,ref:refPoint,region,size:clamp(ref.size*m.scale,12,440*kx),gray,points:m.points.slice(0,24),W,H,kx,ky,count:m.count,referenceId:ref.id};
 }
 if(!best){refCandidate=null;return null;}
 if(!lock){
 const prev=refCandidate;refCandidate={id:best.referenceId,anchor:best.anchor,t};
 if(!prev||prev.id!==best.referenceId||t-prev.t>2800||Math.hypot(best.anchor.x-prev.anchor.x,best.anchor.y-prev.anchor.y)>Math.max(32,best.size*.55))return null;
 }
 refCandidate=null;return best;
}



let cvState='не запущен',cvDiag={},cvLastMs=0,cvConfirmed=null,visionWorker=null,workerReady=false,refsReady=false,workerGeneration=0,workerJob=0,workerPending=null,workerResult=null,workerBootTimer=null,workerJobTimer=null,workerMode='',lastQueued=-Infinity;
const searchCanvas=document.createElement('canvas'),searchCtx=searchCanvas.getContext('2d',{willReadFrequently:true});
