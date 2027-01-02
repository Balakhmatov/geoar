/* Universal creation menu. No route changes until an action is chosen. */
(function(){
 const overlay=$('urbanCreateOverlay'),sheet=$('urbanCreateSheet'),list=$('urbanCreatePlaceList'),query=$('urbanCreateQuery'),feedback=$('urbanCreateFeedback');
 let mode='menu',owner='',epoch=0,busy=false;
 const tell=t=>{feedback.textContent=t||'';feedback.hidden=!t;};
 const registered=()=>!!myUser&&!myUser.guest;
 const current=()=>registered()?String(myUser.id):'';
 const close=()=>{epoch++;overlay.hidden=true;busy=false;tell('');$('urbanCamera').setAttribute('aria-expanded','false');};
 function screen(next){mode=next;epoch++;busy=false;tell('');$('urbanCreateMenu').hidden=next!=='menu';$('urbanCreatePlaces').hidden=!['place','checkin'].includes(next);$('urbanCreateStatuses').hidden=next!=='status';$('urbanCreateBack').hidden=next==='menu';$('urbanCreateTitle').textContent=({menu:'Создать',place:'Пулл в месте',checkin:'Отметиться',status:'На связи'})[next];}
 function open(){if(!registered()){openProfile();return;}if(!overlay.hidden){close();return;}owner=current();screen('menu');overlay.hidden=false;$('urbanCamera').setAttribute('aria-expanded','true');}
 function valid(e){return !overlay.hidden&&e===epoch&&owner===current();}
 function startPool(o){if(!registered())return;close();window.urbanCreateNavigate?.();openCommunity(o);if(communityObject?.id!==o.id){mapNotice('Не удалось открыть запись');return;}createCircleMode=true;$('circleRecord').click();}
 function placeRows(){
  const q=query.value.trim().toLocaleLowerCase('ru'),fix=mapGps.fix&&Date.now()-mapGps.fix.t<120000?mapGps.fix:null;
  return serverObjects.filter(o=>!o.freePool&&isCommunity(o)&&Array.isArray(o.coords)&&(!q||[o.title,o.venueAddress,o.tag].some(v=>String(v||'').toLocaleLowerCase('ru').includes(q)))).map(o=>({o,d:fix?mapGpsDistance(fix.q,o.coords):Infinity})).sort((a,b)=>a.d-b.d||a.o.title.localeCompare(b.o.title,'ru')).slice(0,40);
 }
 function renderPlaces(){
  if(overlay.hidden||!['place','checkin'].includes(mode))return;list.replaceChildren();const rows=placeRows();
  if(!rows.length){const p=document.createElement('p');p.textContent='Места не найдены';list.append(p);return;}
  for(const {o,d} of rows){const b=document.createElement('button');b.type='button';b.className='urbanCreatePlaceRow';const label=document.createElement('span'),name=document.createElement('b'),sub=document.createElement('small');name.textContent=o.title;sub.textContent=[o.venueAddress||o.tag,Number.isFinite(d)?(d<1000?Math.round(d)+' м':(d/1000).toFixed(1)+' км'):''].filter(Boolean).join(' · ');label.append(name,sub);const arrow=document.createElement('span');arrow.textContent='›';b.append(label,arrow);b.onclick=()=>{if(busy||owner!==current())return;if(mode==='place'){startPool(o);return;}checkIn(o);};list.append(b);}
 }
 async function showPlaces(next){screen(next);query.value='';$('urbanCreatePlaceHint').textContent=next==='checkin'?'Отметка видна участникам места в течение двух часов. Для отметки нужна GPS-позиция рядом.':'Выбери место. При публикации пулла приложение проверит GPS.';const e=epoch;renderPlaces();if(!serverObjects.length){tell('Загружаем места…');try{await loadWorld();}catch{}if(valid(e)){tell('');renderPlaces();}}}
 async function checkIn(o){
  if(!confirm('Отметиться в «'+o.title+'» на 2 часа? Участники места смогут увидеть отметку.'))return;
  const e=epoch;busy=true;tell('Проверяем GPS…');try{const fix=await freshCircleFix();if(!valid(e))return;await profileRequest('/api/communities/'+encodeURIComponent(o.id),'PATCH',{intent:'here',fix});if(!valid(e))return;geoarTrack('checkin',o.id);tell('Отметка сохранена · '+o.title);busy=false;}catch(err){if(valid(e)){busy=false;tell(err.message);}}
 }
 function showStatuses(){screen('status');const box=$('urbanCreateStatusList');box.replaceChildren();for(const value of ['На связи','Гуляю','В городе','Готов потусить','']){const b=document.createElement('button');b.type='button';b.className='urbanCreateStatusChoice';b.textContent=value||'Убрать статус';b.setAttribute('aria-pressed',String((myUser?.status||'')===value));b.onclick=async()=>{if(busy||owner!==current())return;const e=epoch;busy=true;tell('Сохраняем…');try{const user=await profileRequest('/api/me','PATCH',{status:value});if(!valid(e))return;myUser=user;updatePresence();for(const item of box.children)item.setAttribute('aria-pressed',String(item===b));tell(value?'Статус обновлён':'Статус убран');}catch(err){if(valid(e))tell(err.message);}finally{if(valid(e))busy=false;}};box.append(b);}}
 $('urbanCreateClose').onclick=close;$('urbanCreateBack').onclick=()=>screen('menu');overlay.onclick=e=>{if(e.target===overlay)close();};query.oninput=renderPlaces;
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!overlay.hidden)close();});
 $('urbanFreePoolBack').onclick=closeCommunity;
 for(const b of overlay.querySelectorAll('[data-create-action]'))b.onclick=()=>{if(owner!==current()){close();return;}const action=b.dataset.createAction;if(action==='post'){close();$('urbanCommunities').click();window.urbanFeedComposePost?.();}else if(action==='pool')startPool(freePoolContext());else if(action==='status')showStatuses();else showPlaces(action);};
 window.urbanHomeCreate=open;
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&!overlay.hidden)close();});
})();

