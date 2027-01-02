let myUser=null,legacyToken='',guestPhoto='',guestFull='',realPeopleTimer=null,profileBusy=false;
let authEpoch=0,restoreTimer=null,restoreBusy=false,restorePending=false,restoreAttempts=0;
try{guestPhoto=localStorage.getItem('geoar.guestPhoto')||'';guestFull=localStorage.getItem('geoar.guestFull')||'';legacyToken=sessionStorage.getItem('geoar.session')||'';}catch{}
function forgetLegacyToken(){legacyToken='';try{sessionStorage.removeItem('geoar.session');}catch{}}
function stopRestore(){clearTimeout(restoreTimer);restoreTimer=null;restorePending=false;restoreAttempts=0;}
function validAvatar(v,max=22000){return typeof v==='string'&&v.length<=max&&/^data:image\/jpeg;base64,\/[a-zA-Z0-9+/=]+$/.test(v);}
function putAvatar(el,photo,name){
 el.replaceChildren();
 if(validAvatar(photo,350000)){const img=document.createElement('img');img.src=photo;img.alt='';img.onerror=()=>{el.textContent=(name||'Я').trim().slice(0,1).toUpperCase()||'Я';};el.append(img);}
 else el.textContent=(name||'Я').trim().slice(0,1).toUpperCase()||'Я';
}
function refreshMyAvatar(){const photo=myUser?myUser.avatarPhoto:guestPhoto,name=myUser?.name||'Я';putAvatar($('profileFace'),photo,name);if(meMarker)putAvatar(meMarker.getElement().querySelector('.selfAvatar'),photo,name);}
function showCardPhoto(o){
 const image=$('mapCardPhoto'),credit=$('mapCardCredit');image.hidden=true;image.removeAttribute('src');credit.hidden=true;credit.removeAttribute('href');
 const p=o.kind==='people'?(validAvatar(o.photoAvatar)?{url:o.photoAvatar}:null):activePlacePhoto(o);
 if(!p?.url)return;image.classList.toggle('personPhoto',o.kind==='people');image.alt=o.title;loadActivePlacePhoto(image,o,false,()=>{credit.hidden=true;},shown=>{credit.hidden=!shown?.creditUrl;if(shown?.creditUrl)credit.href=shown.creditUrl;},p);
}
async function profileRequest(url,method='GET',body,legacy=false){
 const headers={};if(legacy&&legacyToken)headers.Authorization='Bearer '+legacyToken;if(body!==undefined)headers['Content-Type']='application/json';
 const res=await fetch(url,{method,headers,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(12000):undefined,body:body===undefined?undefined:JSON.stringify(body)});
 let data;try{data=await res.json();}catch{throw Error('Сервер: HTTP '+res.status);}
 if(!res.ok)throw Object.assign(Error(data.error||'HTTP '+res.status),{status:res.status});return data;
}

