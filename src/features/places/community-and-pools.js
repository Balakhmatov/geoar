let communityObject=null,communityData=null,communityEpoch=0,communityBusy=false,communityLoading=false,communityDirty=false,communityReturnOwn=false;
const FREE_POOL_PLACE='000000000000000000000000';
const freePoolContext=()=>({id:FREE_POOL_PLACE,title:'Пулл',freePool:true});
function circlePlaceById(id){return String(id)===FREE_POOL_PLACE?freePoolContext():serverObjects.find(o=>o.id===String(id));}
let createCircleMode=false;
function isCommunity(o){return !!o&&(o.freePool===true||(o.server===true&&!o.demo&&['business','history','tourism','event'].includes(o.type)));}
function communityMsg(t){$('communityMessage').textContent=t||'';}
function closeCommunity(){
 createCircleMode=false;localPoolSequence=null;$('communityPage').classList.remove('urbanFreePool');closePlaceCoupon();closeCircle();communityEpoch++;communityObject=null;communityData=null;communityBusy=false;communityLoading=false;communityDirty=false;$('communityPage').hidden=true;
 const back=communityReturnOwn;communityReturnOwn=false;if(back&&myUser)openOwnSocial();
}
function renderVenueInfo(o){
 const root=$('communityVenueInfo');root.replaceChildren();root.hidden=o.type!=='business';if(root.hidden)return;
 const add=(parent,tag,value,cls)=>{const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;parent.append(e);return e;};
 const link=(parent,url,label)=>{if(typeof url!=='string'||!url.startsWith('https://'))return;const a=add(parent,'a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';};

 add(root,'h3','Режим работы');add(root,'p',o.venueHours||'График пока не подтверждён');
 if(o.venueStatus)add(root,'small',o.venueStatus);
 if(o.venuePhone)add(root,'p',o.venuePhone);
 if(o.venueVerifiedAt)add(root,'small','Проверено по опубликованным данным: '+o.venueVerifiedAt);
 link(root,o.venueHoursSource,'Источник графика ↗');
 if(o.venueSpaces.length){add(root,'h3','Пространства комплекса');for(const v of o.venueSpaces){const item=add(root,'div','','venueSpace');add(item,'b',v.title);add(item,'small',v.format||'');add(item,'p',v.hours||'График уточняется');if(v.status)add(item,'small',v.status);link(item,v.sourceUrl,'Подробнее ↗');}}
}
function openCommunity(o,fromOwn=false){
 if(!isCommunity(o))return;if(!o.freePool)geoarTrack('community_open',o.id);
 closeCityCard();closeSocialProfile();$('profilePanel').hidden=true;communityEpoch++;communityObject=o;communityData=null;communityBusy=false;communityLoading=false;communityDirty=false;communityReturnOwn=fromOwn;createCircleMode=false;closePlaceCoupon();closeCircle();$('communityPage').classList.toggle('urbanFreePool',!!o.freePool);placePoolLimit=30;placePoolSignature='';$('urbanPoolsCount').textContent='';$('urbanPoolsMore').hidden=true;$('urbanPlacePeople').open=false;$('urbanPlaceAbout').open=false;$('circleList').replaceChildren();$('circleMessage').textContent='';
 communityMemberTab='followers';$('communityMemberList').scrollTop=0;$('communityPage').hidden=false;$('communityPage').scrollTop=0;if(o.freePool){$('urbanEventInfo').hidden=true;$('communityTitle').textContent='Пулл';$('communityCircleBlock').hidden=false;$('circleRecord').hidden=!!myUser?.guest;return;}renderCommunityRoutes(o);$('communityTitle').textContent=o.title;if(cardVisitTarget!==o.id&&!tourActionBusy){cardVisitTarget='';cardVisitMessage='';}renderTourVisitCard();if(isTourLandmark(o)&&myUser&&!tourProgressLoaded)loadTourProgress();$('communityTag').textContent=o.tag||'Место PullUp!';const eventInfo=$('urbanEventInfo');eventInfo.hidden=o.type!=='event';eventInfo.textContent=o.type==='event'?[o.eventOrganizerName||'Организатор: PullUp!',o.eventStart?'Начало: '+new Date(o.eventStart).toLocaleString('ru-RU'):'',o.eventEnd?'До: '+new Date(o.eventEnd).toLocaleString('ru-RU'):'',o.venueAddress].filter(Boolean).join(' · '):'';
 const detailed=touristGuideTexts[o.id]||'';const full=o.description||'';const overlap=full&&detailed&&(detailed.trim().includes(full.trim())||full.trim().includes(detailed.trim()));const main=overlap?(detailed.length>full.length?detailed:full):(full||detailed||'Место PullUp!');const extra=full&&detailed&&!overlap?detailed:'';$('communityDescription').textContent=main;$('communityGuideText').textContent=extra;$('communityGuideDetails').hidden=!extra;renderVenueInfo(o);
 const photo=$('communityCover'),credit=$('communityCredit'),p=activePlacePhoto(o);photo.onload=null;photo.onerror=null;photo.hidden=true;photo.removeAttribute('src');credit.hidden=true;credit.removeAttribute('href');const source=$('communitySource');source.hidden=!o.sourceUrl;source.removeAttribute('href');if(o.sourceUrl)source.href=o.sourceUrl;if(p?.url)loadActivePlacePhoto(photo,o,false,()=>{credit.hidden=true;},shown=>{credit.hidden=!shown?.creditUrl;if(shown?.creditUrl)credit.href=shown.creditUrl;credit.textContent=shown?.credit?'Фото: '+shown.credit+' ↗':'Источник фотографии ↗';},p);
 $('communityAR').hidden=!o.ar;$('communityStatusInput').value='';$('communityStatusCount').textContent='0/50';
 $('communityFriends').replaceChildren();$('communityPosts').replaceChildren();communityMsg('');renderCommunity();refreshCommunity();loadCircles();
}

let communityMemberTab='followers';
function renderCommunityMembers(){
 const data=communityData,items=data?.members?.[communityMemberTab]||[],list=$('communityMemberList'),empty=$('communityMemberEmpty'),more=$('communityMemberMore'),top=list.scrollTop;
 for(const btn of document.querySelectorAll('[data-member-tab]'))btn.setAttribute('aria-pressed',String(btn.dataset.memberTab===communityMemberTab));
 list.replaceChildren();list.hidden=!items.length;
 empty.textContent=!data?'Загрузка участников…':items.length?'':({followers:'Пока нет подписчиков',online:'Сейчас нет подписчиков онлайн',here:'Пока никто не отметил присутствие'})[communityMemberTab];
 for(const p of items){
  const node=document.createElement('div');node.className='communityMember';
  const face=document.createElement('span');face.className='communityMemberFace';const avatar=document.createElement('span');avatar.className='communityAvatar';putAvatar(avatar,p.avatarPhoto,p.name);face.append(avatar);
  if(p.online){const dot=document.createElement('span');dot.className='communityMemberOnline';dot.setAttribute('aria-label','Онлайн');face.append(dot);}
  const name=document.createElement('span');name.className='communityMemberName';name.textContent=p.name;name.title=p.name;node.append(face,name);
  if(p.here){const tag=document.createElement('span');tag.className='communityMemberHere';tag.textContent='Здесь';node.append(tag);}
  bindProfileLink(node,p,{source:'community',place:communityObject?.id});list.append(node);
 }
 const count=Number(data?.[communityMemberTab]||0);more.hidden=count<=items.length||!items.length;more.textContent=more.hidden?'':'Показано '+items.length+' из '+count;
 list.scrollTop=top;
}
for(const btn of document.querySelectorAll('[data-member-tab]'))btn.onclick=()=>{communityMemberTab=btn.dataset.memberTab;$('communityMemberList').scrollTop=0;renderCommunityMembers();};

function renderCommunity(){
 if(!communityObject||communityObject.freePool)return;
 $('communityGuest').hidden=!!myUser&&!myUser.guest;$('communityControls').hidden=!myUser;$('communityStatusBlock').hidden=!myUser||!!myUser?.guest;$('communityCircleBlock').hidden=!myUser;$('circleRecord').hidden=!!myUser?.guest;
 const data=communityData,mine=data?.mine||{},disabled=!data||communityBusy||!!myUser?.guest;
 $('communityFollowers').textContent=data?.followers??'—';$('communityOnlineCount').textContent=data?.online??'—';$('communityHereCount').textContent=data?.here??'—';$('communityGoingCount').textContent=data?.going??'—';renderCommunityMembers();renderPlaceAchievement();
 const follow=$('communityFollow');follow.disabled=!!myUser&&!myUser.guest&&disabled;follow.setAttribute('aria-pressed',String(!!mine.following));follow.textContent=mine.following?'Подписан':'Подписаться';const count=data?.followers;$('urbanPlaceFollowerCount').textContent=count===undefined?'— подписчиков':count+' '+(count%10===1&&count%100!==11?'подписчик':count%10>=2&&count%10<=4&&!(count%100>=12&&count%100<=14)?'подписчика':'подписчиков');renderPlaceBonus();
 for(const [id,intent] of [['communityHere','here'],['communityGoing','going']]){const btn=$(id);btn.disabled=disabled;btn.setAttribute('aria-pressed',String(mine.intent===intent));}
 $('communityHere').textContent=mine.intent==='here'?'✓ Я здесь':'Я здесь';$('communityGoing').textContent=mine.intent==='going'?'✓ Собираюсь':'Собираюсь';
 $('communityIntentHint').textContent=mine.intent==='here'?'Ты отметил присутствие. Отметка действует до 2 часов. Нажми ещё раз, чтобы убрать.':mine.intent==='going'?'Ты собираешься сюда. Отметка действует до 24 часов. Нажми ещё раз, чтобы убрать.':'Отметка добровольная и видна участникам места. «Я здесь» — 2 часа, «Собираюсь» — 24 часа.';
 $('communityPost').disabled=disabled;$('communityClearStatus').hidden=!mine.status;$('communityClearStatus').disabled=disabled;
 if(!communityDirty){$('communityStatusInput').value=mine.status||'';$('communityStatusCount').textContent=$('communityStatusInput').value.length+'/50';}
 $('communityFriendBlock').hidden=!data?.friendCount;
 $('communityFriendTitle').textContent='Твои друзья · '+(data?.friendCount||0);
 const friends=$('communityFriends');friends.replaceChildren();
 for(const p of data?.friends||[]){const node=document.createElement('div');node.className='communityFriend';const face=document.createElement('div');face.className='communityAvatar';putAvatar(face,p.avatarPhoto,p.name);const name=document.createElement('span');name.textContent=p.name;node.append(face,name);bindProfileLink(node,p,{source:'community',place:communityObject?.id});friends.append(node);}
 const posts=$('communityPosts');posts.replaceChildren();
 for(const p of data?.posts||[]){const row=document.createElement('div');row.className='communityPostRow';const face=document.createElement('div');face.className='communityAvatar';putAvatar(face,p.avatarPhoto,p.name);const body=document.createElement('div');body.style.minWidth='0';const name=document.createElement('b');name.textContent=p.name;const age=document.createElement('small');age.textContent=' · '+elapsedLabel(Date.parse(p.updatedAt));const status=document.createElement('div');status.className='communityPostText';status.textContent=p.status;body.append(name,age,status);row.append(face,body);bindProfileLink(face,p,{source:'community',place:communityObject?.id});bindProfileLink(name,p,{source:'community',place:communityObject?.id});posts.append(row);}
 if(data&&!data.posts.length){const empty=document.createElement('p');empty.textContent='Пока никто не поделился статусом.';posts.append(empty);}
}
async function refreshCommunity(){
 if(!communityObject||communityObject.freePool||!myUser||communityLoading||document.hidden)return;
 const epoch=communityEpoch,owner=myUser.id;communityLoading=true;
 try{const data=await profileRequest('/api/communities/'+encodeURIComponent(communityObject.id));if(epoch!==communityEpoch||myUser?.id!==owner)return;communityData=data;renderCommunity();communityMsg('');}
 catch(e){if(epoch===communityEpoch){communityMsg('Не удалось загрузить сообщество: '+e.message);if(e.status===401)restoreProfile();}}
 finally{if(epoch===communityEpoch)communityLoading=false;}
}
async function changeCommunity(body){
 if(!communityObject||!myUser||myUser.guest||!communityData||communityBusy||communityLoading)return;
 const epoch=communityEpoch,owner=myUser.id;communityBusy=true;renderCommunity();communityMsg('');
 try{
  const data=await profileRequest('/api/communities/'+encodeURIComponent(communityObject.id),'PATCH',body);
  if(epoch!==communityEpoch||myUser?.id!==owner)return;
  if(body.following!==undefined){geoarTrack(body.following?'follow':'unfollow',communityObject.id);circleNoticeCache.clear();refreshCircleNotifications(true);}if(body.intent==='here'||body.intent==='going')geoarTrack(body.intent==='here'?'checkin':'going',communityObject.id);communityData.mine=data;if(body.status!==undefined)communityDirty=false;
  await refreshCommunity();
 }catch(e){if(epoch===communityEpoch)communityMsg(e.message);}
 finally{if(epoch===communityEpoch){communityBusy=false;renderCommunity();}}
}
$('communityBack').onclick=closeCommunity;$('communitySource').addEventListener('click',()=>{if(communityObject)geoarTrack('website_click',communityObject.id);});
$('mapCommunity').onclick=()=>{if(mapSelected)openCommunity(mapSelected);};
$('communityLogin').onclick=()=>{closeCommunity();openProfile();};
$('communityAR').onclick=()=>{const o=communityObject;if(o){communityReturnOwn=false;closeCommunity();showAR(true,o);}};
$('communityFollow').onclick=()=>{if(!myUser||myUser.guest){openProfile();return;}changeCommunity({following:!communityData?.mine?.following});};
$('communityGoing').onclick=()=>changeCommunity({intent:communityData?.mine?.intent==='going'?'none':'going'});
$('communityHere').onclick=()=>{
 if(communityData?.mine?.intent==='here'){changeCommunity({intent:'none'});return;}
 if(!navigator.geolocation){communityMsg('Геолокация недоступна');return;}
 if(communityBusy)return;const epoch=communityEpoch;communityBusy=true;renderCommunity();communityMsg('Проверяем, что ты рядом…');
 navigator.geolocation.getCurrentPosition(p=>{if(epoch!==communityEpoch)return;communityBusy=false;changeCommunity({intent:'here',fix:{lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy,t:p.timestamp}});},()=>{if(epoch!==communityEpoch)return;communityBusy=false;renderCommunity();communityMsg('Не удалось определить позицию. Проверь разрешения GPS.');},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
};
$('communityStatusInput').oninput=()=>{communityDirty=true;$('communityStatusCount').textContent=$('communityStatusInput').value.length+'/50';};
$('communityPost').onclick=()=>{const status=$('communityStatusInput').value.trim();if(!status){communityMsg('Напиши статус');return;}changeCommunity({status});};
$('communityClearStatus').onclick=()=>changeCommunity({status:''});
let circleGeneration=0,circleStream=null,circleRecorder=null,circleBlob=null,circleUrl='',circleTimer=null,circleSending=false,circleLoading=false;
let circleFacing='environment',circleSwitching=false,circleCanvas=null,circleOutput=null,circleDrawFrame=null;
function circleMsg(t){$('circleMessage').textContent=t||'';}
function releaseCircleMedia(){
 if(circleDrawFrame!==null)cancelAnimationFrame(circleDrawFrame);circleDrawFrame=null;
 if(circleOutput)circleOutput.getVideoTracks().forEach(t=>t.stop());circleOutput=null;circleCanvas=null;
 if(circleStream)circleStream.getTracks().forEach(t=>t.stop());circleStream=null;
 circleSwitching=false;
 $('circleFlip').hidden=true;$('circleFlip').disabled=false;$('circleStart').hidden=true;$('circleStart').disabled=false;
 $('circleVideo').classList.remove('circleMirror');
}
let activeCircleReaction=null,circleReactionBusy=false;
function circleMetric(kind,count,filled=false){const span=document.createElement('span');span.className='circleMetric';span.setAttribute('aria-label',(kind==='eye'?'Просмотры: ':'Лайки: ')+(count||0));span.innerHTML=kind==='eye'?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>':'<svg viewBox="0 0 24 24" fill="'+(filled?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 8.6c0 3.4-4.1 6.7-8.8 10.4-4.7-3.7-8.8-7-8.8-10.4a4.8 4.8 0 0 1 8.8-2.7 4.8 4.8 0 0 1 8.8 2.7Z"/></svg>';span.append(document.createTextNode(String(count||0)));return span;}
function showCircleReaction(p){$('circleReactions').hidden=false;$('circleViews').replaceChildren(circleMetric('eye',p.views));const btn=$('circleLike');btn.replaceChildren(circleMetric('heart',p.likes,!!p.liked));btn.setAttribute('aria-pressed',String(!!p.liked));btn.disabled=!!p.mine||!!myUser?.guest||circleReactionBusy;}
async function reactCircle(kind){const p=activeCircleReaction;if(!p||circleReactionBusy||!myUser||!communityObject)return;const epoch=communityEpoch;circleReactionBusy=true;showCircleReaction(p);try{const result=await profileRequest('/api/communities/'+encodeURIComponent(communityObject.id)+'/circles/'+encodeURIComponent(p.id)+'/'+kind,'POST',{version:p.updatedAt,...(kind==='like'?{liked:!p.liked}:{})});if(activeCircleReaction===p&&epoch===communityEpoch){Object.assign(p,result);window.urbanFeedPoolReaction?.(p,result);showCircleReaction(p);loadCircles();}}catch(e){if(activeCircleReaction===p)circleMsg(e.message);}finally{circleReactionBusy=false;if(activeCircleReaction)showCircleReaction(activeCircleReaction);}}
$('circleLike').onclick=()=>reactCircle('like');
function circleTheme(id){let n=0;for(const ch of String(id||''))n=(n*31+ch.charCodeAt(0))>>>0;return n%5;}
let circleProgressFrame=0,circleProgressWaiting=false,circleLastTime=0,circleLastSample=0,circleReturnProfile=null,circleReturnDirect=null,circleReturnFeed=null;
const circleViewedCache=new Map();
function circleViewKey(p){return String(p.id)+':'+String(Date.parse(p.updatedAt));}
function viewedSet(){const uid=String(myUser?.id||'');if(!circleViewedCache.has(uid)){let values=[];try{const stored=JSON.parse(localStorage.getItem('pullup.circleViewed.'+uid)||'[]');if(Array.isArray(stored))values=stored.filter(x=>typeof x==='string').slice(-400);}catch{}circleViewedCache.set(uid,new Set(values));}return circleViewedCache.get(uid);}
function isCircleViewed(p){return !!p.viewed||viewedSet().has(circleViewKey(p))||(!p.mine&&circleNoticeSeen.has(circleNoticeKey(p)));}
function decorateCircleViewed(el,p){el.dataset.circleKey=circleViewKey(p);el.dataset.circleSeen=String(isCircleViewed(p));}
function markCircleViewed(p){p.viewed=true;const key=circleViewKey(p),seen=viewedSet();seen.add(key);while(seen.size>400)seen.delete(seen.values().next().value);try{localStorage.setItem('pullup.circleViewed.'+String(myUser?.id||''),JSON.stringify([...seen]));}catch{}for(const el of document.querySelectorAll('[data-circle-key]'))if(el.dataset.circleKey===key){el.dataset.circleSeen='true';if(el.dataset.storyRing)el.dataset.storyRing='seen';}}
function drawCircleProgress(time){const v=$('circleVideo'),d=v.duration,pct=Number.isFinite(d)&&d>0?Math.max(0,Math.min(1,time/d)):0;$('circleProgressArc').setAttribute('stroke-dashoffset',String(100-pct*100));}
function stopCircleProgress(){if(circleProgressFrame)cancelAnimationFrame(circleProgressFrame);circleProgressFrame=0;}
function circleProgressTick(now){circleProgressFrame=0;const v=$('circleVideo');if(!(activeCircleReaction||circleUrl)||v.paused||v.ended||circleProgressWaiting)return;const t=v.currentTime;if(t!==circleLastTime){circleLastTime=t;circleLastSample=now;}const smooth=t+Math.min(.10,Math.max(0,(now-circleLastSample)/1000))*v.playbackRate;drawCircleProgress(smooth);circleProgressFrame=requestAnimationFrame(circleProgressTick);}
function circlePlaybackSync(event){const v=$('circleVideo'),isPlayback=!!(activeCircleReaction||circleUrl),type=event?.type||'';if(type==='waiting'||type==='seeking')circleProgressWaiting=true;if(type==='playing'||type==='seeked'||type==='loadedmetadata'||type==='canplay')circleProgressWaiting=false;$('circlePlayGlyph').hidden=true;$('circleProgress').hidden=!isPlayback;
 if(!isPlayback||v.paused||v.ended||circleProgressWaiting){stopCircleProgress();drawCircleProgress(v.currentTime||0);return;}if(!circleProgressFrame){circleLastTime=v.currentTime;circleLastSample=performance.now();drawCircleProgress(v.currentTime);circleProgressFrame=requestAnimationFrame(circleProgressTick);}}
function dismissCircle(){if(window.urbanHomeStoryDismiss?.())return;if(circleReturnFeed){const ret=circleReturnFeed;closeCommunity();window.urbanFeedReturn?.(ret);return;}const dm=circleReturnDirect;if(dm){closeCommunity();if(dm.epoch===directEpoch&&dm.owner===directOwner){if(dm.fromFriends)$('friendsScreen').hidden=false;$('directPanel').hidden=false;directInboxSignature='';if(!directPeer)renderDirectInbox(directInboxRows);$('directList').scrollTop=dm.scroll;refreshDirectInbox();}return;}const origin=circleReturnProfile;if(origin&&communityReturnOwn){closeCommunity();requestAnimationFrame(()=>{if(!$('socialProfile').hidden)$('socialProfile').scrollTop=origin.scroll;});}else if(createCircleMode||communityObject?.freePool){closeCommunity();}else closeCircle();}

function toggleCirclePlayback(){const v=$('circleVideo');if(!(activeCircleReaction||circleUrl)||v.srcObject)return;if(v.paused||v.ended){if(v.ended)v.currentTime=0;v.play().catch(()=>{});}else v.pause();}
function closeCircle(){
 window.urbanClosePoolComments?.(false);$('circleStoryBars').hidden=true;
 circleReturnProfile=null;circleReturnDirect=null;circleReturnFeed=null;stopCircleProgress();circleProgressWaiting=false;
 activeCircleReaction=null;circleReactionBusy=false;$('circlePreview').classList.remove('circleFullscreen','pullPlayback');$('communityPage').classList.remove('circlePlaying');$('circleClose').textContent='Закрыть';$('circleClose').removeAttribute('aria-label');$('circleReactions').hidden=true;$('circleAuthor').hidden=true;$('circleVideo').onplaying=null;
 circleGeneration++;clearTimeout(circleTimer);circleTimer=null;
 if(circleRecorder&&circleRecorder.state!=='inactive'){try{circleRecorder.stop();}catch{}}
 circleRecorder=null;releaseCircleMedia();
 const v=$('circleVideo');v.pause();v.srcObject=null;v.removeAttribute('src');v.load();v.muted=false;v.controls=false;$('circleProgressArc').setAttribute('stroke-dashoffset','100');$('circlePlayGlyph').hidden=true;$('circleProgress').hidden=true;$('circlePreview').removeAttribute('data-circle-theme');
 if(circleUrl)URL.revokeObjectURL(circleUrl);circleUrl='';circleBlob=null;circleSending=false;
 $('circlePreview').hidden=true;$('circleStop').hidden=true;$('circleStop').disabled=false;$('circleSend').hidden=true;$('circleDelete').hidden=true;
}
let placePoolLimit=30,placePoolSignature='',localPoolSequence=null;
async function loadCircles(){
 if(!communityObject||communityObject.freePool||!myUser||circleLoading===communityEpoch||document.hidden)return;
 const epoch=communityEpoch,place=communityObject.id;circleLoading=epoch;
 try{
  let rows=[],more=false;
  for(let offset=0;offset<placePoolLimit;offset+=30){
   const response=await fetch('/api/communities/'+encodeURIComponent(place)+'/circles?offset='+offset,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(12000):undefined});
   if(!response.ok)throw Error('HTTP '+response.status);const page=await response.json();if(!Array.isArray(page))throw Error('Неверные данные пуллов');
   rows.push(...page);more=response.headers.get('X-Pools-More')==='1';if(!more||!page.length)break;
  }
  if(epoch!==communityEpoch||!communityObject)return;
  $('urbanPoolsCount').textContent=String(rows.length)+(more?'+':'');$('urbanPoolsMore').hidden=!more;
  const signature=JSON.stringify(rows);if(signature===placePoolSignature)return;placePoolSignature=signature;
  const list=$('circleList'),rail=list.parentElement,scroll=rail.scrollLeft;list.replaceChildren();
  rows.forEach((p,i)=>{const btn=document.createElement('button');btn.className='circleTile';const bubble=document.createElement('span');bubble.className='circleBubble';bubble.dataset.circleTheme=String(circleTheme(p.id));decorateCircleViewed(bubble,p);
   if(validAvatar(p.avatarPhoto)){const thumb=document.createElement('img');thumb.src=p.avatarPhoto;thumb.alt='';thumb.loading='lazy';bubble.append(thumb);}
   if(i<10){const video=document.createElement('video');video.muted=true;video.playsInline=true;video.preload='metadata';video.src='/api/communities/'+encodeURIComponent(place)+'/circles/'+encodeURIComponent(p.id)+'?t='+encodeURIComponent(p.updatedAt)+'#t=0.1';video.onerror=()=>video.remove();bubble.append(video);}
   const name=document.createElement('span');name.textContent=p.username?'@'+p.username:p.name||'Пользователь';const counts=document.createElement('span');counts.className='circleCounts';counts.append(circleMetric('eye',p.views),circleMetric('heart',p.likes,true));btn.append(bubble,name,counts);btn.onclick=()=>{localPoolSequence={place,rows:rows.slice(),index:i};playCircle(p);};list.append(btn);
  });rail.scrollLeft=scroll;
 }catch(e){if(epoch===communityEpoch)circleMsg('Пуллы недоступны: '+e.message);}
 finally{if(circleLoading===epoch)circleLoading=false;}
}
$('urbanPoolsMore').onclick=()=>{placePoolLimit+=30;loadCircles();};
function playCircle(p){
 if(!communityObject||!myUser)return;if(!communityObject.freePool){geoarTrack('circle_view',communityObject.id);fxMarkCircleSeen(communityObject.id,p.updatedAt);}closeCircle();const v=$('circleVideo');$('circlePreview').classList.add('circleFullscreen');$('communityPage').classList.add('circlePlaying');$('circleClose').textContent='×';$('circleClose').setAttribute('aria-label','Закрыть пулл');$('circlePreview').hidden=false;
 $('circleAuthor').hidden=false;putAvatar($('circleAuthorFace'),p.avatarPhoto,p.name);$('circleAuthorName').textContent=p.name;$('circleAuthorNick').textContent=p.login?'@'+p.login:'';$('circleAuthor').onclick=()=>openProfileFrom({id:p.userId,name:p.name,avatarPhoto:p.avatarPhoto},{source:'community',place:communityObject?.id});$('circleHint').textContent=elapsedLabel(Date.parse(p.updatedAt));$('circleDelete').hidden=!p.mine&&!myUser?.admin;$('circleDelete').textContent='Удалить пулл';activeCircleReaction=p;$('circlePreview').classList.add('pullPlayback');showCircleReaction(p);v.onplaying=()=>{v.onplaying=null;if(activeCircleReaction===p){markCircleViewed(p);if(!p.mine){markCircleNotificationViewed(p);reactCircle('view');}}};v.controls=false;$('circlePreview').dataset.circleTheme=String(circleTheme(p.id));$('circleProgress').hidden=false;v.src='/api/communities/'+encodeURIComponent(communityObject.id)+'/circles/'+encodeURIComponent(p.id)+'?t='+encodeURIComponent(p.updatedAt);v.play().catch(()=>{});window.urbanPoolBars?.();
}
$('circleVideo').addEventListener('click',toggleCirclePlayback);$('circleVideo').addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();toggleCirclePlayback();}});for(const evt of ['timeupdate','durationchange','loadedmetadata','play','playing','pause','ended','seeking','seeked','waiting','canplay'])$('circleVideo').addEventListener(evt,circlePlaybackSync);
function circleVideoConstraints(facing,exact=false){
 return {facingMode:exact?{exact:facing}:{ideal:facing},width:{ideal:360},height:{ideal:360},frameRate:{ideal:20,max:24}};
}
function circleSessionValid(gen,epoch,session){
 return gen===circleGeneration&&epoch===communityEpoch&&!document.hidden&&(!session||session===circleStream);
}
async function circleShowCamera(stream,facing){
 const v=$('circleVideo');v.muted=true;v.controls=false;v.classList.toggle('circleMirror',facing==='user');
 v.srcObject=new MediaStream(stream.getVideoTracks());await v.play().catch(()=>{});
}
function finishCircleRecording(){
 $('circleFlip').disabled=true;$('circleStop').disabled=true;
 if(circleRecorder?.state==='recording')circleRecorder.stop();
}
$('circleRecord').onclick=async()=>{
 if(!communityObject||!myUser||myUser.guest)return;
 if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){circleMsg('Запись видео пока не поддерживается этим браузером.');return;}
 closeCircle();const gen=circleGeneration,epoch=communityEpoch;circleMsg('');if(createCircleMode||communityObject.freePool){$('circlePreview').classList.add('circleFullscreen');$('communityPage').classList.add('circlePlaying');$('circleClose').textContent='×';$('circleClose').setAttribute('aria-label','Закрыть запись');}$('circlePreview').hidden=false;$('circleHint').textContent='Открываем камеру…';
 try{
  const stream=await navigator.mediaDevices.getUserMedia({video:circleVideoConstraints(circleFacing),audio:true});
  if(!circleSessionValid(gen,epoch)){stream.getTracks().forEach(t=>t.stop());return;}
  circleStream=stream;circleFacing=stream.getVideoTracks()[0]?.getSettings?.().facingMode||circleFacing;
  await circleShowCamera(stream,circleFacing);
  if(!circleSessionValid(gen,epoch,stream))return;
  $('circleFlip').hidden=false;$('circleStart').hidden=false;$('circleHint').textContent='Выбери камеру и начни запись · до 10 секунд';
 }catch(e){if(gen===circleGeneration){closeCircle();circleMsg('Камера или микрофон недоступны: '+e.message);}}
};
$('circleFlip').onclick=async()=>{
 if(!circleStream||circleSwitching||(circleRecorder&&!circleOutput))return;
 const gen=circleGeneration,epoch=communityEpoch,session=circleStream,oldFacing=circleFacing,nextFacing=oldFacing==='user'?'environment':'user';
 const flip=$('circleFlip'),start=$('circleStart');circleSwitching=true;flip.disabled=true;start.disabled=true;
 $('circleHint').textContent='Переключаем камеру…';
 // Phones may allow only one camera at a time; keep the microphone and the recording output alive.
 for(const track of session.getVideoTracks()){session.removeTrack(track);track.stop();}
 let switched=false;
 async function useCamera(facing){
  const media=await navigator.mediaDevices.getUserMedia({video:circleVideoConstraints(facing,true),audio:false});
  if(!circleSessionValid(gen,epoch,session)){media.getTracks().forEach(t=>t.stop());return false;}
  const track=media.getVideoTracks()[0];if(!track){media.getTracks().forEach(t=>t.stop());throw Error('Камера не найдена');}
  session.addTrack(track);circleFacing=track.getSettings?.().facingMode||facing;
  await circleShowCamera(session,circleFacing);
  return circleSessionValid(gen,epoch,session);
 }
 try{switched=await useCamera(nextFacing);}
 catch(e){
  if(circleSessionValid(gen,epoch,session)){
   try{await useCamera(oldFacing);}catch{
    if(circleSessionValid(gen,epoch,session)){
     if(circleRecorder?.state==='recording'){finishCircleRecording();}else{closeCircle();circleMsg('Не удалось переключить камеру. Открой запись снова.');}
    }
   }
  }
 }finally{
  if(circleSessionValid(gen,epoch,session)){
   circleSwitching=false;flip.disabled=false;start.disabled=false;
   $('circleHint').textContent=(switched?'':'Другая камера недоступна · ')+(circleRecorder?'Записываем · максимум 10 секунд':'Выбери камеру и начни запись · до 10 секунд');
  }
 }
};
$('circleStart').onclick=()=>{
 if(!circleStream||circleSwitching||circleRecorder)return;
 const gen=circleGeneration,epoch=communityEpoch,session=circleStream,v=$('circleVideo');
 const mime=['video/mp4','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported?.(t));
 const options={videoBitsPerSecond:400000,audioBitsPerSecond:32000,...(mime?{mimeType:mime}:{})};
 try{
  let recorder;
  // A stable canvas video track allows a single recording to survive changing physical cameras.
  try{
   const canvas=document.createElement('canvas');canvas.width=360;canvas.height=360;
   const ctx=canvas.getContext('2d',{alpha:false});
   if(!ctx||typeof canvas.captureStream!=='function')throw Error('Canvas stream unavailable');
   circleCanvas=canvas;
   const draw=()=>{
    if(!circleCanvas||circleCanvas!==canvas)return;
    if(v.readyState>=2&&v.videoWidth&&v.videoHeight&&!circleSwitching){
     const n=Math.min(v.videoWidth,v.videoHeight);ctx.save();
     if(circleFacing==='user'){ctx.translate(360,0);ctx.scale(-1,1);}
     ctx.drawImage(v,(v.videoWidth-n)/2,(v.videoHeight-n)/2,n,n,0,0,360,360);ctx.restore();
    }
    circleDrawFrame=requestAnimationFrame(draw);
   };
   draw();
   circleOutput=canvas.captureStream(20);
   if(!circleOutput.getVideoTracks().length)throw Error('Canvas video unavailable');
   for(const audio of session.getAudioTracks())circleOutput.addTrack(audio);
   recorder=new MediaRecorder(circleOutput,options);
  }catch(e){
   if(circleDrawFrame!==null)cancelAnimationFrame(circleDrawFrame);circleDrawFrame=null;
   if(circleOutput)circleOutput.getVideoTracks().forEach(t=>t.stop());circleOutput=null;circleCanvas=null;
   recorder=new MediaRecorder(session,options);
  }
  const chunks=[];circleRecorder=recorder;
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
  recorder.onerror=()=>{if(circleSessionValid(gen,epoch,session)){closeCircle();circleMsg('Не удалось записать видео.');}};
  recorder.onstop=()=>{
   if(!circleSessionValid(gen,epoch,session))return;clearTimeout(circleTimer);circleTimer=null;
   releaseCircleMedia();circleRecorder=null;v.srcObject=null;
   circleBlob=new Blob(chunks,{type:recorder.mimeType||mime||'video/mp4'});$('circleStop').hidden=true;$('circleStop').disabled=false;
   if(!circleBlob.size||circleBlob.size>750*1024){closeCircle();circleMsg('Видео получилось больше 750 КБ или не записалось. Попробуй ещё раз.');return;}
   circleUrl=URL.createObjectURL(circleBlob);v.src=circleUrl;v.muted=false;v.controls=false;circlePlaybackSync();$('circleHint').textContent='Просмотри и опубликуй. Каждый пулл сохраняется отдельно.';$('circleSend').hidden=false;
  };
  recorder.start();$('circleStart').hidden=true;$('circleStop').hidden=false;$('circleStop').disabled=false;
  $('circleFlip').hidden=!circleOutput;$('circleHint').textContent=circleOutput?'Записываем · камеру можно переключать':'Записываем · смена камеры доступна до записи';
  circleTimer=setTimeout(finishCircleRecording,10000);
 }catch(e){closeCircle();circleMsg('Не удалось начать запись: '+e.message);}
};
$('circleStop').onclick=finishCircleRecording;$('circleClose').onclick=dismissCircle;
function freshCircleFix(){
 return new Promise((resolve,reject)=>{
  if(!navigator.geolocation){reject(Error('GPS недоступен'));return;}
  navigator.geolocation.getCurrentPosition(p=>resolve({lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy,t:p.timestamp}),()=>reject(Error('Не удалось определить GPS')),{enableHighAccuracy:true,maximumAge:0,timeout:15000});
 });
}
$('circleSend').onclick=async()=>{
 if(!communityObject||!myUser||myUser.guest||!circleBlob||circleSending)return;
 const epoch=communityEpoch,gen=circleGeneration,id=communityObject.id,blob=circleBlob;circleSending=true;$('circleSend').disabled=true;$('circleHint').textContent=communityObject.freePool||myUser.admin===true?'Загружаем пулл…':'Проверяем GPS и загружаем…';
 try{
  const fix=communityObject.freePool||myUser.admin===true?null:await freshCircleFix();if(epoch!==communityEpoch||gen!==circleGeneration)return;
  const res=await fetch('/api/communities/'+encodeURIComponent(id)+'/circles',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/octet-stream','X-Geoar-Fix':JSON.stringify(fix)},body:blob,signal:AbortSignal.timeout?AbortSignal.timeout(25000):undefined});
  let data;try{data=await res.json();}catch{throw Error('HTTP '+res.status);}if(!res.ok)throw Error(data.error||'HTTP '+res.status);
  if(id!==FREE_POOL_PLACE)geoarTrack('circle_post',id);if(epoch===communityEpoch&&gen===circleGeneration){const back=createCircleMode||communityObject.freePool;if(back){closeCommunity();mapNotice('Пулл опубликован!');}else{closeCircle();circleMsg('Пулл опубликован!');loadCircles();}window.urbanHomeRefreshContent?.();if(!$('urbanDirectory').hidden)window.urbanFeedLoad?.(true);}
 }catch(e){if(epoch===communityEpoch&&gen===circleGeneration)$('circleHint').textContent=e.message;}
 finally{$('circleSend').disabled=false;if(gen===circleGeneration)circleSending=false;}
};
$('circleDelete').onclick=async()=>{
 if(!communityObject||!myUser||myUser.guest||circleSending)return;
 const epoch=communityEpoch,clip=activeCircleReaction;if(!clip||!confirm('Удалить этот пулл?'))return;circleSending=true;
 try{await profileRequest('/api/communities/'+encodeURIComponent(communityObject.id)+'/circles/'+encodeURIComponent(clip.id),'DELETE');if(epoch===communityEpoch){const fromProfile=!!circleReturnProfile;dismissCircle();if(!fromProfile){loadCircles();circleMsg('Пулл удалён');}}}
 catch(e){if(epoch===communityEpoch)circleMsg(e.message);}finally{circleSending=false;}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)dismissCircle();});
addEventListener('pagehide',closeCircle);
async function loadFollowedPlaces(){
 if(!myUser||myUser.guest||!socialOwn||$('socialProfile').hidden)return;
 const owner=myUser.id,list=$('socialFollowedPlaces');list.textContent='Загрузка…';
 try{
  const rows=await profileRequest('/api/communities/mine');if(!socialOwn||myUser?.id!==owner||$('socialProfile').hidden)return;
  list.replaceChildren();if(!rows.length){list.textContent='Подпишись на любимые места на карте.';return;}
  for(const p of rows){const o=serverObjects.find(x=>x.id===String(p._id));const btn=document.createElement('button');btn.className='followedPlace';const icon=document.createElement('span');icon.className='urbanProfileTilePhoto';icon.innerHTML=mapIconSvg(mapIconCategory(o||p),false);if(o&&activePlacePhoto(o)?.url){const img=document.createElement('img');img.alt='';img.loading='lazy';icon.append(img);loadActivePlacePhoto(img,o,true,()=>img.remove());}const name=document.createElement('span');name.className='urbanProfileTileLabel';name.textContent=p.title;btn.append(icon,name);btn.onclick=()=>{const place=serverObjects.find(x=>x.id===String(p._id));if(place)openCommunity(place,true);else{list.textContent='Место пока не загружено. Открой карту с интернетом.';}};list.append(btn);}
 }catch{if(socialOwn&&myUser?.id===owner)list.textContent='Не удалось загрузить места.';}
}
