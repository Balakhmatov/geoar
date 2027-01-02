 function recentSocial(all){const cutoff=Date.now()-86400000;return all.filter(isSocial).flatMap(p=>p.kind==='story'?p.rows.map(r=>({...r,kind:'pool',placeId:p.placeId,placeTitle:p.title,demo:!!p.demo})): [p]).filter(p=>Date.parse(p.createdAt)>cutoff).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));}
 function catInFeed(){return !$('urbanDirectory').hidden;}
 function catAvailable(){return visible()||(!root.hidden&&!mapLeaving&&!document.hidden&&catInFeed()&&['communityPage','socialProfile','profilePanel','directPanel','friendsScreen','urbanSettings','adminPanel','authPopup','geoIntro','installCoach','routePanel','mapCard'].every(id=>!$(id)||$(id).hidden));}
 function catEntries(all){
  const who=uid(),rows=new Map();
  for(const p of recentSocial(all))rows.set(key(p),p);
  if(who&&who===String(friendsOwner)){
   for(const p of circleNotices||[]){const k='pool:'+p.id,old=rows.get(k);rows.set(k,{...old,kind:'pool',id:p.id,placeId:p.placeId,placeTitle:p.placeTitle||old?.placeTitle,createdAt:p.updatedAt,author:old?.author||{id:p.userId,name:p.name,username:p.login,avatarPhoto:p.avatarPhoto},notice:true,demo:false});}
   for(const p of friendsRows||[])if(p.state==='incoming')rows.set('request:'+p.id,{kind:'request',id:p.id,person:p,createdAt:p.updatedAt||p.createdAt,notice:true});
  }
  return [...rows.values()].sort((a,b)=>Number(b.kind==='request')-Number(a.kind==='request')||Number(!!b.notice)-Number(!!a.notice)||(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
 }
 let catSeenOwner='',catSeen=new Set();
 function seenCat(){const owner=uid()+'|'+(demoOn?'demo':'live');if(owner!==catSeenOwner){catSeenOwner=owner;catSeen=new Set();try{const arr=JSON.parse(localStorage.getItem('pullup.catSeen.'+owner)||'[]');if(Array.isArray(arr))catSeen=new Set(arr.slice(-500));}catch{}}return catSeen;}
 function catSeenKey(p){return key(p)+':'+String(p.createdAt||'');}
 function rememberCat(rows){const seen=seenCat();for(const p of rows)if(!p.notice)seen.add(catSeenKey(p));while(seen.size>500)seen.delete(seen.values().next().value);try{localStorage.setItem('pullup.catSeen.'+catSeenOwner,JSON.stringify([...seen]));}catch{}}
 function syncCat(all){const rows=catEntries(all);const seen=seenCat();if(!cat.hidden){rememberCat(rows);renderCat(rows);}const pending=rows.some(p=>p.notice||!seen.has(catSeenKey(p)));$('urbanHomeCatCount').hidden=!pending;$('urbanFeedCatDot').hidden=!pending;}
 function closeCat(){cat.hidden=true;root.classList.remove('urbanCatOpen');$('geoMascot').setAttribute('aria-expanded','false');$('urbanDirectoryAlerts').setAttribute('aria-expanded','false');$('geoMascot').classList.remove('mascotReading');}
 function positionCat(){if(cat.hidden)return;const base=root.getBoundingClientRect(),dock=$('urbanDock').getBoundingClientRect(),head=(catInFeed()?$('urbanDirectoryAlerts'):$('geoMascot')).getBoundingClientRect();const top=Math.max(0,head.bottom-base.top+9),bottom=dock.height?Math.max(0,base.bottom-dock.top):0;cat.style.top=top+'px';cat.style.bottom=bottom+'px';}
 async function openCatItem(p){const fromFeed=catInFeed(),owner=uid(),scroll=$('urbanDirectory').scrollTop;closeCat();if(p.demo){demoOpen(p);return;}if(p.kind==='request'){openProfileFrom(p.person,{source:'map'});return;}
  if(p.kind==='pool'){try{let place=circlePlaceById(p.placeId);if(!place){await loadWorld();place=circlePlaceById(p.placeId);}if(owner!==uid()||!catAvailable())return;if(!place)throw Error('Место недоступно');const clips=await profileRequest('/api/communities/'+encodeURIComponent(p.placeId)+'/circles?clipId='+encodeURIComponent(p.id));if(owner!==uid()||!catAvailable())return;const clip=clips.find(x=>x.id===p.id);if(!clip)throw Error('Пулл недоступен');openCommunity(place);playCircle(clip);if(fromFeed)circleReturnFeed={uid:owner,scroll};}catch(e){mapNotice(e.message||'Не удалось открыть пулл');}return;}
  if(fromFeed&&$('urbanDirectory').classList.contains('feedMode'))window.urbanFeedOpenItem?.(p);else{if(fromFeed)window.urbanCreateNavigate?.();open(p);}
 }
 function renderCat(rows){const sig=JSON.stringify([uid(),demoOn,rows.map(p=>[key(p),p.notice,p.createdAt,p.text,p.placeTitle,p.person?.name,p.author?.name,p.author?.avatarPhoto])]);if(catSignature===sig)return;catSignature=sig;const scroll=catList.scrollTop;catList.replaceChildren();
  if(!rows.length){catList.append(el('p','urbanCatEmpty','Новых уведомлений нет'));return;}
  for(const p of rows){const row=el('div','urbanCatItem'+(p.notice?' isNotice':'')),b=el('button','urbanCatRow');b.type='button';const art=el('span','urbanCatArt');art.innerHTML=icons[p.kind==='pool'?'pool':p.kind]||icons.post;const photo=p.demo?(p.author?.avatarPhoto||demoPhoto(p.placeId)):p.kind==='request'?p.person.avatarPhoto:p.author?.avatarPhoto;if(photo){const img=el('img');img.alt='';img.src=photo;img.onerror=()=>img.remove();art.append(img);}
   const info=el('span','urbanCatInfo'),name=p.kind==='request'?p.person.name:(p.author?.username?'@'+p.author.username:p.author?.name||'PullUp!'),desc=p.kind==='request'?'Хочет добавить тебя в друзья':p.kind==='pool'?'Новый пулл'+(p.placeTitle?' · '+p.placeTitle:''):(p.text||title(p));
   const time=Date.parse(p.createdAt),meta=[p.demo?'Демо':'',Number.isFinite(time)?elapsedLabel(time):''].filter(Boolean).join(' · ');
   info.append(el('b','',name),el('span','urbanCatDescription',desc));if(meta)info.append(el('small','',meta));b.append(art,info);if(p.notice)b.append(el('span','urbanCatUnread'));b.onclick=()=>openCatItem(p);row.append(b);
   if(p.kind==='request'){const actions=el('div','urbanCatRequestActions');for(const [label,accept] of [['Принять',true],['Отклонить',false]]){const action=el('button',accept?'accept':'decline',label);action.type='button';action.onclick=async()=>{if(friendBusy)return;action.disabled=true;try{await friendAction('/api/friends/'+encodeURIComponent(p.id)+(accept?'/accept':''),accept?'POST':'DELETE');syncCat(merged());}catch(e){mapNotice(e.message);}finally{action.disabled=false;}};actions.append(action);}row.append(actions);}
   catList.append(row);
  }
  catList.scrollTop=scroll;
 }
 function catchup(){if(!catAvailable())return false;if(!cat.hidden){closeCat();return true;}catSignature='';cat.hidden=false;root.classList.add('urbanCatOpen');$('geoMascot').setAttribute('aria-expanded','true');$('urbanDirectoryAlerts').setAttribute('aria-expanded','true');$('geoMascot').classList.add('mascotReading');catList.scrollTop=0;positionCat();syncCat(merged());if(!demoOn)refresh(true);if(myUser&&!myUser.guest)refreshFriends(true);$('friendToast').hidden=true;return true;}
 window.urbanCatOpen=catchup;window.urbanCatRefresh=()=>{if(catAvailable())syncCat(merged());};
 $('geoMascot').addEventListener('click',catchup);
 document.addEventListener('pointerdown',e=>{if(!cat.hidden&&!cat.contains(e.target)&&!$('geoMascot').contains(e.target)&&!$('urbanDirectoryAlerts').contains(e.target))closeCat();},{capture:true,passive:true});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!cat.hidden)closeCat();});
 $('urbanHomeFilterClose').onclick=()=>{root.querySelector('.urbanLayers').hidden=true;$('urbanLayersToggle').setAttribute('aria-expanded','false');};
 window.urbanCloseCatMoments=closeCat;
 window.urbanHomeRefreshContent=()=>{lastFetch=0;refresh(true);};
