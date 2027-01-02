/* People search uses the existing profile authorization ticket; no location data in results. */
(function(){
 const panel=$('urbanDirectory'),list=$('urbanDirectoryList'),status=$('urbanDirectoryStatus');let epoch=0,timer=null,lastKey='';
 function cancel(){epoch++;clearTimeout(timer);lastKey='';}
 window.urbanCancelPeopleSearch=cancel;
 window.urbanSearchPeople=value=>{
  const q=String(value||'').trim(),uid=myUser?.id||'',key=uid+':'+q;if(key===lastKey)return;cancel();lastKey=key;list.replaceChildren();
  if(!myUser||myUser.guest){status.textContent='Войди, чтобы искать людей.';return;}
  if(q.replace(/^@/,'').length<2){status.textContent='Введи имя, @username или ID (от двух символов).';return;}
  const gen=epoch;status.textContent='Ищем людей…';
  timer=setTimeout(async()=>{try{const rows=await profileRequest('/api/people/search?q='+encodeURIComponent(q));if(gen!==epoch||uid!==myUser?.id||panel.hidden||!panel.classList.contains('peopleMode'))return;
   status.textContent=rows.length?'':'Никого не найдено';for(const p of rows){const btn=document.createElement('button');btn.type='button';btn.className='urbanPeopleSearchRow';const avatar=document.createElement('span');avatar.className='urbanMapFriendFace';putAvatar(avatar,p.avatarPhoto,p.name);if(p.online){const dot=document.createElement('i');dot.className='urbanFriendOnline';avatar.append(dot);}
    const info=document.createElement('span');info.className='urbanPeopleSearchInfo';const name=document.createElement('b'),handle=document.createElement('small');name.textContent=p.name;handle.textContent='@'+p.username;info.append(name,handle);const tag=document.createElement('span');tag.className='urbanPeopleSearchTag';tag.textContent=p.state==='accepted'?'Друг':p.state==='outgoing'?'Заявка отправлена':p.state==='incoming'?'Входящая заявка':'›';btn.append(avatar,info,tag);btn.onclick=()=>openProfileFrom(p,{source:'peopleSearch',recommendation:p.ticket});list.append(btn);}
  }catch(e){if(gen===epoch){status.textContent=e.message;lastKey='';}}},300);
 };
})();



/* App-wide search. Public catalog + authorized social search; private message text is never indexed. */
(function(){
 const panel=$('urbanDirectory'),list=$('urbanDirectoryList'),status=$('urbanDirectoryStatus'),more=$('urbanDirectoryMore'),query=$('urbanPlaceQuery'),filters=$('urbanGlobalFilters');
 const labels={people:'Люди',place:'Места',post:'Публикации',pool:'Пуллы',route:'Маршруты',event:'События',activity:'AR и бонусы',section:'Разделы'};
 let epoch=0,timer=0,current='',category='all',remote=[],pending=false,errors=[],limit=24,worldPending=false;
 const visible=()=>!panel.hidden&&panel.classList.contains('globalMode');
 const owner=()=>String(myUser?.id||'');
 const normalize=v=>String(v||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/^@/,'');
 const matches=(q,...values)=>!q||q.split(/\s+/).every(word=>values.some(v=>normalize(v).includes(word)));
 const elem=(tag,cls,t)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(t!==undefined)e.textContent=t;return e;};
 const glyph={people:'◎',place:'⌖',post:'▤',pool:'▷',route:'↝',event:'✦',activity:'◇',section:'↗'};
 const sections=[
 ['map','Карта','город, геолокация, карта',()=> $('urbanMapTab').click()],
 ['feed','Лента','социальная лента, посты, публикации',()=> $('urbanCommunities').click()],
 ['messages','Чаты','сообщения, переписки, мессенджер',()=>{window.urbanCreateNavigate?.();if(myUser&&!myUser.guest)openDirect();else openProfile();}],
 ['friends','Друзья','заявки, друзья, список друзей',()=>{window.urbanCreateNavigate?.();if(myUser&&!myUser.guest)openFriendsScreen('friends');else openProfile();}],
 ['profile','Профиль','аккаунт, мой профиль',()=> $('profileOpen').click()],
 ['settings','Настройки','приватность, параметры, настройки',()=> $('urbanSettingsOpen').click()],
 ['ar','Дополненная реальность','ar, камера, дополненная реальность',()=>{window.urbanCreateNavigate?.();showAR(true);}],
 ['create','Создать','создать, записать пулл, публикация',()=>{window.urbanCreateNavigate?.();$('urbanCamera').click();}]
 ];
 function close(){window.urbanCancelPeopleSearch?.();window.urbanCloseDirectory?.();}
 function openWorld(o,k){close();if(k==='activity'&&(o.activityEnabled||o.type==='bonus'||o.type==='ai_character'))showAR(true,o);else if(isCommunity(o))openCommunity(o);else selectCityObject(o);}
 function local(q){
  const out=[];
  for(const o of serverObjects){if(!o||o.demo||!o.server)continue;const event=o.type==='event',activeEvent=event&&(!o.socialEventUntil||Date.parse(o.socialEventUntil)>Date.now());
   if(event&&!activeEvent)continue;
   if(isCommunity(o)&&matches(q,o.title,o.tag,o.description,o.venueAddress,o.mapCategory,event?'событие мероприятие': 'место заведение'))out.push({kind:event?'event':'place',id:o.id,title:o.title,sub:o.venueAddress||o.tag,open:()=>openWorld(o,event?'event':'place')});
   const bonus=o.type==='bonus'&&o.reward?.type&&o.reward.type!=='none'&&Number(o.reward.amount)>0,offer=o.type==='business'&&(o.communityDiscountPercent>0||o.studentDiscountPercent>0);
   if((bonus||offer||o.activityEnabled||o.type==='ai_character')&&matches(q,o.title,o.tag,o.description,o.venueAddress,bonus?'подарок бонус ar':offer?'скидка бонус студентам купон':'ar находка активность персонаж'))out.push({kind:'activity',id:o.id,title:o.title,sub:bonus?'AR-подарок':offer?[o.communityDiscountPercent?'−'+o.communityDiscountPercent+'% подписчикам':'',o.studentDiscountPercent?'−'+o.studentDiscountPercent+'% студентам':''].filter(Boolean).join(' · '):'AR-активность',open:()=>openWorld(o,offer?'place':'activity')});
  }
  for(const r of touristRoutes){if(matches(q,r.title,r.name,r.description,r.subtitle,'туристический маршрут туризм'))out.push({kind:'route',id:r.id,title:r.title||r.name||'Маршрут',sub:(r.ids?.length||0)+' точек',open:()=>{close();selectTouristRoute(r.id,true);}});}
  for(const [id,title,keywords,action] of sections){if(matches(q,title,keywords))out.push({kind:'section',id,title,sub:'Перейти в раздел',open:()=>{close();action();}});}
  return out;
 }
 function fromPerson(p){return {kind:'people',id:p.id,title:p.name||p.username,sub:'@'+p.username+(p.state==='accepted'?' · Друг':''),avatar:p.avatarPhoto,open:()=>{query.blur();openProfileFrom(p,{source:'peopleSearch',recommendation:p.ticket});}};}
 function fromSocial(p){const pool=p.kind==='pool';return {kind:pool?'pool':'post',id:p.id,title:pool?(p.placeTitle&&p.placeTitle!=='Пулл'?p.placeTitle:'Пулл'):(p.text||p.activityTitle||'Публикация с фото'),sub:[p.author?.username?'@'+p.author.username:p.author?.name,p.createdAt?elapsedLabel(Date.parse(p.createdAt)):''].filter(Boolean).join(' · '),avatar:p.author?.avatarPhoto,open:()=>{close();$('urbanCommunities').click();if(pool)window.urbanFeedOpenPool?.(p);else window.urbanFeedOpenItem?.(p);}};}
 function render(){
  if(!visible())return;const q=normalize(query.value),all=[...local(q),...remote],rows=all.filter(p=>category==='all'||p.kind===category);list.replaceChildren();more.hidden=rows.length<=limit;status.textContent=pending||worldPending?'Поиск…':errors.length?'Часть результатов недоступна: '+errors.join(', '):rows.length?'':q?'Ничего не найдено':'';
  const order=category==='all'?(q?['people','place','post','pool','event','route','activity','section']:['section','event','route','place','activity','people','post','pool']):[category];
  for(const k of order){const group=rows.filter(p=>p.kind===k).slice(0,category==='all'?Math.max(4,Math.floor(limit/4)):limit);if(!group.length)continue;const box=elem('div','urbanGlobalGroup'),heading=elem('div','urbanGlobalGroupHead');heading.append(elem('span','',labels[k]));if(category==='all'&&rows.filter(p=>p.kind===k).length>group.length){const allBtn=elem('button','','Все');allBtn.type='button';allBtn.onclick=()=>select(k);heading.append(allBtn);}box.append(heading);for(const p of group){const b=elem('button','urbanGlobalRow');b.type='button';const art=elem('span','urbanGlobalArt');if(p.avatar)putAvatar(art,p.avatar,p.title);else art.textContent=glyph[k];const info=elem('span','urbanGlobalInfo');info.append(elem('b','',p.title),elem('small','',p.sub||labels[k]));b.append(art,info,elem('span','urbanGlobalArrow','›'));b.onclick=p.open;box.append(b);}list.append(box);}
  if(category==='all')more.hidden=true;if(category==='people'&&q&&(!myUser||myUser.guest))status.textContent='Войди, чтобы искать людей.';
 }
 function select(k){category=k;limit=24;for(const b of filters.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.globalCategory===k));render();}
 function cancel(){epoch++;clearTimeout(timer);pending=false;worldPending=false;remote=[];errors=[];current='';}
 function search(value,force=false){if(!visible())return;const q=String(value||'').trim().slice(0,80),who=owner(),key=who+'|'+q;if(!force&&key===current){render();return;}cancel();current=key;limit=24;const id=epoch;const valid=()=>id===epoch&&visible()&&who===owner();const localWait=!serverObjects.length;if(localWait){worldPending=true;Promise.resolve(loadWorld()).catch(()=>{if(valid())errors.push('места');}).finally(()=>{if(valid()){worldPending=false;render();}});}
  if(q.replace(/^@/,'').length>=2&&who){pending=true;timer=setTimeout(async()=>{const jobs=[myUser&&!myUser.guest?profileRequest('/api/people/search?q='+encodeURIComponent(q)):Promise.resolve([]),profileRequest('/api/feed/search?q='+encodeURIComponent(q))];const result=await Promise.allSettled(jobs);if(!valid())return;pending=false;if(result[0].status==='fulfilled')remote.push(...(Array.isArray(result[0].value)?result[0].value:[]).map(fromPerson));else errors.push('люди');if(result[1].status==='fulfilled')remote.push(...(result[1].value?.items||[]).map(fromSocial));else errors.push('публикации и пуллы');render();},280);}
  render();
 }
 for(const b of filters.querySelectorAll('button'))b.onclick=()=>select(b.dataset.globalCategory);
 window.urbanGlobalSearchCancel=cancel;window.urbanGlobalSearch=search;window.urbanGlobalSearchStart=()=>{select('all');search(query.value,true);};window.urbanGlobalSearchMore=()=>{limit+=24;render();};
 new MutationObserver(()=>{if(!visible())cancel();}).observe(panel,{attributes:true,attributeFilter:['hidden','class']});
})();
