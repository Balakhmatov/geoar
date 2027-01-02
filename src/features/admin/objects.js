let adminToken='',adminRows=[],adminId=null,adminOsmRef='',adminAsset='',adminCover=undefined,adminPicking=false,adminBusy=false;
const adminMode=params.get('admin')==='1';
function adminMsg(msg){$('adminMessage').textContent=msg||'';}
function adminView(view){
 $('adminPanel').hidden=false;$('adminLogin').hidden=view!=='login';$('adminCatalog').hidden=view!=='catalog';$('adminForm').hidden=view!=='form';$('adminAnalytics').hidden=view!=='analytics';adminMsg('');
 $('adminHeading').textContent=view==='login'?'Вход в редактор':view==='catalog'?'Объекты города':view==='analytics'?'Аналитика PullUp!':adminId?'Редактировать объект':'Новый объект';
}
async function adminRequest(url,method='GET',body){
 const headers=adminToken&&adminToken!=='@account'?{'X-Geoar-Admin':adminToken}:{};
 if(body instanceof File)headers['Content-Type']='application/octet-stream';else if(body!==undefined)headers['Content-Type']='application/json';
 const res=await fetch(url,{method,headers,cache:'no-store',body:body===undefined?undefined:body instanceof File?body:JSON.stringify(body)});
 let data;try{data=await res.json();}catch{throw Error('Сервер: HTTP '+res.status);}
 if(!res.ok)throw Error(data.error||'HTTP '+res.status);return data;
}
function renderAdminList(){
 const q=$('adminSearch').value.trim().toLowerCase();const list=$('adminList');list.replaceChildren();
 for(const o of adminRows.filter(o=>!q||o.title.toLowerCase().includes(q))){
 const btn=document.createElement('button');btn.type='button';
 const name=document.createElement('span');name.textContent=(o.mapIcon||'•')+' '+o.title;
 const status=document.createElement('small');status.textContent=o.enabled===false?'Скрыт':o.demo?'Демо':'Активен';
 btn.append(name,status);btn.onclick=()=>openAdminForm(o);list.append(btn);
 }
}
async function refreshAdmin(){
 adminRows=await adminRequest('/api/admin/objects');renderAdminList();
}
function adminAssetPreview(){
 $('adminAssetStatus').textContent=adminAsset?'Файл прикреплён: '+adminAsset.split('.').pop().toUpperCase():'Файл не выбран';
 const image=$('adminPreview');image.hidden=!/\.(png|jpg|webp)$/.test(adminAsset);if(image.hidden)image.removeAttribute('src');else image.src=adminAsset;
}
let adminHeightTouched=false;
function adminSuggestedHeight(){return standardARHeight($('adType').value,$('adTitle').value);}
$('adHeightPreset').onchange=()=>{const p=$('adHeightPreset').value;if(!p)return;$('adHeight').value=p==='auto'?adminSuggestedHeight():Number(p);adminHeightTouched=true;};
$('adHeight').addEventListener('input',()=>{adminHeightTouched=true;$('adHeightPreset').value='';});
$('adTitle').addEventListener('input',()=>{if(!adminHeightTouched&&!adminId)$('adHeight').value=adminSuggestedHeight();});
function openAdminForm(o=null){
 adminId=o?String(o._id):null;adminOsmRef=o?.osmRef||'';const center=cityMap?.getCenter()||{lat:58.520,lng:31.276};
 $('adActivityEnabled').checked=o?.activityEnabled===true;const rank=mapRank(o||{type:'history'});const values={adPriority:rank.priority,adMinZoom:rank.minZoom,adTitle:o?.title||'',adType:o?.type||'history',adIcon:o?.mapIcon||'',adDescription:o?.description||'',adVenueAddress:o?.venueAddress||'',adVenueHours:o?.venueHours||'',adVenuePhone:o?.venuePhone||'',adVenueStatus:o?.venueStatus||'',adVenueHoursSource:o?.venueHoursSource||'',adVenueVerifiedAt:o?.venueVerifiedAt||'',adLat:o?.lat??+center.lat.toFixed(6),adLon:o?.lon??+center.lng.toFixed(6),adNavLat:o?.navigationPoint?.lat??'',adNavLon:o?.navigationPoint?.lon??'',adHeight:o?.height??standardARHeight('history'),adRadius:o?.visibilityRadius??300,adInteraction:o?.interactionRadius??25,adMode:o?.ar?.mode||'bubble',adScale:o?.ar?.scale??1,adReward:o?.reward?.type||'none',adAmount:o?.reward?.amount??0,adCommunityDiscount:o?.communityDiscountPercent??0,adStudentDiscount:o?.studentDiscountPercent??0,adSource:o?.sourceUrl||''};
 for(const [id,value] of Object.entries(values))$(id).value=value;
 $('adMapCategory').value=o?.mapCategory||'';$('adHeightPreset').value='';adminHeightTouched=!!o;refreshAdminMapIcon();
 const eventDate=o?.socialEventUntil?new Date(o.socialEventUntil):null;$('adEventUntil').value=eventDate&&Number.isFinite(+eventDate)?new Date(+eventDate-eventDate.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
 $('adEnabled').checked=o?.enabled!==false;$('adDemo').checked=!!o?.demo;$('adFile').value='';adminAsset=o?.ar?.assetUrl||'';
 adminCover=undefined;$('adCover').value='';const cover=safeCover(o?.photo);$('adCoverPreview').hidden=!cover;if(cover)$('adCoverPreview').src=cover.url;else $('adCoverPreview').removeAttribute('src');adminView('form');adminAssetPreview();$('adRefPackageBlock').hidden=!adminId;$('adRefPackage').value='';$('adRefPackageStatus').textContent=(o?.arReferences?.length||0)+' общих эталонов · выбери размеченный JSON-пакет';resetNativeEditor(o);
}
function closeAdmin(){if(adminBusy)return;adminPicking=false;$('adminPickHint').hidden=true;$('adminPanel').hidden=true;}
function adminSetLoggedIn(yes){$('adminTools').hidden=!adminMode&&!yes;$('adminFxQuick').hidden=!yes;if(!yes)closeAdminFx();$('mapSettings').hidden=!yes;$('adminNew').hidden=!yes;$('adminExit').hidden=!yes;$('adminCardEdit').hidden=!yes||!mapSelected||mapSelected.kind==='people';}
$('adminTools').hidden=!adminMode;
async function openAccountAdmin(){
 if(adminBusy)return;
 if(myUser?.admin===true&&!myUser.guest){
  closeSocialProfile();$('profilePanel').hidden=true;adminToken='@account';adminSetLoggedIn(true);
 }
 if(!adminToken){adminView('login');return;}
 adminView('catalog');adminBusy=true;
 try{await refreshAdmin();}catch(e){adminToken='';adminSetLoggedIn(false);adminView('login');adminMsg(e.message);}finally{adminBusy=false;}
}
$('adminOpen').onclick=openAccountAdmin;
$('adminClose').onclick=closeAdmin;
$('adminFxOpen').onclick=$('adminFxQuick').onclick=openAdminFx;
$('adminARLab').onclick=()=>{if(adminToken&&!adminBusy){const row=adminRows.find(o=>String(o._id)===legacyFacadeId);closeAdmin();showAR(false,row?normalizeWorld(row):null,true);}};
$('adminFxDone').onclick=closeAdminFx;
$('adminFxTarget').onchange=()=>{if(!adminToken||!placeFxPreview)return;placeFxPreview.id=$('adminFxTarget').value;focusAdminFxTarget();renderAdminFx();};
$('adminFxHereCount').onchange=()=>{if(!adminToken||!placeFxPreview)return;placeFxPreview.hereCount=Number($('adminFxHereCount').value)||1;placeFxPreview.flags.add('here');renderAdminFx();};
$('adminFxTier').onchange=()=>{if(!adminToken||!placeFxPreview)return;placeFxPreview.tier=Number($('adminFxTier').value)||1;placeFxPreview.flags.add('stars');renderAdminFx();};
for(const btn of document.querySelectorAll('[data-fx]'))btn.onclick=()=>{if(!adminToken||!placeFxPreview)return;const k=btn.dataset.fx;if(placeFxPreview.flags.has(k))placeFxPreview.flags.delete(k);else placeFxPreview.flags.add(k);renderAdminFx();};
$('adminFxAll').onclick=()=>{if(!adminToken||!placeFxPreview)return;placeFxPreview.flags=new Set(fxNames);renderAdminFx();};
$('adminFxClear').onclick=()=>{if(!adminToken||!placeFxPreview)return;placeFxPreview.flags.clear();renderAdminFx();};
$('adminSignIn').onclick=async()=>{
 if(adminBusy)return;adminToken=$('adminKey').value.trim();if(!adminToken){adminMsg('Введи ключ');return;}
 adminBusy=true;$('adminSignIn').disabled=true;
 try{await refreshAdmin();$('adminKey').value='';adminSetLoggedIn(true);adminView('catalog');}
 catch(e){adminToken='';adminSetLoggedIn(false);adminMsg(e.message);}
 finally{adminBusy=false;$('adminSignIn').disabled=false;}
};
$('adminTourTest').onclick=()=>{if(!adminToken||adminBusy)return;const enabling=!tourTestActive();if(!toggleTourTest(enabling)){adminMsg('Дождись завершения текущего запроса.');return;}closeAdmin();tourToast(enabling?'Тест посещений включён · без GPS':'Тест отключён · реальные посещения восстановлены');};
$('adminTourReset').onclick=()=>{if(!tourTestActive())return;clearAchievementPopup();routeStarted=false;applyTourProgress({_visits:{}});adminMsg('Тестовые посещения сброшены');};
$('adminExit').onclick=()=>{if(adminBusy)return;if(tourTest)toggleTourTest(false);analyticsEpoch++;analyticsData=null;$('analyticsContent').replaceChildren();adminToken='';adminRows=[];$('adminKey').value='';adminSetLoggedIn(false);closeAdmin();};
$('adminSearch').oninput=renderAdminList;
$('adminNew').onclick=$('adminCreate').onclick=()=>{if(adminToken&&!adminBusy)openAdminForm();};
$('adminCardEdit').onclick=()=>{
 if(!adminToken||adminBusy||!mapSelected)return;
 if(mapSelected.kind==='poi'){
  const p=mapSelected,existing=p.osmRef&&adminRows.find(o=>o.osmRef===p.osmRef);
  if(existing){openAdminForm(existing);return;}
  openAdminForm();adminOsmRef=p.osmRef||'';$('adTitle').value=p.title;$('adLat').value=p.coords[1];$('adLon').value=p.coords[0];$('adType').value=p.category==='history'?'history':p.category==='tourism'?'tourism':'business';$('adType').onchange();$('adMapCategory').value=mapIconCategory({...p,type:$('adType').value});refreshAdminMapIcon();$('adSource').value=p.sourceUrl||'';$('adDescription').value=[p.address,p.description].filter(Boolean).join(' · ');
  return;
 }
 const item=adminRows.find(o=>String(o._id)===mapSelected.id);if(item)openAdminForm(item);
};
$('adBack').onclick=()=>{if(!adminBusy)adminView('catalog');};
$('adCalibration').onclick=()=>{if(!adminToken||adminBusy||!adminId)return;const row=adminRows.find(o=>String(o._id)===adminId);if(row)showAR(false,normalizeWorld(row),true);};
$('publishRefs').onclick=async()=>{
 if(!adminLab||!adminToken||!chosenWorld?.server||!references.length||adminBusy)return;
 const owner=chosenWorld,items=references.slice(0,6),button=$('publishRefs');
 adminBusy=true;button.disabled=true;$('start').disabled=true;$('refHint').textContent='Публикуем калибровку…';
 try{
  const result=[];
  for(const [i,ref] of items.entries()){
   if(!(ref.photoW>0&&ref.photoH>0))throw Error('Размер эталона неизвестен');
   let url=ref.photo;
   if(!/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(url)){
    if(typeof url!=='string'||!url.startsWith('data:image/'))throw Error('Некорректное фото');
    const blob=await fetch(url).then(r=>r.blob());
    const file=new File([blob],'reference-'+(i+1)+'.jpg',{type:blob.type});
    url=(await adminRequest('/api/admin/assets','POST',file)).url;
   }
   const W=ref.photoW,H=ref.photoH,r=ref.region,a=ref.anchor;
   result.push({url,region:{x0:clamp(r.x0/W,0,1),y0:clamp(r.y0/H,0,1),x1:clamp(r.x1/W,0,1),y1:clamp(r.y1/H,0,1)},anchor:{x:clamp(a.x/W,0,1),y:clamp(a.y/H,0,1)}});
  }
  const saved=await adminRequest('/api/admin/objects/'+encodeURIComponent(owner.id)+'/references','PUT',{...(owner.osmRef?{osmRef:owner.osmRef}:{}),references:result});
  const normalized=normalizeWorld(saved);if(normalized){chosenWorld=normalized;const i=serverObjects.findIndex(o=>o.id===owner.id);if(i>=0)serverObjects[i]=normalized;}
  const index=adminRows.findIndex(o=>String(o._id)===owner.id);if(index>=0)adminRows[index]=saved;
  $('refHint').textContent='Калибровка опубликована · '+result.length+' эталонов для всех пользователей.';
 }catch(e){$('refHint').textContent='Не удалось опубликовать: '+e.message;}
 finally{adminBusy=false;button.disabled=false;$('start').disabled=false;}
};
function refreshAdminMapIcon(){const o={mapCategory:$('adMapCategory').value,type:$('adType').value,title:$('adTitle').value,mapIcon:$('adIcon').value};$('adMapIconPreview').innerHTML=mapIconSvg(mapIconCategory(o));}
 $('adMapCategory').onchange=refreshAdminMapIcon;$('adTitle').addEventListener('input',refreshAdminMapIcon);$('adIcon').addEventListener('input',refreshAdminMapIcon);
 $('adType').onchange=()=>{refreshAdminMapIcon();if(!adminHeightTouched&&!adminId)$('adHeight').value=adminSuggestedHeight();if(adminId)return;const rank=mapRank({type:$('adType').value,demo:$('adDemo').checked});$('adPriority').value=rank.priority;$('adMinZoom').value=rank.minZoom;};
let adminPickNavigation=false;function startAdminPointPick(navigation){if(!cityMap||adminBusy){adminMsg('Карта пока не готова');return;}adminPickNavigation=navigation;adminPicking=true;$('adminPanel').hidden=true;$('adminPickHint').hidden=false;closeCityCard();}
$('adPick').onclick=()=>startAdminPointPick(false);$('adNavPick').onclick=()=>startAdminPointPick(true);$('adNavClear').onclick=()=>{$('adNavLat').value='';$('adNavLon').value='';};
function finishAdminPick(ll){if(!adminPicking)return;adminPicking=false;$(adminPickNavigation?'adNavLat':'adLat').value=ll.lat.toFixed(6);$(adminPickNavigation?'adNavLon':'adLon').value=ll.lng.toFixed(6);$('adminPickHint').hidden=true;$('adminPanel').hidden=false;adminMsg(adminPickNavigation?'Точка подхода выбрана':'Координаты выбраны');adminPickNavigation=false;}
$('adminCancelPick').onclick=()=>{adminPicking=false;$('adminPickHint').hidden=true;$('adminPanel').hidden=false;};
$('adRemoveAsset').onclick=()=>{if(adminBusy)return;adminAsset='';$('adFile').value='';adminAssetPreview();};
$('adFile').onchange=async()=>{
 const file=$('adFile').files[0];if(!file||adminBusy)return;
 if(file.size>1500*1024){$('adFile').value='';adminMsg('Файл больше 1,5 МБ');return;}
 adminBusy=true;$('adSave').disabled=true;adminMsg('Загрузка файла…');
 try{const asset=await adminRequest('/api/admin/assets','POST',file);adminAsset=asset.url;if(asset.format==='glb')$('adMode').value='model3d';else if($('adMode').value==='model3d'||$('adMode').value==='bubble')$('adMode').value='image';adminAssetPreview();adminMsg('Файл загружен');}
 catch(e){adminMsg(e.message);}finally{adminBusy=false;$('adSave').disabled=false;}
};
$('adCover').onchange=async()=>{
 const file=$('adCover').files[0];if(!file||adminBusy)return;
 if(file.size>1500*1024){adminMsg('Фото больше 1,5 МБ');return;}
 adminBusy=true;$('adSave').disabled=true;adminMsg('Загрузка фото…');
 try{const asset=await adminRequest('/api/admin/assets','POST',file);if(asset.format==='glb')throw Error('Нужно изображение');adminCover=asset.url;$('adCoverPreview').src=asset.url;$('adCoverPreview').hidden=false;adminMsg('Фото загружено');}catch(e){adminMsg(e.message);}finally{adminBusy=false;$('adSave').disabled=false;}
};
$('adRemoveCover').onclick=()=>{if(adminBusy)return;adminCover='';$('adCover').value='';$('adCoverPreview').hidden=true;$('adCoverPreview').removeAttribute('src');};
$('adRefPackage').onchange=async()=>{
 const input=$('adRefPackage'),file=input.files[0];input.value='';if(!file||!adminId||adminBusy)return;
 if(file.size>9*1024*1024){adminMsg('Пакет больше 9 МБ');return;}
 const id=adminId,osmRef=adminOsmRef;
 adminBusy=true;$('adSave').disabled=true;$('adRefPackage').disabled=true;
 try{
  const data=JSON.parse(await file.text());
  if(data.format!=='geoar-reference-package-v1'||!Array.isArray(data.references)||data.references.length<1||data.references.length>6)throw Error('Неверный формат пакета');
  if(data.osmRef&&data.osmRef!==osmRef)throw Error('Пакет предназначен для другого места');
  const unit=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;
  for(const item of data.references){
   const r=item?.region,a=item?.anchor;
   if(!r||!a||![r.x0,r.y0,r.x1,r.y1,a.x,a.y].every(unit)||r.x1-r.x0<.08||r.y1-r.y0<.08||typeof item.image!=='string'||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(item.image)||item.image.length>2100000)throw Error('Неверный эталон в пакете');
  }
  if(!Number.isInteger(data.coverIndex)||data.coverIndex<0||data.coverIndex>=data.references.length)throw Error('Неверная обложка');
  const refs=[];
  for(const [i,item] of data.references.entries()){
   adminMsg('Загружаем эталон '+(i+1)+' из '+data.references.length+'…');
   const comma=item.image.indexOf(','),mime=item.image.slice(5,item.image.indexOf(';')),raw=atob(item.image.slice(comma+1)),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
   if(bytes.length>1500*1024)throw Error('Фото больше 1,5 МБ');
   const img=new File([bytes],'reference-'+(i+1)+'.'+(mime==='image/jpeg'?'jpg':mime.split('/')[1]),{type:mime});
   const asset=await adminRequest('/api/admin/assets','POST',img);if(asset.format==='glb')throw Error('Нужно изображение');
   refs.push({url:asset.url,region:item.region,anchor:item.anchor});
  }
  const coverUrl=refs[data.coverIndex].url;
  const saved=await adminRequest('/api/admin/objects/'+encodeURIComponent(id)+'/references','PUT',{...(osmRef?{osmRef}:{}),references:refs,coverUrl});
  if(adminId===id){
   adminCover=undefined;$('adCoverPreview').src=coverUrl;$('adCoverPreview').hidden=false;
   $('adRefPackageStatus').textContent=refs.length+' общих эталонов · сохранены на сервере';
  }
  const row=adminRows.findIndex(o=>String(o._id)===id);if(row>=0)adminRows[row]=saved;
  await loadWorld();adminMsg('Фото и эталоны AR опубликованы');
 }catch(e){adminMsg(e.message||'Ошибка импорта');}
 finally{adminBusy=false;$('adSave').disabled=false;$('adRefPackage').disabled=false;}
};
