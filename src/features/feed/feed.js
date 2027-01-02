/* Unified city content. No fabricated posts or synthetic promotions. */
(function(){
 const panel=$('urbanDirectory'),feed=$('urbanFeed'),list=$('urbanFeedList'),status=$('urbanFeedStatus'),editor=$('urbanFeedEditor');
 let owner='',mode='all',items=[],offset=0,more=false,busy=false,epoch=0,photos=[],photoEpoch=0,photoLoading=false,publishing=false;
 const visible=()=>!panel.hidden&&panel.classList.contains('feedMode');
 const account=()=>myUser?String(myUser.id):'';
 const registered=()=>!!myUser&&!myUser.guest;
 const elem=(tag,cls,t)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(t!==undefined)e.textContent=t;return e;};
 const button=(t,fn,cls)=>{const b=elem('button',cls,t);b.type='button';b.onclick=fn;return b;};
 const iconButton=(svg,t,fn,cls)=>{const b=button('',fn,cls);b.innerHTML=svg;const count=elem('span','',t);b.append(count);return b;};
 const ensure=()=>{if(registered())return true;openProfile();return false;};
 function resetEditor(){photoEpoch++;photoLoading=false;editor.hidden=true;$('urbanFeedText').value='';$('urbanFeedPhoto').value='';photos=[];renderPhotoDraft();$('urbanFeedEditStatus').textContent='';}
 function resetOwner(){const now=account();if(now!==owner){owner=now;epoch++;items=[];offset=0;more=false;busy=false;resetEditor();list.replaceChildren();}return now;}
 async function load(reset=false){
  resetOwner();if(!visible())return;if(reset){epoch++;items=[];offset=0;more=false;busy=false;list.replaceChildren();}
  if(!account()){status.textContent='Войди или продолжи как гость, чтобы открыть ленту.';return;}
  if(busy)return;busy=true;const e=epoch,uid=owner,start=offset;status.textContent='Загрузка…';
  try{const data=await profileRequest('/api/feed?mode='+mode+'&offset='+start);if(e!==epoch||uid!==account()||!visible())return;if(!Array.isArray(data.items))throw Error('Не удалось загрузить ленту');const known=new Set(items.map(x=>x.kind+':'+x.id));items.push(...data.items.filter(x=>!known.has(x.kind+':'+x.id)));offset=start+20;more=!!data.more;status.textContent='';busy=false;render();}
  catch(err){if(e===epoch&&uid===account())status.textContent=err.message;}finally{if(e===epoch)busy=false;}
 }
 async function world(id){let o=circlePlaceById(id);if(!o){await loadWorld();o=circlePlaceById(id);}if(!o)throw Error('Место недоступно');return o;}
 async function openItem(p,ar=false){
  const uid=account(),scroll=panel.scrollTop;
  try{const o=await world(p.placeId||p.activityId);if(uid!==account()||!visible())return;
   if(ar){window.urbanCloseDirectory?.();showAR(true,o);return;}
   if(p.kind==='pool'){
    const clips=await profileRequest('/api/communities/'+encodeURIComponent(o.id)+'/circles?clipId='+encodeURIComponent(p.id));if(uid!==account()||!visible())return;const clip=clips.find(x=>x.id===p.id);if(!clip)throw Error('Пулл недоступен');openCommunity(o);playCircle(clip);circleReturnFeed={uid,scroll};
   }else openCommunity(o);
  }catch(e){if(uid===account()&&visible())status.textContent=e.message;}
 }
 function authorLine(card,p){
  const h=elem('div','urbanFeedAuthor'),a=elem('span','urbanFeedAuthorAvatar');putAvatar(a,p.author?.avatarPhoto,p.author?.name||p.title||'PullUp!');
  const info=elem('div','urbanFeedAuthorInfo'),time=elem('small','',p.author?elapsedLabel(Date.parse(p.createdAt)):p.kind==='event'?'Событие':p.kind==='offer'?'Предложение партнёра':'Городская активность');if(p.author&&Number.isFinite(Date.parse(p.createdAt)))time.dataset.feedTime=String(Date.parse(p.createdAt));info.append(elem('b','',p.author?.username?'@'+p.author.username:p.author?.name||p.title||'PullUp!'),time);h.append(a,info);
  if(p.mine||myUser?.admin&&p.author&&p.kind!=='pool'){if(p.kind!=='pool')h.append(button('×',async()=>{if(!confirm('Удалить публикацию?'))return;try{await profileRequest('/api/feed/posts/'+p.id,'DELETE');items=items.filter(x=>x!==p);render();}catch(e){status.textContent=e.message;}},'urbanFeedRemove'));}
  card.append(h);
 }
 function placePhoto(card,p){const o=serverObjects.find(x=>x.id===p.placeId),pic=o?activePlacePhoto(o):null;if(o&&pic?.url){const img=elem('img','urbanFeedImage');img.alt='';img.loading='lazy';img.hidden=true;card.append(img);loadActivePlacePhoto(img,o,true,()=>img.remove(),()=>{},pic);}}
 async function showComments(p,box,metric){
  const uid=account();box.hidden=!box.hidden;if(box.hidden)return;box.replaceChildren(elem('p','urbanFeedMuted','Загрузка…'));
  async function refresh(){
   const data=await profileRequest('/api/feed/posts/'+p.id+'/comments');if(uid!==account()||!box.isConnected||box.hidden)return;
   box.replaceChildren();if(!data.length)box.append(elem('p','urbanFeedMuted','Пока нет комментариев'));
   for(const item of data){const row=elem('div','urbanFeedComment'),info=elem('div');info.append(elem('b','',item.author.username?'@'+item.author.username:item.author.name),elem('p','',item.text));row.append(info);if(item.mine||p.mine||myUser?.admin)row.append(button('×',async()=>{try{await profileRequest('/api/feed/posts/'+p.id+'/comments/'+item.id,'DELETE');p.comments=Math.max(0,p.comments-1);metric.textContent=String(p.comments);await refresh();}catch(e){status.textContent=e.message;}},'urbanFeedRemove'));box.append(row);}
   if(registered()){const form=elem('div','urbanFeedCommentForm'),input=elem('input');input.placeholder='Комментарий…';input.maxLength=1000;const send=button('Отправить',async()=>{if(!input.value.trim())return;send.disabled=true;try{const r=await profileRequest('/api/feed/posts/'+p.id+'/comments','POST',{text:input.value});if(uid!==account())return;p.comments=r.comments;metric.textContent=String(p.comments);await refresh();}catch(e){status.textContent=e.message;send.disabled=false;}},'urbanFeedPrimary');form.append(input,send);box.append(form);}
  }
  try{await refresh();}catch(e){box.replaceChildren(elem('p','urbanFeedMuted',e.message));}
 }
 function render(){
  if(!visible())return;resetOwner();list.replaceChildren();const q=$('urbanPlaceQuery').value.trim().toLowerCase();
  const shown=items.filter(p=>!q||[p.title,p.text,p.author?.name,p.author?.username,p.placeTitle].some(s=>String(s||'').toLowerCase().includes(q)));
  for(const p of shown){
   const card=elem('article','urbanFeedCard');authorLine(card,p);
   if(p.kind==='pool'){
    const row=elem('div','urbanFeedPoolRow'),b=button('',()=>openItem(p),'urbanFeedPool');b.setAttribute('aria-label','Открыть пулл');const clip={id:p.id,updatedAt:p.createdAt,viewed:p.viewed};decorateCircleViewed(b,clip);
    const fallback=elem('span','urbanFeedPoolFallback');putAvatar(fallback,p.author?.avatarPhoto,p.author?.name||'П');b.append(fallback);
    const video=elem('video');video.muted=true;video.defaultMuted=true;video.playsInline=true;video.setAttribute('playsinline','');video.preload='metadata';video.autoplay=false;video.controls=false;video.setAttribute('aria-hidden','true');video.addEventListener('loadeddata',()=>{video.dataset.ready='true';},{once:true});video.onerror=()=>video.remove();video.src='/api/communities/'+encodeURIComponent(p.placeId)+'/circles/'+encodeURIComponent(p.id)+'?t='+encodeURIComponent(p.createdAt)+'#t=0.1';b.append(video);
    const info=elem('div','urbanFeedPoolInfo');info.append(button(p.placeTitle||'Пулл',()=>openItem(p),'urbanFeedPoolPlace'));
    const metrics=elem('div','urbanFeedPoolMetrics'),heart='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 8.6c0 4.2-8.8 9.7-8.8 9.7S3.2 12.8 3.2 8.6a4.8 4.8 0 0 1 8.8-2.7 4.8 4.8 0 0 1 8.8 2.7Z"/></svg>';
    const like=iconButton(heart,String(p.likes||0),async()=>{if(!ensure()||like.disabled)return;like.disabled=true;const uid=account();try{const r=await profileRequest('/api/communities/'+encodeURIComponent(p.placeId)+'/circles/'+encodeURIComponent(p.id)+'/like','POST',{version:p.createdAt,liked:!p.liked});if(uid!==account())return;Object.assign(p,r);like.dataset.liked=String(!!p.liked);like.lastElementChild.textContent=String(p.likes||0);}catch(e){status.textContent=e.message;}finally{like.disabled=false;}},'urbanFeedPoolLike');like.dataset.liked=String(!!p.liked);like.setAttribute('aria-label','Лайк пулла');if(p.author?.id===account())like.disabled=true;
    const views=elem('span');views.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';views.append(document.createTextNode(String(p.views||0)));views.setAttribute('aria-label','Просмотры: '+(p.views||0));metrics.append(like,views);info.append(metrics);row.append(b,info);card.append(row);list.append(card);continue;
   }
   if(['event','offer','activity'].includes(p.kind)){
    const feature=elem('div','urbanFeedFeature '+p.kind);
    feature.append(elem('b','',p.kind==='offer'?(p.regular?'Скидка −'+p.regular+'%':'Студенческая скидка −'+p.student+'%'):p.kind==='activity'?'Новая AR-активность':p.title));
    if(p.kind==='offer'&&p.regular&&p.student)feature.append(elem('span','','Студентам −'+p.student+'%'));
    if(p.kind==='event'){if(p.eventOrganizerName)feature.append(elem('span','',p.eventOrganizerName));if(p.eventStart)feature.append(elem('span','','Начало: '+new Date(p.eventStart).toLocaleString('ru-RU')));if(p.until)feature.append(elem('span','','До '+new Date(p.until).toLocaleString('ru-RU')));}
    feature.append(button(p.kind==='activity'?(p.claimed?'Активность пройдена':'Участвовать'):p.kind==='offer'?'Посмотреть бонусы':'Подробнее',()=>openItem(p,p.kind==='activity'),'urbanFeedPrimary'));
    card.append(feature);if(p.kind==='event')placePhoto(card,p);list.append(card);continue;
   }
   if(p.kind==='achievement'){const box=elem('div','urbanFeedFeature achievement');const mark=elem('span');mark.innerHTML='<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3h8v8a4 4 0 0 1-8 0V3ZM8 5H3v2a5 5 0 0 0 5 5m8-7h5v2a5 5 0 0 1-5 5m-4 3v5m-5 1h10"/></svg>';box.append(mark,elem('b','','Достижение'),elem('span','',p.activityTitle||p.text));if(p.activityId)box.append(button('Участвовать',()=>openItem(p,true),'urbanFeedPrimary'));card.append(box);}
   else if(p.text)card.append(elem('p','urbanFeedBody',p.text));
   if(p.hasPhoto||p.photoCount){const count=Math.min(5,p.photoCount??1),gallery=elem('div','urbanFeedGallery');if(count>1)gallery.classList.add('multiple');for(let i=0;i<count;i++){const img=elem('img','urbanFeedImage');img.alt='Фото '+(i+1)+' из '+count;img.loading='lazy';img.src='/api/feed/posts/'+encodeURIComponent(p.id)+'/photo?index='+i;img.onerror=()=>img.remove();gallery.append(img);}card.append(gallery);}
   if(p.kind==='poll'){const total=p.votes.reduce((a,b)=>a+b,0);const poll=elem('div','urbanFeedPoll');p.options.forEach((v,i)=>{const n=total?Math.round(p.votes[i]*100/total):0;const b=button('',async()=>{if(!ensure())return;b.disabled=true;try{Object.assign(p,await profileRequest('/api/feed/posts/'+p.id+'/vote','PUT',{choice:i}));render();}catch(e){status.textContent=e.message;b.disabled=false;}},'urbanFeedVote');b.setAttribute('aria-pressed',String(p.choice===i));const fill=elem('span','urbanFeedVoteFill');fill.style.width=n+'%';b.append(fill,elem('span','',v),elem('small','',n+'%'));poll.append(b);});poll.append(elem('small','urbanFeedMuted',total+' голосов'));card.append(poll);}
   const actions=elem('div','urbanFeedActions'),comments=elem('div','urbanFeedComments');comments.hidden=true;
   const like=iconButton('<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 8.6c0 4.2-8.8 9.7-8.8 9.7S3.2 12.8 3.2 8.6a4.8 4.8 0 0 1 8.8-2.7 4.8 4.8 0 0 1 8.8 2.7Z"/></svg>',String(p.likes),async()=>{if(!ensure())return;like.disabled=true;try{Object.assign(p,await profileRequest('/api/feed/posts/'+p.id+'/like','PUT',{liked:!p.liked}));like.dataset.liked=String(p.liked);like.lastElementChild.textContent=p.likes;}catch(e){status.textContent=e.message;}finally{like.disabled=false;}},'urbanFeedReaction');like.dataset.liked=String(p.liked);like.setAttribute('aria-label','Лайк');
   const comment=iconButton('<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.5-4A8.5 8.5 0 1 1 21 11.5Z"/></svg>',String(p.comments),()=>showComments(p,comments,comment.lastElementChild),'urbanFeedReaction');comment.setAttribute('aria-label','Комментарии');
   actions.append(like,comment);card.append(actions,comments);list.append(card);
  }
  if(!shown.length&&!busy)list.append(elem('p','urbanFeedMuted',q?'Ничего не найдено среди загруженных публикаций':'Пока здесь тихо. '+(mode==='friends'?'Добавляй друзей и следи за их жизнью.':'Стань первым, кто поделится новостью.')));
  $('urbanFeedMore').hidden=!more;
 }
 window.urbanFeedComposePost=()=>{if(!ensure()||!visible())return;resetOwner();editor.hidden=false;panel.scrollTop=0;$('urbanFeedText').focus();};
 $('urbanFeedCancel').onclick=resetEditor;

 function renderPhotoDraft(){
  const strip=$('urbanFeedPreview');strip.replaceChildren();strip.hidden=!photos.length;
  photos.forEach((data,index)=>{const tile=elem('div','urbanFeedDraftPhoto'),img=elem('img');img.src=data;img.alt='Фото '+(index+1);const remove=button('×',()=>{if(photoLoading||publishing)return;photos.splice(index,1);renderPhotoDraft();},'urbanFeedDraftRemove');remove.setAttribute('aria-label','Удалить фото '+(index+1));tile.append(img,remove);strip.append(tile);});
  $('urbanFeedPhotoCount').textContent=photos.length?photos.length+'/5':'';
  $('urbanFeedPhoto').disabled=photoLoading||publishing||photos.length>=5;
 }
 async function compressFeedPhoto(file){
  const url=URL.createObjectURL(file);
  try{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('Фото недоступно');
   for(const max of [1200,1000,800,600,400]){const scale=Math.min(1,max/Math.max(img.width,img.height));canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);for(const q of [.84,.72,.60,.48,.36]){const data=canvas.toDataURL('image/jpeg',q);if(data.length<=170000)return data;}}
   throw Error('Фото слишком большое');
  }finally{URL.revokeObjectURL(url);}
 }
 $('urbanFeedPhoto').onchange=async()=>{const files=Array.from($('urbanFeedPhoto').files||[]);$('urbanFeedPhoto').value='';if(!files.length||photoLoading||publishing)return;const gen=++photoEpoch,remaining=5-photos.length;photoLoading=true;renderPhotoDraft();$('urbanFeedEditStatus').textContent='';let failed=0;
  try{for(const file of files.slice(0,remaining)){try{const data=await compressFeedPhoto(file);if(gen!==photoEpoch)return;photos.push(data);renderPhotoDraft();}catch(e){if(gen!==photoEpoch)return;failed++;}}if(gen===photoEpoch)$('urbanFeedEditStatus').textContent=failed?'Не удалось добавить фото: '+failed:files.length>remaining?'Можно добавить не более пяти фото.':'';}
  finally{if(gen===photoEpoch){photoLoading=false;renderPhotoDraft();}}
 };
 $('urbanFeedPublish').onclick=async()=>{if(!ensure()||publishing||photoLoading)return;const uid=account(),b=$('urbanFeedPublish');publishing=true;b.disabled=true;try{await profileRequest('/api/feed/posts','POST',{kind:'post',audience:'public',text:$('urbanFeedText').value,photos:photos.slice(0,5)});if(uid!==account())return;resetEditor();mode='all';for(const e of feed.querySelectorAll('[data-feed-mode]'))e.setAttribute('aria-pressed',String(e.dataset.feedMode===mode));await load(true);window.urbanHomeRefreshContent?.();}catch(e){if(uid===account())$('urbanFeedEditStatus').textContent=e.message;}finally{publishing=false;b.disabled=false;}};
 for(const b of feed.querySelectorAll('[data-feed-mode]'))b.onclick=()=>{mode=b.dataset.feedMode;for(const e of feed.querySelectorAll('[data-feed-mode]'))e.setAttribute('aria-pressed',String(e===b));load(true);};
 $('urbanFeedMore').onclick=()=>load(false);
 window.urbanFeedLoad=load;window.urbanFeedRender=render;window.urbanFeedOpenPool=p=>openItem(p);window.urbanFeedOpenItem=async p=>{if(!visible())return;const who=account();await load(true);if(!visible()||who!==account())return;const existing=items.findIndex(x=>x.kind===p.kind&&x.id===p.id);if(existing>=0)items.splice(existing,1);items.unshift(p);render();panel.scrollTop=0;};window.urbanFeedClose=()=>{epoch++;busy=false;items=[];offset=0;more=false;list.replaceChildren();resetEditor();};window.urbanFeedReturn=ret=>{if(ret.uid===account()&&visible()){render();panel.scrollTop=ret.scroll;}};
 window.urbanFeedPoolReaction=(p,result)=>{const item=items.find(x=>x.kind==='pool'&&x.id===p.id);if(item)Object.assign(item,result);};
 function refreshFeedTimes(){if(!visible()||document.hidden)return;const now=Date.now();for(const t of list.querySelectorAll('[data-feed-time]'))t.textContent=elapsedLabel(Number(t.dataset.feedTime),now);}
 setInterval(refreshFeedTimes,15000);document.addEventListener('visibilitychange',refreshFeedTimes);
 if(window.MutationObserver)new MutationObserver(()=>{if(visible()&&account()!==owner)load(true);}).observe(panel,{attributes:true,attributeFilter:['hidden']});
})();
window.urbanLoadPrivileges=async function(){
 const uid=myUser?.id,status=$('urbanPrivilegeStatus'),apply=$('urbanPrivilegeApply'),history=$('urbanActivityHistory');if(!uid||myUser.guest)return;
 status.textContent='Загрузка…';history.replaceChildren();
 try{const [data,rows]=await Promise.all([profileRequest('/api/me/privileges'),profileRequest('/api/me/activities')]);if(uid!==myUser?.id)return;const p=data.student;
 status.textContent=!p?'Привилегия не подтверждена':p.state==='approved'?'Подтверждено до '+new Date(p.validUntil).toLocaleDateString('ru-RU'):p.state==='pending'?'Заявка на проверке: '+p.institution:p.state==='expired'?'Срок подтверждения истёк':'Нужна повторная проверка';
 apply.hidden=p?.state==='approved'||p?.state==='pending';$('urbanPrivilegeInstitution').value=p?.institution||'';
 for(const item of rows){const row=document.createElement('div');row.className='urbanActivityHistoryRow';row.textContent='✓ '+item.title;history.append(row);}if(!rows.length)history.textContent='Пока нет завершённых активностей.';
 }catch(e){status.textContent=e.message;}
};
$('urbanPrivilegeSubmit').onclick=async()=>{const btn=$('urbanPrivilegeSubmit');btn.disabled=true;try{await profileRequest('/api/me/privileges/student','POST',{institution:$('urbanPrivilegeInstitution').value});await window.urbanLoadPrivileges();}catch(e){$('urbanPrivilegeStatus').textContent=e.message;}finally{btn.disabled=false;}};
$('adminStudentLoad').onclick=async()=>{if(!adminToken)return;const list=$('adminStudentRows');list.textContent='Загрузка…';try{const rows=await adminRequest('/api/admin/student-privileges');list.replaceChildren();if(!rows.length)list.textContent='Нет заявок';for(const p of rows){const row=document.createElement('div');row.className='urbanActivityHistoryRow';const label=document.createElement('p');label.textContent=p.name+' (@'+p.username+') · '+p.institution;const date=document.createElement('input');date.type='date';date.setAttribute('aria-label','Срок подтверждения');const until=new Date(Date.now()+180*86400000);date.value=until.toISOString().slice(0,10);const actions=document.createElement('div');actions.className='adminActions';for(const [state,t] of [['approved','Подтвердить'],['rejected','Отклонить']]){const btn=document.createElement('button');btn.type='button';btn.textContent=t;btn.onclick=async()=>{if(state==='approved'&&!confirm('Студенческий статус проверен?'))return;btn.disabled=true;try{await adminRequest('/api/admin/student-privileges/'+p.id,'PUT',{state,validUntil:date.value});$('adminStudentLoad').click();}catch(e){adminMsg(e.message);btn.disabled=false;}};actions.append(btn);}row.append(label,date,actions);list.append(row);}}catch(e){list.textContent=e.message;}};
$('arClaimActivity').onclick=async()=>{const o=arSelected,btn=$('arClaimActivity');if(!o?.activityEnabled||btn.disabled)return;if(!myUser||myUser.guest){$('arActivityStatus').textContent='Для участия войди в аккаунт.';return;}btn.disabled=true;try{const fix=await freshCircleFix();if(arSelected?.id!==o.id)return;const result=await profileRequest('/api/activities/'+encodeURIComponent(o.id)+'/claim','POST',{fix});if(arSelected?.id!==o.id)return;btn.textContent='✓ Активность завершена';$('arActivityStatus').textContent=result.published?'Достижение опубликовано в ленте.':'Достижение сохранено в профиле.';if(!result.published){const share=document.createElement('button');share.type='button';share.textContent='Поделиться достижением';share.onclick=async()=>{share.disabled=true;try{await profileRequest('/api/activities/'+encodeURIComponent(o.id)+'/claim','POST',{publish:true});share.remove();$('arActivityStatus').textContent='Достижение опубликовано.';}catch(e){$('arActivityStatus').textContent=e.message;}};$('arActivityStatus').append(share);}}catch(e){if(arSelected?.id===o.id){$('arActivityStatus').textContent=e.message;btn.disabled=false;}}};


