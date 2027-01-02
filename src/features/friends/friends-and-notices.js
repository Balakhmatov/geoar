let friendBusy=false,friendsOwner='',friendsMode='friends',friendsRows=null,friendsLoading=false,friendsSeq=0,friendsSignature='',friendToastTimer=null,friendsNoticeError=false,circleNoticeError=false;
let circleNotices=null,circleNoticeBusy=false,circleNoticeSeq=0,circleNoticeAt=0,circleNoticeSeen=new Set(),circleNoticeCache=new Map(),circleNoticeSignature='';
function circleNoticeKey(p){return String(p.id)+':'+String(Date.parse(p.updatedAt));}
function resetCircleNotifications(owner){
 circleNoticeSeq++;circleNoticeBusy=false;circleNoticeError=false;circleNoticeAt=0;circleNotices=null;circleNoticeCache.clear();circleNoticeSignature='';circleNoticeSeen=new Set();
 if(owner){try{const rows=JSON.parse(localStorage.getItem('geoar.circleNotices.'+owner)||'[]');if(Array.isArray(rows))circleNoticeSeen=new Set(rows.filter(x=>typeof x==='string').slice(-400));}catch{}}
 $('circleNotificationsRows').replaceChildren();$('circleNotificationsStatus').textContent='';
}
function updateNotificationBadge(){
 const requests=(friendsRows||[]).filter(p=>p.state==='incoming').length,circles=(circleNotices||[]).length,n=requests+circles;
 $('requestsBadge').textContent=n>99?'99+':String(n);$('requestsBadge').hidden=!n;
 $('requestsOpen').setAttribute('aria-label','Уведомления'+(n?': '+n:''));window.urbanCatRefresh?.();
}
function syncNotificationsEmpty(){
 const active=friendsMode==='requests'&&!$('friendsScreen').hidden,hasRequests=(friendsRows||[]).some(p=>p.state==='incoming'),hasCircles=!!circleNotices?.length;
 const failed=!!friendsNoticeError||!!circleNoticeError;
 const block=$('circleNotificationsBlock');block.hidden=!active||(!hasCircles&&!$('circleNotificationsStatus').textContent);
 $('friendRows').hidden=active&&!hasRequests;
 const empty=$('notificationsEmpty');empty.hidden=!active||hasRequests||hasCircles||failed;
 empty.textContent=empty.hidden?'':(friendsRows===null||circleNotices===null?'Загрузка…':'Новых уведомлений нет');
}
function renderCircleNotifications(){
 syncNotificationsEmpty();if(friendsMode!=='requests'||$('friendsScreen').hidden)return;
 const signature=JSON.stringify(circleNotices);if(signature===circleNoticeSignature)return;circleNoticeSignature=signature;
 const list=$('circleNotificationsRows');list.replaceChildren();
 if(!circleNotices?.length)return;
 for(const p of circleNotices){
  const button=document.createElement('button');button.type='button';button.className='circleNotice';
  const face=document.createElement('span');face.className='circleNoticeAvatar';putAvatar(face,p.avatarPhoto,p.name);
  const text=document.createElement('span');text.className='circleNoticeText';const name=document.createElement('b');name.textContent=p.placeTitle;const desc=document.createElement('span');desc.textContent=p.name+' · новый пулл';const time=document.createElement('small');time.textContent=elapsedLabel(Date.parse(p.updatedAt));text.append(name,desc,time);
  const play=document.createElement('span');play.className='circleNoticePlay';play.textContent='▶';button.append(face,text,play);
  button.onclick=async()=>{
   if(button.disabled)return;button.disabled=true;const owner=friendsOwner;
   try{let place=serverObjects.find(o=>o.id===p.placeId);if(!place){await loadWorld();place=serverObjects.find(o=>o.id===p.placeId);}if(owner!==friendsOwner||$('friendsScreen').hidden)return;
    if(!isCommunity(place)){ $('circleNotificationsStatus').textContent='Заведение пока недоступно';return;}
    const clips=await profileRequest('/api/communities/'+encodeURIComponent(p.placeId)+'/circles?clipId='+encodeURIComponent(p.id));if(owner!==friendsOwner||$('friendsScreen').hidden)return;
    const clip=clips.find(c=>c.id===p.id&&circleNoticeKey(c)===circleNoticeKey(p));
    if(!clip){$('circleNotificationsStatus').textContent='Пулл уже недоступен';refreshCircleNotifications(true);return;}
    closeFriendsScreen();openCommunity(place);playCircle(clip);
   }catch(e){if(owner===friendsOwner)$('circleNotificationsStatus').textContent=e.message;}finally{button.disabled=false;}
  };
  list.append(button);
 }
}
// Compatibility with an older deployed backend: existing subscription/activity/circle APIs.
async function legacyCircleNotifications(owner){
 const [places,activity]=await Promise.all([profileRequest('/api/communities/mine'),profileRequest('/api/place-activity')]);
 if(owner!==friendsOwner)return [];
 if(!Array.isArray(places)||!Array.isArray(activity))throw Error('Не удалось загрузить подписки');
 const latest=new Map(activity.map(a=>[String(a.id),Number(a.circleAt)||0]));
 const active=places.map(p=>({id:String(p._id),title:p.title,at:latest.get(String(p._id))||0})).filter(p=>p.at>0).sort((a,b)=>b.at-a.at);
 const ids=new Set(active.map(p=>p.id));for(const id of circleNoticeCache.keys())if(!ids.has(id))circleNoticeCache.delete(id);
 let index=0,failed=false;
 async function worker(){while(index<active.length&&owner===friendsOwner){const p=active[index++],cached=circleNoticeCache.get(p.id);
   if(cached&&cached.at===p.at&&Date.now()-cached.fetched<60000)continue;
   try{const rows=await profileRequest('/api/communities/'+encodeURIComponent(p.id)+'/circles');if(owner===friendsOwner&&Array.isArray(rows))circleNoticeCache.set(p.id,{at:p.at,fetched:Date.now(),rows:rows.map(r=>({...r,placeId:p.id,placeTitle:p.title}))});}
   catch(e){if(e.status===404||e.message==='Сервер: HTTP 404'){if(owner===friendsOwner)circleNoticeCache.delete(p.id);}else failed=true;}
 }}
 await Promise.all(Array.from({length:Math.min(4,active.length)},()=>worker()));if(owner!==friendsOwner)return [];
 if(failed&&!circleNoticeCache.size)throw Error('Не удалось загрузить пуллы');
 return active.flatMap(p=>circleNoticeCache.get(p.id)?.rows||[]).filter(p=>!p.mine&&!p.viewed&&Date.parse(p.updatedAt)>Date.now()-86400000).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt)).slice(0,100);
}
async function refreshCircleNotifications(force=false){
 if(!friendsOwner||mapLeaving||document.hidden||circleNoticeBusy||(!force&&Date.now()-circleNoticeAt<18000))return;
 const owner=friendsOwner,seq=++circleNoticeSeq;circleNoticeBusy=true;circleNoticeAt=Date.now();
 try{
  let rows;
  try{rows=await profileRequest('/api/notifications/circles');}
  catch(e){if(e.status!==404&&e.message!=='Сервер: HTTP 404')throw e;rows=await legacyCircleNotifications(owner);}
  if(owner!==friendsOwner||seq!==circleNoticeSeq||!Array.isArray(rows))return;
  const previous=new Set((circleNotices||[]).map(circleNoticeKey)),hadRows=circleNotices!==null;
  circleNotices=rows.filter(p=>!p.mine&&!p.viewed&&!circleNoticeSeen.has(circleNoticeKey(p))).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt)).slice(0,100);
  const added=circleNotices.filter(p=>!previous.has(circleNoticeKey(p)));
  circleNoticeError=false;$('circleNotificationsStatus').textContent='';updateNotificationBadge();renderCircleNotifications();
  if(hadRows&&added.length&&$('friendToast').hidden&&$('friendsScreen').hidden&&$('authPopup').hidden&&$('directPanel').hidden&&$('geoIntro')?.hidden&&!document.hidden){
   $('friendToastOpen').textContent=added.length===1?'Новый пулл · '+added[0].placeTitle:'Новые пуллы в подписках: '+added.length;
   $('friendToast').hidden=false;clearTimeout(friendToastTimer);friendToastTimer=setTimeout(()=>{$('friendToast').hidden=true;},6000);
  }
 }catch(e){if(owner===friendsOwner&&seq===circleNoticeSeq){circleNoticeError=true;$('circleNotificationsStatus').textContent='Не удалось загрузить уведомления';syncNotificationsEmpty();}}
 finally{if(seq===circleNoticeSeq)circleNoticeBusy=false;}
}
function markCircleNotificationViewed(p){
 if(!friendsOwner||p.mine)return;
 const key=circleNoticeKey(p);circleNoticeSeen.add(key);
 while(circleNoticeSeen.size>400)circleNoticeSeen.delete(circleNoticeSeen.values().next().value);
 try{localStorage.setItem('geoar.circleNotices.'+friendsOwner,JSON.stringify([...circleNoticeSeen]));}catch{}
 if(circleNotices){circleNotices=circleNotices.filter(c=>circleNoticeKey(c)!==key);updateNotificationBadge();renderCircleNotifications();}
}
function friendMessage(t){$('friendMessage').textContent=t;}
function closeFriendsScreen(){$('friendsScreen').hidden=true;}
function syncFriendsAccount(){
 const owner=myUser&&!myUser.guest?myUser.id:'';
 $('requestsOpen').hidden=true;
 if(owner!==friendsOwner){friendsOwner=owner;resetCircleNotifications(owner);friendsSeq++;friendsLoading=false;friendsNoticeError=false;friendsRows=null;friendsSignature='';closeFriendsScreen();$('requestsBadge').hidden=true;$('friendToast').hidden=true;clearTimeout(friendToastTimer);$('friendRows').replaceChildren();}
}
function setFriendsMode(mode){
 friendsMode=mode;friendsSignature='';circleNoticeSignature='';const isNotice=mode==='requests',screen=$('friendsScreen');screen.classList.toggle('notificationsOnly',isNotice);screen.setAttribute('aria-label',isNotice?'Уведомления':'Друзья');$('friendsScreenTitle').hidden=isNotice;$('friendsAddBlock').hidden=isNotice;$('friendRows').hidden=false;renderFriendsRows();renderCircleNotifications();
}
function openFriendsScreen(mode='friends'){
 if(!myUser||myUser.guest)return;
 $('friendToast').hidden=true;closeAuthPrompt();$('friendsScreen').hidden=false;$('friendsScreen').scrollTop=0;friendMessage('');if(mode==='requests'){if(friendsNoticeError)friendMessage('Не удалось загрузить уведомления');}setFriendsMode(mode);refreshFriends(true);
}
function renderFriendsRows(){
 const list=$('friendRows');if($('friendsScreen').hidden)return;
 const incoming=(friendsRows||[]).filter(p=>p.state==='incoming'),accepted=(friendsRows||[]).filter(p=>p.state==='accepted').sort((a,b)=>a.name.localeCompare(b.name,'ru')),outgoing=(friendsRows||[]).filter(p=>p.state==='outgoing');
 const signature=JSON.stringify([friendsMode,friendsRows===null,incoming,accepted,outgoing]);if(signature===friendsSignature){syncNotificationsEmpty();return;}friendsSignature=signature;list.replaceChildren();
 function empty(message){const p=document.createElement('p');p.className='urbanFriendEmpty';p.textContent=message;list.append(p);}
 function heading(title,count){const h=document.createElement('h3');h.className='urbanFriendGroup';h.textContent=title;const n=document.createElement('span');n.textContent=String(count);h.append(n);list.append(h);}
 function renderRow(p){
  const row=document.createElement('div');row.className='urbanFriendRow';
  const label=document.createElement('div');label.className='urbanFriendIdentity';
  const name=document.createElement('b');name.textContent=p.name;
  const handle=document.createElement('span');handle.className='urbanFriendUsername';handle.textContent=p.username||p.login?'@'+(p.username||p.login):'';handle.hidden=!handle.textContent;label.append(name,handle);
  if(p.state!=='accepted'){const state=document.createElement('small');state.className='urbanFriendState';state.textContent=p.state==='incoming'?'Хочет добавить тебя в друзья':'Ожидает подтверждения';label.append(state);}
  const identity=document.createElement('div');identity.className='friendProfileLink';const wrap=document.createElement('span');wrap.className='urbanFriendAvatarWrap';const face=document.createElement('span');face.className='friendProfileFace';putAvatar(face,p.avatarPhoto,p.name);wrap.append(face);
  if(p.state==='accepted'&&p.online===true){const dot=document.createElement('span');dot.className='urbanOnlineDot';dot.setAttribute('role','img');dot.setAttribute('aria-label','В сети');wrap.append(dot);}
  identity.append(wrap,label);bindProfileLink(identity,p,{source:'friends'});row.append(identity);
  const actions=document.createElement('div');actions.className='urbanFriendActions';row.append(actions);
  const action=(title,run,cls='',icon='')=>{const b=document.createElement('button');b.type='button';b.className=cls;b.setAttribute('aria-label',title);b.title=title;if(icon){b.innerHTML=icon;}else b.textContent=title;b.onclick=async()=>{if(friendBusy)return;b.disabled=true;try{await run();}catch{}finally{b.disabled=false;}};actions.append(b);};
  const remove=()=>friendAction('/api/friends/'+encodeURIComponent(p.id),'DELETE');
  if(p.state==='incoming'){action('Принять',()=>friendAction('/api/friends/'+encodeURIComponent(p.id)+'/accept','POST'),'friendAccept');action('Отклонить',remove,'urbanFriendSecondary');}
  else if(p.state==='accepted'){
   action('Написать',()=>openDirect(p),'urbanFriendMessage','<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.5-4A8.5 8.5 0 1 1 21 11.5Z"/></svg>');
   action('Удалить из друзей',()=>{if(confirm('Удалить '+p.name+' из друзей?'))return remove();},'urbanFriendRemove','<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>');
  }else action('Отменить',remove,'urbanFriendSecondary');
  list.append(row);
 }
 if(friendsMode==='requests'){incoming.forEach(renderRow);syncNotificationsEmpty();return;}
 if(friendsRows===null){empty('Загрузка…');return;}
 heading('Мои друзья',accepted.length);if(!accepted.length)empty('Пока нет друзей');else accepted.forEach(renderRow);
 if(outgoing.length){heading('Отправленные заявки',outgoing.length);outgoing.forEach(renderRow);}
}
async function refreshFriends(force=false){
 if(!myUser||myUser.guest)return;
 refreshCircleNotifications(force);if(!force&&friendsLoading)return;
 const owner=myUser.id,seq=++friendsSeq;friendsLoading=true;
 try{
  const rows=await profileRequest('/api/friends');if(seq!==friendsSeq||myUser?.id!==owner||!Array.isArray(rows))return;
  const previous=new Set((friendsRows||[]).filter(p=>p.state==='incoming').map(p=>p.id));
  const incoming=rows.filter(p=>p.state==='incoming'),added=incoming.filter(p=>!previous.has(p.id));
  const hadRows=friendsRows!==null;friendsRows=rows;window.urbanMapSocialLayout?.();
  if(friendsNoticeError&&$('friendMessage').textContent==='Не удалось загрузить уведомления')friendMessage('');friendsNoticeError=false;updateNotificationBadge();
  if(hadRows&&added.length&&!document.hidden&&$('friendsScreen').hidden&&$('authPopup').hidden&&$('directPanel').hidden&&$('geoIntro')?.hidden){$('friendToastOpen').textContent=added.length===1?added[0].name+' хочет добавить тебя в друзья':'Новые заявки в друзья: '+added.length;$('friendToast').hidden=false;clearTimeout(friendToastTimer);friendToastTimer=setTimeout(()=>{$('friendToast').hidden=true;},6000);}
  renderFriendsRows();
 }catch(e){if(seq===friendsSeq&&myUser?.id===owner){friendsNoticeError=true;if(!$('friendsScreen').hidden)friendMessage(friendsMode==='requests'?'Не удалось загрузить уведомления':'Не удалось загрузить друзей');syncNotificationsEmpty();}}
 finally{if(seq===friendsSeq)friendsLoading=false;}
}
$('requestsOpen').onclick=()=>openFriendsScreen('requests');$('friendsClose').onclick=closeFriendsScreen;$('friendToastOpen').onclick=()=>{if(!window.urbanCatOpen?.())openFriendsScreen('requests');};$('friendToastClose').onclick=()=>{$('friendToast').hidden=true;clearTimeout(friendToastTimer);};
async function friendAction(path,method,body){
 if(!myUser||myUser.guest||friendBusy)return;
 const owner=myUser.id;friendBusy=true;
 try{
  const result=await profileRequest(path,method,body);
  if(myUser?.id!==owner)return;
  if(result.state==='outgoing'||result.state==='accepted')geoarTrack(result.state==='outgoing'?'friend_request':'friend_accept');friendMessage(result.state==='outgoing'?'Заявка отправлена':result.state==='incoming'?'Прими входящую заявку':result.state==='accepted'?'Вы теперь друзья':'Готово');
  await refreshFriends(true);refreshRealPeople();return result;
 }catch(e){friendMessage(e.message);throw e;}finally{friendBusy=false;}
}
$('friendLogin').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('friendAdd').click();}});
$('friendAdd').onclick=async()=>{const login=$('friendLogin').value.trim();if(!login){friendMessage('Введи username друга');return;}try{if(await friendAction('/api/friends/request','POST',{login}))$('friendLogin').value='';}catch{}};
$('mapFriendAction').onclick=async()=>{
 const p=mapSelected;if(!p||p.kind!=='people'||!myUser)return;
 try{const result=await friendAction(p.friendState==='incoming'?'/api/friends/'+encodeURIComponent(p.id)+'/accept':'/api/friends/request','POST',p.friendState==='incoming'?undefined:{id:p.id});if(result&&mapSelected?.id===p.id){p.friendState=result.state;renderPersonCard(p);}}
 catch(e){openProfile();friendMessage(e.message);}
};
$('profileOpen').onclick=openOwnSocial;$('profileClose').onclick=()=>{if(needsPublicUsername())return;$('profilePanel').hidden=true;if(returnToOwn&&myUser){returnToOwn=false;openOwnSocial();}else returnToOwn=false;};$('profileClose').addEventListener('click',()=>window.urbanReturnSettings?.());$('profileEditStatus').oninput=()=>{$('profileStatusCount').textContent=$('profileEditStatus').value.length+'/50';};
function switchPeople(){
 window.urbanMapSocialClear?.();loadTourProgress();placeFxFriendEpoch++;placeFxFriends.clear();refreshPlaceFx();clearInterval(realPeopleTimer);
 if(cityMap&&mapMarkersReady){if(mapSelected?.kind==='people')closeCityCard();for(const m of worldMarkers.filter(m=>m.o.kind==='people')){clearTimeout(m.arrivalTimer);m.marker.remove();}worldMarkers=worldMarkers.filter(m=>m.o.kind!=='people');if(!myUser)filterCity(mapLayer);}
 if(myUser){refreshRealPeople();realPeopleTimer=setInterval(()=>{if(!document.hidden&&!mapLeaving){updatePresence();refreshRealPeople();refreshFriends();refreshCommunity();loadCircles();}},20000);}
}
