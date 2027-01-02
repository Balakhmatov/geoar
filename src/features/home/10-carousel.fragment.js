 const kindLabel={gift:'Подарки',event:'События',offer:'Бонусы',activity:'Находки',student:'Студентам',achievement:'Достижения'};
 const isSocial=p=>['story','pool','post','poll'].includes(p.kind);
 const matchesHome=(p,k)=>k==='all'?isSocial(p):k==='student'?p.kind==='offer'&&Number(p.student)>0:k==='offer'?p.kind==='offer'&&Number(p.regular)>0:p.kind===k;
 const cat=$('urbanCatMoments'),catList=$('urbanCatList');let catSignature='';
 const key=p=>p.kind+':'+p.id;
 function distance(o){if(!o||!mapGps.fix||Date.now()-mapGps.fix.t>120000)return '';const m=mapGpsDistance(mapGps.fix.q,o.coords);return m<1000?Math.round(m/10)*10+' м от тебя':(m/1000).toFixed(1).replace('.',',')+' км от тебя';}
 function merged(){
  if(demoOn)return demoCards.slice();
  const source=feed.filter(p=>p.kind!=='pool'||Date.now()-Date.parse(p.createdAt)<7*86400000);
  const items=source.filter(p=>!['event','offer','activity'].includes(p.kind)||world(p.placeId||p.id));
  const seen=new Set(items.map(key));
  const add=p=>{if(!seen.has(key(p))){seen.add(key(p));items.push(p);}};
  for(const o of serverObjects){if(o.demo)continue;
   if(o.type==='bonus'&&o.reward?.type&&o.reward.type!=='none'&&Number(o.reward.amount)>0)add({kind:'gift',id:o.id,placeId:o.id,title:o.title});
   if(o.type==='event'&&(!o.socialEventUntil||Date.parse(o.socialEventUntil)>Date.now()))add({kind:'event',id:o.id,placeId:o.id,title:o.title,eventStart:o.eventStart,eventOrganizerName:o.eventOrganizerName,until:o.eventEnd});
   if(o.activityEnabled&&!source.some(p=>p.kind==='activity'&&p.id===o.id&&p.claimed))add({kind:'activity',id:o.id,placeId:o.id,title:o.title});
   if(o.type==='business'&&(o.communityDiscountPercent||o.studentDiscountPercent))add({kind:'offer',id:o.id,placeId:o.id,title:o.title,regular:o.communityDiscountPercent,student:o.studentDiscountPercent});
  }
  const groups=new Map(),rest=[];
  for(const p of items){if(p.kind==='pool'&&world(p.placeId)){if(!groups.has(p.placeId))groups.set(p.placeId,[]);groups.get(p.placeId).push(p);}else if(!['pool','activity'].includes(p.kind)||p.kind==='pool'||!p.claimed)rest.push(p);}
  for(const [id,rows] of groups){const sorted=rows.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));rest.push({...sorted[0],kind:'story',id,placeId:id,title:world(id)?.title||sorted[0].placeTitle,rows:sorted});}
  return rest.sort((a,b)=>{const score=p=>['story','post','poll','achievement','pool'].includes(p.kind)?100: p.kind==='event'?70:p.kind==='gift'?65:p.kind==='activity'?60:30;return score(b)-score(a)||(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0)||String(a.id).localeCompare(String(b.id));});
 }
 function title(p){if(p.kind==='story')return p.title;if(p.kind==='post'||p.kind==='poll')return p.text||'Фото публикации';if(p.kind==='achievement')return p.activityTitle||p.text||'Городское достижение';return p.title||p.placeTitle||'Пулл';}
 function type(p){return ({story:'Пуллы',pool:'Новый пулл',post:'Публикация',poll:'Голосование',achievement:'Достижение',gift:'AR-подарок',event:'Событие',offer:'Привилегия',activity:'AR-находка'})[p.kind]||'Момент';}
 function sub(p){if(p.demo&&p.kind!=='story'&&!p.author&&p.kind!=='offer')return 'Демо · '+(dplace(p.placeId)?.title||'');if(p.kind==='story')return p.rows.length+' '+(p.rows.length===1?'пулл':'пуллов')+' · '+new Set(p.rows.map(x=>x.author?.id)).size+' авторов';if(p.kind==='offer')return [p.regular?'−'+p.regular+'% подписчикам':'',p.student?'−'+p.student+'% студентам':''].filter(Boolean).join(' · ');if(p.author)return '@'+(p.author.username||p.author.name)+' · '+elapsedLabel(Date.parse(p.createdAt));return distance(world(p.placeId||p.activityId))|| (p.kind==='activity'?'Исследуй город в AR':p.kind==='gift'?'Найди в AR':'Подробнее');}
 function focus(p){const o=world(p.placeId||p.activityId);if(!o||!cityMap||!visible())return;mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');cityMap.easeTo({center:o.coords,zoom:Math.max(cityMap.getZoom(),15),duration:550});}
 function highlight(p){if(demoOn){demoRenderPins(visible());return;}const storiesByPlace=new Map(merged().filter(x=>x.kind==='story').map(x=>[x.placeId,x]));for(const m of worldMarkers){if(m.o.kind==='people')continue;const match=m.o.id===(p?.placeId||p?.activityId);m.el.classList.toggle('urbanHomeSelectedPin',!!match);const active=visible()&&storyPlaces.has(m.o.id);m.el.classList.toggle('urbanHomeStoryPin',active);let badge=m.el.querySelector('.urbanRealStoryBadge');if(active){const s=storiesByPlace.get(m.o.id);if(s){if(!badge){badge=el('span','urbanRealStoryBadge');m.el.append(badge);}const a=s.rows[0]?.author?.avatarPhoto;if(a&&badge.dataset.avatar!==a){badge.replaceChildren();const img=el('img');img.src=a;img.alt='';img.onerror=()=>img.remove();badge.append(img);badge.dataset.avatar=a;}badge.dataset.count=String(s.rows.length);}}else badge?.remove();m.el.classList.toggle('urbanHomeFilteredPin',visible()&&filter!=='all'&&filteredPlaces.has(m.o.id));m.el.classList.toggle('urbanHomeMutedPin',visible()&&filter!=='all'&&!filteredPlaces.has(m.o.id));}}
 function syncPreview(){for(const b of rail.children){const v=b.querySelector('video');if(!v)continue;const active=visible()&&b.dataset.key===selected&&!swipeActive&&!opening;if(active){if(!v.getAttribute('src')){v.src=v.dataset.src;}if(v.paused)v.play().catch(()=>{});}else if(!v.paused)v.pause();}}
 function updateSelection(p,move){if(!p)return;selected=key(p);$('urbanHomePosition').textContent=cards.length>1?(cards.indexOf(p)+1)+' / '+cards.length:'';highlight(p);syncPreview();if(move)focus(p);}
 function render(){
  const all=merged();storyPlaces=new Set(all.filter(p=>p.kind==='story').map(p=>p.placeId));if(filter!=='all'&&!all.some(p=>matchesHome(p,filter)))filter='all';for(const b of opps.querySelectorAll('[data-home-kind]')){const k=b.dataset.homeKind,n=all.filter(p=>matchesHome(p,k)).length;b.hidden=!n;b.querySelector('.urbanHomeCount').textContent=String(n);b.setAttribute('aria-pressed',String(filter===k));b.setAttribute('aria-label',kindLabel[k]+' · '+n);}
  cards=all.filter(p=>matchesHome(p,filter)).slice(0,40);filteredPlaces=new Set(cards.map(p=>p.placeId||p.activityId).filter(Boolean));
  const sig=JSON.stringify([filter,cards.map(p=>[key(p),title(p),p.createdAt,p.regular,p.student,p.rows?.map(x=>[x.id,x.createdAt])])]);
  syncCat(all);
  $('urbanHomeFilterName').textContent=filter==='all'?'':kindLabel[filter];$('urbanHomeAll').hidden=filter==='all';$('urbanHomeExpand').hidden=!cards.length;
  if(sig===renderKey){highlight(cards.find(p=>key(p)===selected));syncPreview();return;}if(swipeActive||Date.now()-swipeAt<350)return;renderKey=sig;
  for(const v of rail.querySelectorAll('video')){v.pause();v.removeAttribute('src');v.load();}rail.replaceChildren();empty.hidden=true;empty.textContent='';broadcast.hidden=!visible()||!cards.length;
  for(const p of cards){const b=el('button','urbanHomeCard '+(p.kind==='story'?'pool':p.kind));b.type='button';b.dataset.key=key(p);
   const art=el('span','urbanHomeCardArt');art.innerHTML=icons[p.kind==='story'?'pool':p.kind]||icons.post;
   if(p.demo){const img=el('img');img.alt='Демо';img.src=demoPhoto(p.placeId);img.onerror=()=>{img.onerror=null;img.src=demoScene(dplace(p.placeId)?.scene);};art.append(img);}else if(p.kind==='story'||p.kind==='pool'){const clip=p.kind==='story'?p.rows[0]:p;if(clip.author?.avatarPhoto){const img=el('img');img.alt='';img.src=clip.author.avatarPhoto;img.onerror=()=>img.remove();art.append(img);}const v=el('video','urbanHomePreviewVideo');v.muted=true;v.defaultMuted=true;v.playsInline=true;v.setAttribute('playsinline','');v.setAttribute('webkit-playsinline','');v.loop=true;v.preload='none';v.controls=false;v.setAttribute('aria-hidden','true');v.dataset.src='/api/communities/'+encodeURIComponent(clip.placeId)+'/circles/'+encodeURIComponent(clip.id)+'?t='+encodeURIComponent(clip.createdAt);v.addEventListener('loadeddata',()=>{v.dataset.ready='true';});v.onerror=()=>v.remove();art.append(v);}
   else if(p.kind==='post'&&p.hasPhoto){const img=el('img');img.alt='';img.loading='lazy';img.src='/api/feed/posts/'+encodeURIComponent(p.id)+'/photo?index=0';img.onerror=()=>img.remove();art.append(img);}
   const info=el('span','urbanHomeCardInfo');info.append(el('small','urbanHomeCardType',type(p)),el('b','urbanHomeCardTitle',title(p)),el('small','urbanHomeCardSub',sub(p)));const next=el('span','urbanHomeCardNext');next.innerHTML=icons.chevron||'<span>›</span>';b.append(art,info,next);b.onclick=()=>{if(Date.now()-swipeAt<280)return;open(p);};rail.append(b);
  }
  const idx=Math.max(0,cards.findIndex(p=>key(p)===selected));requestAnimationFrame(()=>{const b=rail.children[idx];if(b){rail.scrollLeft=b.offsetLeft-8;updateSelection(cards[idx],false);}else{$('urbanHomePosition').textContent='';highlight(null);}});
 }
 async function refresh(force=false){const who=uid();if(who!==account){account=who;epoch++;feed=[];busy=false;lastFetch=0;renderKey='';filter='all';selected='';story=null;}if(!who||busy||(!force&&Date.now()-lastFetch<60000))return;busy=true;const e=epoch;lastFetch=Date.now();try{const data=await profileRequest('/api/feed?mode=all&offset=0');if(e!==epoch||who!==uid())return;feed=Array.isArray(data.items)?data.items:[];renderKey='';}catch(err){if(e===epoch)lastFetch=Date.now()-45000;}finally{if(e===epoch){busy=false;if(visible())render();else if(catAvailable())syncCat(merged());}}}
 function choose(k){closeCat();filter=filter===k?'all':k;selected='';renderKey='';render();rail.scrollLeft=0;if(cards[0])updateSelection(cards[0],false);}
 function nextStory(){if(!story)return;const s=story;if(s.index+1>=s.rows.length){story=null;closeCommunity();return;}s.index++;playCircle(s.rows[s.index]);}
 async function open(p){
  if(opening||!visible())return;if(p.demo){demoOpen(p);return;}opening=true;syncPreview();const who=uid();
  try{
   if(p.kind==='story'||p.kind==='pool'){
    if(!myUser){openProfile();return;}const o=circlePlaceById(p.placeId);if(!o)return;
    const rows=await profileRequest('/api/communities/'+encodeURIComponent(o.id)+'/circles?'+(p.kind==='pool'?'clipId='+encodeURIComponent(p.id):'offset=0'));
    if(who!==uid()||!visible())return;const fresh=rows.filter(x=>Date.now()-Date.parse(x.updatedAt)<7*86400000);
    if(!fresh.length){mapNotice('Пуллы уже недоступны');return;}
    openCommunity(o);story={place:o.id,rows:fresh,index:0};playCircle(fresh[0]);return;
   }
   if(['gift','activity'].includes(p.kind)){const o=world(p.placeId||p.id);if(o)showAR(true,o);return;}
   if(['event','offer'].includes(p.kind)){const o=world(p.placeId||p.id);if(o)selectCityObject(o);return;}
   $('urbanCommunities').click();window.urbanFeedOpenItem?.(p);
  }catch(e){mapNotice(e.message||'Не удалось открыть момент');}finally{opening=false;syncPreview();}
 }
 window.urbanHomeStoryDismiss=()=>{if(!story)return false;if(communityObject?.id!==story.place||activeCircleReaction?.id!==story.rows[story.index]?.id){story=null;return false;}story=null;closeCommunity();return true;};
 $('circleVideo').addEventListener('ended',()=>{if(story&&communityObject?.id===story.place&&activeCircleReaction?.id===story.rows[story.index]?.id)nextStory();});
 const full=$('circlePreview');
 function poolSequence(){if(story&&story.place===communityObject?.id&&story.rows[story.index]?.id===activeCircleReaction?.id)return story;if(localPoolSequence&&localPoolSequence.place===communityObject?.id&&localPoolSequence.rows[localPoolSequence.index]?.id===activeCircleReaction?.id)return localPoolSequence;return null;}
 function navigatePool(dir){const s=poolSequence();if(!s)return false;const i=s.index+dir;if(i<0)return true;if(i>=s.rows.length){dismissCircle();return true;}s.index=i;playCircle(s.rows[i]);return true;}
 window.urbanPoolBars=()=>{const s=poolSequence();drawStoryBars($('circleStoryBars'),s?.rows.length||1,s?.index||0);};
 function drawStoryBars(box,count,index){box.hidden=count<2;box.replaceChildren();if(count<2)return;for(let i=0;i<count;i++){const bar=el('span','pullStorySegment'+(i<=index?' isSeen':'')+(i===index?' isCurrent':''));box.append(bar);}}
