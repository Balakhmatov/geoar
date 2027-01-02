// Native ARKit photo editor. No remote image processing or external services.
let nativeDrafts=[],nativeQueue=[],nativeCurrent=null,nativeCorners=[],nativeEditorEpoch=0;
function nativeRenderDrafts(){
 const host=$('adNativeDrafts');host.replaceChildren();
 for(const [i,r] of nativeDrafts.entries()){
  const row=document.createElement('div');row.style.cssText='display:flex;align-items:center;gap:8px;margin:8px 0';
  const img=document.createElement('img');img.src=r.preview;img.alt='Фотоопора';img.style.cssText='width:76px;height:50px;object-fit:contain';
  const info=document.createElement('span');info.style.fontSize='12px';info.textContent=r.name+' · '+r.physicalWidth+' м'+(r.points===undefined?'':' · '+r.points+' локальных признаков');
  const del=document.createElement('button');del.type='button';del.textContent='×';del.onclick=()=>{nativeDrafts.splice(i,1);nativeRenderDrafts();};
  row.append(img,info,del);host.append(row);
 }
 $('adNativePublish').disabled=adminBusy||!nativeDrafts.length;
}
function resetNativeEditor(o){
 nativeEditorEpoch++;nativeDrafts=[];nativeQueue=[];nativeCurrent=null;nativeCorners=[];
 $('adNativeEditor').hidden=true;$('adNativePhotos').value='';$('adNativePackage').value='';
 $('adNativeStatus').textContent=(o?.nativePhotoReferences?.length||0)+' опор опубликовано · новый пакет заменяет предыдущий';
 nativeRenderDrafts();
}
function nativeDraw(){
 const c=$('adNativeCanvas'),ctx=c.getContext('2d');if(!nativeCurrent)return;
 c.width=nativeCurrent.width;c.height=nativeCurrent.height;ctx.drawImage(nativeCurrent,0,0);
 ctx.strokeStyle='#20ef88';ctx.fillStyle='#20ef88';ctx.lineWidth=Math.max(2,c.width/220);
 if(nativeCorners.length){ctx.beginPath();nativeCorners.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));if(nativeCorners.length===4)ctx.closePath();ctx.stroke();}
 nativeCorners.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x,p.y,Math.max(4,c.width/130),0,Math.PI*2);ctx.fill();ctx.font=Math.max(16,c.width/35)+'px sans-serif';ctx.fillText(String(i+1),p.x+8,p.y-8);});
 $('adNativeHint').textContent=nativeCorners.length===4?'Четыре угла выбраны. Проверь размеры и положение вывески.':'Отметь углы одной плоскости: верхний левый → правый верхний → правый нижний → левый нижний ('+nativeCorners.length+'/4)';
}
async function nativeNext(){
 const epoch=nativeEditorEpoch;nativeCurrent=null;nativeCorners=[];$('adNativeEditor').hidden=true;
 if(!nativeQueue.length||nativeDrafts.length>=12){nativeRenderDrafts();return;}
 const file=nativeQueue.shift();const url=URL.createObjectURL(file);
 try{
  const im=new Image();im.src=url;await im.decode();if(epoch!==nativeEditorEpoch)return;
  const c=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(im.naturalWidth,im.naturalHeight));
  c.width=Math.round(im.naturalWidth*scale);c.height=Math.round(im.naturalHeight*scale);c.getContext('2d').drawImage(im,0,0,c.width,c.height);
  nativeCurrent=c;$('adNativeEditor').hidden=false;nativeDraw();
 }catch(e){if(epoch===nativeEditorEpoch){adminMsg('Не удалось открыть '+file.name);await nativeNext();}}
 finally{URL.revokeObjectURL(url);}
}
$('adNativePhotos').onchange=()=>{
 if(!adminId||adminBusy)return;nativeEditorEpoch++;nativeQueue=Array.from($('adNativePhotos').files).slice(0,12-nativeDrafts.length);$('adNativePhotos').value='';nativeNext();
};
$('adNativeCanvas').onclick=e=>{
 if(!nativeCurrent||nativeCorners.length===4||adminBusy)return;const c=$('adNativeCanvas'),r=c.getBoundingClientRect();nativeCorners.push({x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height});nativeDraw();
};
$('adNativeResetCorners').onclick=()=>{nativeCorners=[];nativeDraw();};
$('adNativeSkip').onclick=()=>{if(!adminBusy)nativeNext();};
// Inverse projective mapping from unit rectangle into the four measured corners.
function nativeRectify(src,p,w,h){
 const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
 if(p.length!==4||p.some((a,i)=>cross(a,p[(i+1)%4],p[(i+2)%4])<30))throw Error('Углы должны идти по часовой стрелке, без пересечений');
 const [a,b,c,d]=p,dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y,den=dx1*dy2-dx2*dy1;
 if(Math.abs(den)<1e-6)throw Error('Слишком узкая область');
 const g=(dx3*dy2-dx2*dy3)/den,k=(dx1*dy3-dx3*dy1)/den,A=b.x-a.x+g*b.x,B=d.x-a.x+k*d.x,C=b.y-a.y+g*b.y,D=d.y-a.y+k*d.y;
 const out=document.createElement('canvas');out.width=w;out.height=h;const ctx=out.getContext('2d'),im=ctx.createImageData(w,h),pixels=src.getContext('2d').getImageData(0,0,src.width,src.height).data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x/(w-1),v=y/(h-1),z=1+g*u+k*v;
  const sx=Math.max(0,Math.min(src.width-1,Math.round((A*u+B*v+a.x)/z))),sy=Math.max(0,Math.min(src.height-1,Math.round((C*u+D*v+a.y)/z))),i=(y*w+x)*4,j=(sy*src.width+sx)*4;
  im.data[i]=pixels[j];im.data[i+1]=pixels[j+1];im.data[i+2]=pixels[j+2];im.data[i+3]=255;
 }
 ctx.putImageData(im,0,0);return out;
}
$('adNativeAccept').onclick=async()=>{
 if(!nativeCurrent||nativeCorners.length!==4||adminBusy||nativeDrafts.length>=12)return;
 const width=$('adNativeWidth').valueAsNumber,height=$('adNativeHeight').valueAsNumber,offsetX=$('adNativeX').valueAsNumber,offsetY=$('adNativeY').valueAsNumber;
 if(![width,height].every(x=>Number.isFinite(x)&&x>=.1&&x<=20)||![offsetX,offsetY].every(x=>Number.isFinite(x)&&Math.abs(x)<=30)){adminMsg('Укажи реальные размеры и смещения');return;}
 try{
  const scale=900/Math.max(width,height),w=Math.round(width*scale),h=Math.round(height*scale);
  if(Math.min(w,h)<64)throw Error('Область слишком узкая');
  const c=nativeRectify(nativeCurrent,nativeCorners,w,h);
  const small=document.createElement('canvas'),ratio=Math.min(1,320/Math.max(w,h));small.width=Math.round(w*ratio);small.height=Math.round(h*ratio);
  const ctx=small.getContext('2d');ctx.drawImage(c,0,0,small.width,small.height);
  const rgba=ctx.getImageData(0,0,small.width,small.height).data,gray=new Uint8Array(small.width*small.height);
  for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(rgba[j]*77+rgba[j+1]*150+rgba[j+2]*29)>>8;
  const points=detectReference(gray,small.width,small.height,{x0:0,y0:0,x1:small.width,y1:small.height},100).length;
  const preview=c.toDataURL('image/jpeg',.88),raw=atob(preview.split(',')[1]),bytes=Uint8Array.from(raw,x=>x.charCodeAt(0));
  nativeDrafts.push({name:'facade-'+Date.now()+'-'+nativeDrafts.length,physicalWidth:width,offsetX,offsetY,points,preview,file:new File([bytes],'reference.jpg',{type:'image/jpeg'})});
  nativeRenderDrafts();adminMsg(points<15?'Мало локальных признаков: лучше выбрать более текстурную область':'Фотоопора подготовлена. Окончательная проверка — ARKit на iPhone.');await nativeNext();
 }catch(e){adminMsg(e.message);}
};
$('adNativePackage').onchange=async()=>{
 const file=$('adNativePackage').files[0];$('adNativePackage').value='';if(!file||!adminId||adminBusy)return;
 const epoch=nativeEditorEpoch,id=adminId;
 try{
  if(file.size>5000000)throw Error('Пакет больше 5 МБ');const data=JSON.parse(await file.text());
  if(epoch!==nativeEditorEpoch||id!==adminId)return;
  if(data.version!==1||!Array.isArray(data.references)||data.references.length<1||data.references.length>12)throw Error('Неверный формат нативного пакета');
  const names=new Set(),drafts=[];
  for(const r of data.references){
   if(typeof r.name!=='string'||!r.name.trim()||r.name.length>100||names.has(r.name)||!Number.isFinite(r.physicalWidth)||r.physicalWidth<.1||r.physicalWidth>20||typeof r.image!=='string'||!/^[A-Za-z0-9+/=]+$/.test(r.image))throw Error('Неверная фотоопора');
   for(const k of ['offsetX','offsetY'])if(r[k]!==undefined&&(!Number.isFinite(r[k])||Math.abs(r[k])>30))throw Error('Неверное смещение');
   const bytes=Uint8Array.from(atob(r.image),x=>x.charCodeAt(0)),png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71,jpg=bytes[0]===255&&bytes[1]===216;
   if(!png&&!jpg||bytes.length>900000)throw Error('Нужны PNG/JPEG до 900 КБ');
   const type=png?'image/png':'image/jpeg';names.add(r.name);drafts.push({name:r.name,physicalWidth:r.physicalWidth,offsetX:r.offsetX,offsetY:r.offsetY,preview:'data:'+type+';base64,'+r.image,file:new File([bytes],r.name+(png?'.png':'.jpg'),{type})});
  }
  nativeEditorEpoch++;nativeQueue=[];nativeCurrent=null;$('adNativeEditor').hidden=true;nativeDrafts=drafts;nativeRenderDrafts();adminMsg('Пакет '+(data.venue||'')+' подготовлен. Проверь выбранное заведение и опубликуй.');
 }catch(e){adminMsg(e.message);}
};
async function nativePublish(remove=false){
 if(!adminId||adminBusy||!remove&&!nativeDrafts.length)return;
 if(remove&&!confirm('Удалить все опубликованные нативные фотоопоры этого места?'))return;
 const id=adminId,rows=remove?[]:nativeDrafts.slice();
 if(rows.reduce((n,r)=>n+r.file.size,0)>3000000||rows.some(r=>r.file.size>900000)){adminMsg('Пакет до 3 МБ, каждая опора до 900 КБ');return;}
 adminBusy=true;$('adSave').disabled=true;nativeRenderDrafts();
 try{
  const refs=[];
  for(const [i,r] of rows.entries()){
   adminMsg('Загрузка опоры '+(i+1)+'/'+rows.length);const asset=await adminRequest('/api/admin/assets','POST',r.file);
   refs.push({name:r.name,url:asset.url,physicalWidth:r.physicalWidth,offsetX:r.offsetX,offsetY:r.offsetY});
  }
  const saved=await adminRequest('/api/admin/objects/'+encodeURIComponent(id)+'/native-photo-references','PUT',{references:refs});
  const row=adminRows.findIndex(o=>String(o._id)===id);if(row>=0)adminRows[row]=saved;
  if(adminId===id)resetNativeEditor(saved);await loadWorld();adminMsg(remove?'Нативные опоры удалены':'Фото AR опубликовано · '+refs.length+' опор');
 }catch(e){adminMsg(e.message||'Ошибка публикации');}
 finally{adminBusy=false;$('adSave').disabled=false;nativeRenderDrafts();}
}
$('adNativePublish').onclick=()=>nativePublish();
$('adNativeDelete').onclick=()=>nativePublish(true);
$('adminForm').onsubmit=async e=>{
 e.preventDefault();if(!adminToken||adminBusy)return;
 const v=id=>$(id).value,n=id=>$(id).valueAsNumber;
 if(!!v('adNavLat')!==!!v('adNavLon')){adminMsg('Укажи обе координаты подхода или очисти обе');return;}
 const data={...(v('adType')==='business'?{venueAddress:v('adVenueAddress'),venueHours:v('adVenueHours'),venuePhone:v('adVenuePhone'),venueStatus:v('adVenueStatus'),venueHoursSource:v('adVenueHoursSource'),venueVerifiedAt:v('adVenueVerifiedAt')}:{}),navigationPoint:v('adNavLat')?{lat:n('adNavLat'),lon:n('adNavLon')}:null,osmRef:adminOsmRef,...(adminCover===undefined?{}:{photoUrl:adminCover}),title:v('adTitle').trim(),type:v('adType'),priority:n('adPriority'),minZoom:n('adMinZoom'),mapIcon:v('adIcon'),mapCategory:v('adMapCategory'),socialEventUntil:v('adEventUntil')?new Date(v('adEventUntil')).toISOString():null,description:v('adDescription'),lat:n('adLat'),lon:n('adLon'),height:n('adHeight'),visibilityRadius:n('adRadius'),interactionRadius:n('adInteraction'),ar:{mode:v('adMode'),assetUrl:adminAsset,scale:n('adScale')},reward:{type:v('adReward'),amount:n('adAmount')},communityDiscountPercent:Number(v('adCommunityDiscount')||0),studentDiscountPercent:Number(v('adStudentDiscount')||0),activityEnabled:$('adActivityEnabled').checked,sourceUrl:v('adSource'),enabled:$('adEnabled').checked,demo:$('adDemo').checked};
 adminBusy=true;$('adSave').disabled=true;adminMsg('Сохранение…');
 try{
 const saved=await adminRequest('/api/admin/objects'+(adminId?'/'+encodeURIComponent(adminId):''),adminId?'PUT':'POST',data);
 adminId=String(saved._id);
 try{await refreshAdmin();await loadWorld();adminView('catalog');adminMsg('Сохранено в MongoDB');}catch{adminMsg('Объект сохранён. Обнови список.');}
 if(cityMap)cityMap.flyTo({center:[saved.lon,saved.lat],zoom:Math.max(cityMap.getZoom(),16)});
 }catch(e){adminMsg(e.message);}
 finally{adminBusy=false;$('adSave').disabled=false;}
};


