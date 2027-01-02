let peopleLoading=false;
async function refreshRealPeople(){
 if(!myUser||mapLeaving||document.hidden||peopleLoading)return;
 peopleLoading=true;const epoch=authEpoch;
 try{
 await profileRequest('/api/presence','POST');
 const rows=await profileRequest('/api/people');
 if(epoch!==authEpoch||!myUser||!cityMap||!mapMarkersReady)return;
 if(mapSelected?.kind==='people')closeCityCard();
 for(const m of worldMarkers.filter(m=>m.o.kind==='people')){clearTimeout(m.arrivalTimer);m.marker.remove();}
 worldMarkers=worldMarkers.filter(m=>m.o.kind!=='people');
 for(const p of rows){if(!Number.isFinite(p.lat)||!Number.isFinite(p.lon))continue;addWorldMarker({id:p.id,kind:'people',title:p.name,icon:p.avatar,photoAvatar:p.avatarPhoto,bio:p.bio,status:p.status||'',avatar:'#c9dfd5',coords:[p.lon,p.lat],guest:p.guest===true,friend:p.friend===true,friendState:p.friendState||'none',exact:p.exact===true,accuracy:Number.isFinite(p.accuracy)?p.accuracy:null,visibility:p.visibility||'public',showOnline:p.online!==null,lastSeenAt:p.lastSeenAt?Date.parse(p.lastSeenAt):NaN,locationAt:Date.parse(p.locationAt),online:p.online===true,tag:'Профиль',demo:false});}
 updatePresence();refreshSocialFromPeople();
 }catch(e){if(epoch===authEpoch&&e.status===401)restoreProfile();}finally{peopleLoading=false;}
}
function needsPublicUsername(){return !!myUser&&!myUser.guest&&!myUser.username;}
function syncUsernameSetup(){const panel=$('profilePanel'),required=needsPublicUsername();panel.classList.toggle('usernameRequired',required);$('usernameRequiredNotice').hidden=!required;$('profileClose').hidden=required;$('profileEditUsername').required=!!myUser&&!myUser.guest;if(required&&!$('mapHome').hidden){closeAuthPrompt();panel.hidden=false;returnToOwn=true;}}
function setProfile(user){myUser=user;if(user?.admin===true&&!user.guest){adminToken='@account';adminSetLoggedIn(true);}else if(adminToken==='@account'){adminToken='';adminRows=[];adminSetLoggedIn(false);closeAdmin();}forgetLegacyToken();stopRestore();renderProfile();syncUsernameSetup();switchPeople();refreshFriends();}
function sessionFailure(status){return status===401;}
async function restoreProfile(){
 if(mapLeaving||restoreBusy||profileBusy)return;
 clearTimeout(restoreTimer);restoreTimer=null;restoreBusy=true;restorePending=true;
 const epoch=authEpoch;
 try{
  const user=await profileRequest('/api/me','GET',undefined,true);
  if(epoch!==authEpoch)return;
  setProfile(user);
  if(!$('profilePanel').hidden)profileMsg(needsPublicUsername()?'Задай имя пользователя, чтобы завершить вход.':'Сессия восстановлена');
 }catch(e){
  if(epoch!==authEpoch)return;
  if(sessionFailure(e.status)){
   myUser=null;if(adminToken==='@account'){adminToken='';adminRows=[];adminSetLoggedIn(false);closeAdmin();}closeSocialProfile();closeCommunity();forgetLegacyToken();stopRestore();renderProfile();switchPeople();
   try{
    const data=await profileRequest('/api/auth/guest','POST');
    if(epoch!==authEpoch)return;
    let user=data.user;
    if(user?.guest&&!user.avatarPhoto&&validAvatar(guestPhoto)){
     try{user=await profileRequest('/api/me','PATCH',{avatarPhoto:guestPhoto,avatarFull:validAvatar(guestFull,350000)?guestFull:guestPhoto});}catch{}
    }
    if(epoch!==authEpoch)return;
    if(user?.guest&&user.avatarPhoto){guestPhoto='';guestFull='';try{localStorage.removeItem('geoar.guestPhoto');localStorage.removeItem('geoar.guestFull');}catch{}}
    setProfile(user);
    if(!$('profilePanel').hidden)profileMsg(user.guest?'Гостевой профиль готов.':'Сессия восстановлена');
   }catch(e){
    if(epoch!==authEpoch)return;restorePending=true;
    if(!$('profilePanel').hidden)profileMsg('Не удалось создать гостевой профиль: '+e.message);
    restoreTimer=setTimeout(restoreProfile,15000);
   }
  }else{
   // Network failure, 429, 502, 503 or restart: retain the existing session and retry.
   restorePending=true;
   if(!$('profilePanel').hidden)profileMsg('Сервер временно недоступен. Повторяем подключение…');
   const delay=Math.min(30000,1500*2**Math.min(restoreAttempts++,5));
   restoreTimer=setTimeout(restoreProfile,delay);
  }
 }finally{restoreBusy=false;}
}
async function authProfile(register){
 if(restoreBusy){profileMsg('Подключаем гостевой профиль. Попробуй ещё раз после подключения.');return;}if(profileBusy)return;profileBusy=true;authEpoch++;stopRestore();profileMsg('Подключение…');
 try{
 const body={login:$('profileLogin').value.trim(),password:$('profilePassword').value};if(register){body.name=$('profileName').value.trim();body.username=$('profileRegisterUsername').value.trim()||body.login;}
 const data=await profileRequest('/api/auth/'+(register?'register':'login'),'POST',body);
 setProfile(data.user);geoarTrack(register?'register':'login');$('profilePassword').value='';
 if(register&&!data.user.avatarPhoto&&validAvatar(guestPhoto)){myUser=await profileRequest('/api/me','PATCH',{avatarPhoto:guestPhoto,avatarFull:validAvatar(guestFull,350000)?guestFull:guestPhoto});renderProfile();}
 guestPhoto='';guestFull='';try{localStorage.removeItem('geoar.guestPhoto');localStorage.removeItem('geoar.guestFull');}catch{}mapGps.lastPublish=0;publishMapPosition(true);
 profileMsg(needsPublicUsername()?'Задай имя пользователя, чтобы завершить вход.':'Ты вошёл в аккаунт. Проверь видимость позиции.');
 }catch(e){profileMsg(({ 'Invalid registration data':'Проверь логин, имя и пароль. Если сервер ещё обновляется, попробуй логин латиницей.', 'Login already exists':'Этот логин уже занят', 'Invalid credentials':'Неверный логин или пароль' })[e.message]||e.message);}finally{profileBusy=false;}
}

let authPromptTimer=null,authPromptShown=false,authPromptFocus=null;
function closeAuthPrompt(){
 const popup=$('authPopup');if(popup.hidden)return;
 popup.hidden=true;$('authProfileSlot').after($('profileGuest'));$('authPopupStatus').textContent='';
 if(authPromptFocus?.isConnected)authPromptFocus.focus({preventScroll:true});authPromptFocus=null;
}
function showAuthPrompt(){
 if(authPromptShown||!myUser?.guest||restoreBusy||profileBusy)return false;
 authPromptShown=true;authPromptFocus=document.activeElement;
 $('authPopupForm').append($('profileGuest'));$('authPopup').hidden=false;$('authPopupStatus').textContent='';loadOAuthChoices();$('authPopupClose').focus({preventScroll:true});return true;
}
function scheduleAuthPrompt(delay=4000){
 clearTimeout(authPromptTimer);
 if(authPromptShown||mapLeaving||oauthResult||(myUser&&!myUser.guest))return;
 const p=new URLSearchParams(location.search);
 if(p.get('admin')==='1'||p.get('view')==='ar'||p.has('lat')||p.has('lon'))return;
 authPromptTimer=setTimeout(()=>{
  if(authPromptShown||mapLeaving||(myUser&&!myUser.guest))return;
  const blocked=!window.geoarBootComplete||document.hidden||$('mapHome').hidden||['startupRecovery','geoIntro','profilePanel','socialProfile','communityPage','adminPanel','mapCard','routePanel','directPanel','friendsScreen','installCoach','urbanDirectory','urbanSettings'].some(id=>$(id)&&!$(id).hidden);
  if(blocked||!showAuthPrompt())scheduleAuthPrompt(1200);
 },delay);
}
$('authPopupClose').onclick=closeAuthPrompt;$('authPopupGuest').onclick=closeAuthPrompt;
$('authPopup').addEventListener('keydown',e=>{
 if(e.key==='Escape'){e.preventDefault();closeAuthPrompt();return;}
 if(e.key==='Tab'){const nodes=[...$('authPopup').querySelectorAll('button,input,summary')].filter(n=>n.getClientRects().length&&!n.disabled);if(!nodes.length)return;if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes[nodes.length-1].focus();}else if(!e.shiftKey&&document.activeElement===nodes[nodes.length-1]){e.preventDefault();nodes[0].focus();}}
});

let oauthChoicesLoaded=false;
async function loadOAuthChoices(){
 if(oauthChoicesLoaded)return;
 try{
  const p=await profileRequest('/api/auth/providers');
  const options={yandex:'Yandex',vk:'Vk',telegram:'Telegram',google:'Google'};
  for(const [key,suffix] of Object.entries(options)){const button=$('oauth'+suffix);button.hidden=!p[key];button.style.display=p[key]?'flex':'none';}
  const available=Object.keys(options).some(key=>p[key]);
  $('oauthChoices').hidden=!available;$('oauthChoices').style.display=available?'block':'none';
  $('profilePasswordDetails').open=!available;oauthChoicesLoaded=true;
 }catch{$('oauthChoices').style.display='none';$('profilePasswordDetails').open=true;}
}
async function startOAuth(provider){
 if(profileBusy||restoreBusy||!myUser?.guest){profileMsg('Подключаем гостевой профиль. Повтори вход.');return;}
 profileBusy=true;profileMsg('Открываем безопасный вход…');
 try{
  const result=await profileRequest('/api/auth/oauth/'+provider+'/start','POST');
  const url=new URL(result.url),host={yandex:'oauth.yandex.ru',vk:'id.vk.ru',telegram:'oauth.telegram.org',google:'accounts.google.com'}[provider];
  if(url.protocol!=='https:'||url.hostname!==host)throw Error('Некорректный адрес входа');
  closeAuthPrompt();location.assign(url.href);
 }catch(e){profileMsg(e.message);profileBusy=false;}
}
$('oauthYandex').onclick=()=>startOAuth('yandex');$('oauthVk').onclick=()=>startOAuth('vk');$('oauthTelegram').onclick=()=>startOAuth('telegram');$('oauthGoogle').onclick=()=>startOAuth('google');
$('profileSignIn').onclick=()=>authProfile(false);$('profileRegister').onclick=()=>authProfile(true);
$('profileSave').onclick=async()=>{
 if(!myUser||profileBusy)return;
 const username=$('profileEditUsername').value.trim().toLowerCase().replace(/^@/,'');
 if(!myUser.guest&&(!/^[a-z0-9][a-z0-9_.]{2,19}$/.test(username)||/^(?:id_|guest_|oauth_)/.test(username))){profileMsg('Укажи уникальный username: 3–20 символов, латиница, цифры, точка или подчёркивание.');$('profileEditUsername').focus();return;}
 const completingUsername=needsPublicUsername();profileBusy=true;
 const visibility=$('profileShare').value,exact=visibility==='public'&&$('profileExactPublic').checked;
 try{
  myUser=await profileRequest('/api/me','PATCH',{name:$('profileEditName').value.trim(),...(!myUser.guest?{username}:{}),status:myUser.guest?'':$('profileEditStatus').value.trim(),visibility,exactPublic:exact,exactFriends:!myUser.guest&&$('profileExactFriends').checked,showActivity:$('profileActivity').checked,...(!myUser.guest?{discoverable:$('profileDiscoverable').checked,recommendByPlaces:$('profileRecommendPlaces').checked,shareAchievements:$('profileShareAchievements').checked}: {})});
  renderProfile();syncUsernameSetup();
  if(myUser.visibility!==visibility||((myUser.exactPublic===true)!==exact)){
   profileMsg('Сервер не подтвердил выбранный режим. Возможно, backend ещё не обновился.');return;
  }
  profileMsg(exact?'Сервер подтвердил точную публичную GPS.':'Профиль сохранён');if(needsPublicUsername()){profileMsg('Сервер не сохранил username. Попробуй ещё раз.');return;}if(completingUsername){$('profilePanel').hidden=true;returnToOwn=false;openOwnSocial();}
  mapGps.lastPublish=0;mapGps.publishAt=null;publishStatus('');
  if(visibility!=='private'){if(!mapGps.enabled)startMapTracking(true);await publishMapPosition(true);if(!mapGps.enabled)publishStatus('Включи геолокацию на карте.');}
  refreshRealPeople();
 }catch(e){profileMsg(e.message);}finally{profileBusy=false;}
};
async function logoutProfile(){
 if(profileBusy||restoreBusy||adminBusy||!myUser)return;
 if(myUser.guest&&!confirm('Удалить гостевой профиль, включая его посещения и достижения?'))return;
 const wasGuest=myUser.guest;profileBusy=true;authEpoch++;stopRestore();
 try{
  await profileRequest('/api/auth/logout','POST');
  if(tourTest)toggleTourTest(false);
  analyticsEpoch++;analyticsData=null;$('analyticsContent').replaceChildren();adminToken='';adminRows=[];$('adminKey').value='';adminSetLoggedIn(false);closeAdmin();
  myUser=null;closeSocialProfile();closeCommunity();forgetLegacyToken();renderProfile();syncUsernameSetup();switchPeople();openProfile();
  profileMsg(wasGuest?'Гостевой профиль сброшен':'Ты вышел из аккаунта');setTimeout(restoreProfile,0);
 }catch(e){if(!$('socialProfile').hidden)$('socialFeedback').textContent=e.message;else profileMsg('Не удалось выйти: '+e.message+'. Повтори позже.');}
 finally{profileBusy=false;}
}
$('profileLogout').onclick=logoutProfile;$('socialLogout').onclick=logoutProfile;$('profileResetGuest').onclick=logoutProfile;
async function compressAvatar(file){
 if(!file.type.startsWith('image/')||file.size>15000000)throw Error('Выбери фото до 15 МБ');
 const url=URL.createObjectURL(file);
 try{
  const im=new Image();im.src=url;await im.decode();
  const side=Math.min(im.naturalWidth,im.naturalHeight);if(side<1)throw Error('Не удалось открыть фото');
  function encode(size,qualities,limit){
   const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,size,size);
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   ctx.drawImage(im,(im.naturalWidth-side)/2,(im.naturalHeight-side)/2,side,side,0,0,size,size);
   for(const q of qualities){const data=canvas.toDataURL('image/jpeg',q);if(validAvatar(data,limit))return data;}return '';
  }
  const full=encode(Math.min(640,side),[.92,.88,.84,.80],350000)||encode(Math.min(512,side),[.92,.88,.84,.80],350000);
  const thumb=encode(Math.min(128,side),[.90,.85,.80,.75],22000)||encode(Math.min(96,side),[.88,.82,.75],22000);
  if(!full||!thumb)throw Error('Не удалось подготовить фото без сильного сжатия');
  return {thumb,full};
 }finally{URL.revokeObjectURL(url);}
}
async function saveAvatar(photo){
 const thumb=photo?.thumb||'',full=photo?.full||'';
 if(myUser){myUser=await profileRequest('/api/me','PATCH',{avatarPhoto:thumb,avatarFull:full});}
 else{guestPhoto=thumb;guestFull=full;try{localStorage.setItem('geoar.guestPhoto',thumb);localStorage.setItem('geoar.guestFull',full);}catch{}}
 resetSocialImage();refreshMyAvatar();
}
$('profileFile').onchange=async()=>{const file=$('profileFile').files[0];if(!file||profileBusy)return;if(restoreBusy){profileMsg('Подключаем профиль, попробуй ещё раз.');$('profileFile').value='';return;}profileBusy=true;try{await saveAvatar(await compressAvatar(file));profileMsg('Фото сохранено');}catch(e){profileMsg(e.message);}finally{profileBusy=false;$('profileFile').value='';}};
$('profileRemovePhoto').onclick=async()=>{if(profileBusy||restoreBusy)return;profileBusy=true;try{await saveAvatar('');profileMsg('Фото удалено');}catch(e){profileMsg(e.message);}finally{profileBusy=false;}};
refreshMyAvatar();
const oauthResult=params.get('auth');
if(oauthResult){const u=new URL(location.href);u.searchParams.delete('auth');history.replaceState(null,'',u.href);}
if(!mapLeaving)restoreProfile().then(()=>{if(oauthResult==='ok'&&myUser&&!myUser.guest&&!myUser.username){openProfile();profileMsg('Выбери уникальное имя пользователя (@username).');$('profileEditUsername').focus();}else if(oauthResult&&!(oauthResult==='ok'&&myUser&&!myUser.guest)){openProfile();profileMsg(oauthResult==='cancelled'?'Вход отменён.':oauthResult==='expired'?'Время входа истекло. Повтори попытку.':'Не удалось выполнить вход. Попробуй ещё раз.');}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!mapLeaving){if(restorePending)restoreProfile();else if(myUser){updatePresence();refreshRealPeople();refreshFriends();}}});

addEventListener('pagehide',e=>{if(e.persisted)pauseMapTracking();else destroyCityMap();});
if(!mapLeaving)loadWorld();


