let achievementPopupQueue=[],arRewardTimer=null;
function clearAchievementPopup(){
 achievementPopupQueue=[];clearTimeout(arRewardTimer);arRewardTimer=null;document.body.classList.remove('arReward');const dlg=$('achievementPopup');if(dlg.open)dlg.close();$('achievementStars').replaceChildren();
}
function showNextAchievement(){
 const dlg=$('achievementPopup');if(dlg.open||!achievementPopupQueue.length)return;
 const item=achievementPopupQueue.shift();
 if(typeof dlg.showModal!=='function'){tourToast('★ '+item.a.title+' — достижение получено');showNextAchievement();return;}
 $('achievementPopupEyebrow').textContent=item.test?'Тестовое достижение':'Новое достижение';
 $('achievementPopupTitle').textContent=item.a.title;
 $('achievementPopupImage').src=achievementStickerArt[item.a.id];
 $('achievementPopupText').textContent=item.test?'Тест: стикер открыт. Реальный прогресс не изменён.':item.extra||'Ты посетил это место! Стикер добавлен в твою коллекцию «Туризм».';
 const stars=$('achievementStars');stars.replaceChildren();
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
  for(let i=0;i<18;i++){const star=document.createElement('span'),angle=(i/18)*Math.PI*2,r=110+(i%4)*19;star.className='achievementStar';star.textContent=i%3===0?'✦':'★';star.style.setProperty('--star-x',Math.round(Math.cos(angle)*r)+'px');star.style.setProperty('--star-y',Math.round(Math.sin(angle)*r)+'px');star.style.setProperty('--star-size',(14+(i%4)*5)+'px');star.style.setProperty('--star-delay',(i%5*35)+'ms');star.style.setProperty('--star-rotate',(i%2?145:-145)+'deg');stars.append(star);}
 }
 dlg.showModal();if(publicAR){document.body.classList.add('arReward');clearTimeout(arRewardTimer);arRewardTimer=setTimeout(()=>{if(dlg.open)dlg.close();},3200);}
}
function showAchievement(id,test=false,extra=''){
 const a=achievementByPlace.get(id);if(!a)return false;
 achievementPopupQueue.push({a,test,extra});showNextAchievement();return true;
}
$('achievementPopupClose').onclick=()=>$('achievementPopup').close();
$('achievementPopup').addEventListener('close',()=>{clearTimeout(arRewardTimer);arRewardTimer=null;document.body.classList.remove('arReward');$('achievementStars').replaceChildren();showNextAchievement();});
function makeAchievementArt(earned,id){
 const art=document.createElement('span');art.className='achievementArt'+(earned?' earned':'');art.setAttribute('aria-hidden','true');
 if(achievementStickerArt[id]){
  art.classList.add('hasSticker');const img=document.createElement('img');img.alt='';img.decoding='async';img.onerror=()=>{img.remove();art.classList.remove('hasSticker');};img.src=achievementStickerArt[id];art.append(img);
  if(!earned){const lock=document.createElement('span');lock.className='achievementLock';lock.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';art.append(lock);}
  return art;
 }
 art.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9" r="6"/><path d="m8 14-2 7 6-3 6 3-2-7m-6-5 2 2 3-3"/></svg>';
 if(earned){const tick=document.createElement('span');tick.className='achievementTick';tick.textContent='✓';art.append(tick);}return art;
}
function renderObjectAchievement(o,prefix){
 const root=$(prefix+'ObjectAchievement'),heading=$(prefix+'VisitHeading'),a=o&&achievementByPlace.get(o.id);
 root.hidden=!a;heading.hidden=!!a;
 if(!a){root.replaceChildren();return;}
 const earned=tourPlaceVisited(a.id),key=a.id+':'+earned+':'+tourTestActive();
 if(root.dataset.key===key&&root.childElementCount)return;root.dataset.key=key;
 const copy=document.createElement('div');copy.className='objectAchievementCopy';const name=document.createElement('b'),caption=document.createElement('small');name.textContent=a.title;caption.textContent=earned?(tourTestActive()?'Тестовое достижение получено':'Достижение получено'):'Достижение за посещение';copy.append(name,caption);root.replaceChildren(makeAchievementArt(earned,a.id),copy);
}
let cardVisitTarget='',cardVisitMessage='';
function renderTourVisitCard(){
 for(const [o,prefix] of [[communityObject,'community'],[mapSelected,'map']]){
  const block=$(prefix+'VisitBlock'),label=$(prefix+'VisitLabel'),btn=$(prefix+'VisitAction'),status=$(prefix+'VisitStatus');
  const landmark=isTourLandmark(o),done=landmark&&tourPlaceVisited(o.id);
  renderObjectAchievement(o,prefix);
  block.hidden=!landmark;label.hidden=!done;label.textContent=done?tourVisitLabel(o.id):'';
  btn.hidden=!landmark||done;btn.disabled=!tourTestActive()&&(tourActionBusy||tourProgressLoading||!myUser&&restoreBusy);
  btn.textContent=tourTestActive()?'✓ Я здесь был · тест':tourActionBusy&&cardVisitTarget===o?.id?'Проверяем GPS…':!myUser?'Подключить профиль':!tourProgressLoaded?'Загрузить отметки':'✓ Я здесь был';
  status.textContent=!landmark?'':tourTestActive()?'Тестовый режим · без GPS, без записи в профиль.':done?'Отметка сохранена в профиле.':cardVisitTarget===o.id&&cardVisitMessage?cardVisitMessage:!myUser?'Для отметки нужен гостевой или обычный профиль.':tourProgressLoading?'Загружаем посещения…':!tourProgressLoaded?'Нажми, чтобы повторить загрузку.':tourActionBusy?'Проверяем посещение…':'Нажми на месте — подтвердим посещение по GPS. Можно также пройти точку автоматически.';
 }
}
async function cardVisitAction(o){
 if(!isTourLandmark(o)||tourPlaceVisited(o.id)||tourActionBusy)return;
 cardVisitTarget=o.id;cardVisitMessage='';
 if(tourTestActive()){await submitTourVisit(o);return;}
 if(!myUser){await restoreProfile();renderTourVisitCard();return;}
 if(!tourProgressLoaded){await loadTourProgress();if(!tourProgressLoaded){cardVisitMessage='Не удалось загрузить посещения. Попробуй ещё раз.';renderTourVisitCard();return;}}
 if(communityObject?.id!==o.id&&mapSelected?.id!==o.id)return;
 if(!tourPlaceVisited(o.id))await submitTourVisit(o);
}

function renderTourProgress(){
 if(!selectedRoute)return;
 const r=selectedRoute,state=tourState(),count=tourVisited(),done=tourIsDone(),next=routeObjects()[tourNextIndex()],start=routeItinerary(r,routeFood,true)[0];
 $('routeProgressHead').hidden=false;$('routeProgressTrack').hidden=false;
 $('routeProgressCount').textContent=count+' / '+r.ids.length+' достопримечательностей';$('routeProgressFill').style.width=(count/r.ids.length*100)+'%';
 $('routeNextTitle').hidden=done;$('routeNextTitle').textContent=start?.food&&start.o?'Старт: '+start.o.title+' (по желанию) · далее '+(next?.title||'достопримечательность'):next?'Следующая: '+next.title:'Точка недоступна';
 const btn=$('routeAction'),auto=routeStarted&&!tourTestActive()&&mapGps.enabled&&mapGps.watch!==null;
 btn.classList.toggle('done',done);btn.classList.toggle('auto',!done&&routeStarted);
 btn.textContent=done?'✓ Маршрут завершён':tourActionBusy?'Проверяем…':!routeStarted?(tourTestActive()?'Начать тест маршрута':count?'Продолжить маршрут':'Начать маршрут'):tourTestActive()?'✓ Тест маршрута начат':auto?'✓ Маршрут начат':'Включить геолокацию';
 btn.disabled=done||tourActionBusy||routeStarted&&(auto||tourTestActive())||!tourTestActive()&&(!myUser||!tourProgressLoaded);
 $('routeManualVisit').hidden=done||!routeStarted;$('routeManualVisit').disabled=tourActionBusy||!tourTestActive()&&(!myUser||!tourProgressLoaded);$('routeManualVisit').textContent=tourTestActive()?'✓ Следующая точка · тест':'Я на месте · подтвердить GPS';
 const msg=$('routeProgressMsg');msg.textContent=tourTestActive()?'Тест без GPS · прогресс не сохраняется.':tourProgressMessage||(!myUser?'Подключаем гостевой профиль…':!tourProgressLoaded?(tourProgressLoading?'Загружаем прогресс…':'Не удалось загрузить прогресс. Открой маршрут ещё раз.'):done?'Достижение сохранено в твоём профиле.':'Посещай точки в любом порядке. Общие точки засчитываются во всех маршрутах.');
 msg.hidden=!msg.textContent;
}
function renderTourPassport(){
 const block=$('socialToursBlock'),list=$('socialTourPassport'),panel=$('socialAchievementPanel'),grid=$('socialAchievementGrid'),empty=$('socialAchievementEmpty'),routeDetails=$('socialAchievementRoutes');
 block.hidden=!socialOwn||!myUser||$('socialProfile').hidden;if(block.hidden)return;
 const tourism=placeAchievements.filter(a=>a.category==='tourism'),venues=placeAchievements.filter(a=>a.category==='venues');
 $('achievementTourismCount').textContent=tourProgressLoaded?tourism.filter(a=>tourPlaceVisited(a.id)).length+'/'+tourism.length:'—';
 $('achievementVenuesCount').textContent=venues.length?String(venues.filter(a=>tourPlaceVisited(a.id)).length)+'/'+venues.length:'';
 $('achievementTourismTab').setAttribute('aria-expanded',String(profileAchievementTab==='tourism'));$('achievementVenuesTab').setAttribute('aria-expanded',String(profileAchievementTab==='venues'));
 panel.hidden=!profileAchievementTab;if(panel.hidden)return;
 const entries=profileAchievementTab==='tourism'?tourism:venues;
 grid.replaceChildren();
 for(const a of entries){
  const earned=tourPlaceVisited(a.id),btn=document.createElement('button');btn.type='button';btn.className='achievementTile';btn.setAttribute('aria-label',a.title+' · '+(earned?'получено':'не получено'));
  const name=document.createElement('span');name.className='achievementName';name.textContent=a.title;const status=document.createElement('small');status.textContent=earned?(tourTestActive()?'Тест':'Получено'):'Не получено';btn.append(makeAchievementArt(earned,a.id),name,status);
  btn.onclick=()=>{const o=serverObjects.find(p=>p.id===a.id);if(o)openCommunity(o,true);};grid.append(btn);
 }
 empty.hidden=entries.length>0;empty.textContent='Достижения заведений появятся позже.';
 routeDetails.hidden=profileAchievementTab!=='tourism';if(routeDetails.hidden)return;
 list.replaceChildren();let n=0;
 for(const r of touristRoutes){const p=tourState(r);if(!p)continue;n++;
  const done=tourIsDone(r),btn=document.createElement('button');btn.type='button';btn.className='tourPassportRow';
  const medal=document.createElement('span');medal.className='tourPassportMedal'+(done?' completed':'');medal.textContent=done?'★':String(tourVisited(r));
  const copy=document.createElement('span');copy.className='tourPassportCopy';const name=document.createElement('b');name.textContent=r.title;const detail=document.createElement('small');detail.textContent=done?'Пройден · '+new Date(p.completedAt||p.startedAt).toLocaleDateString('ru-RU'):tourVisited(r)+' из '+r.ids.length+' · продолжить';copy.append(name,detail);btn.append(medal,copy);
  btn.onclick=()=>{closeSocialProfile();selectTouristRoute(r.id,true);};list.append(btn);
 }
 if(!n){const text=document.createElement('div');text.className='tourPassportEmpty';text.textContent=tourProgressLoaded?'Пока нет начатых маршрутов.':'Загружаем маршруты…';list.append(text);}
}
for(const [id,tab] of [['achievementTourismTab','tourism'],['achievementVenuesTab','venues']])$(id).onclick=()=>{profileAchievementTab=profileAchievementTab===tab?'':tab;renderTourPassport();};

function applyTourProgress(data){
 const oldKey=routeKey();tourProgress=data||{};tourProgressLoaded=true;arRouteCacheAt=-Infinity;
 if(routeDisplayed()&&oldKey!==routeKey()){resetRouteGeometry();renderTouristLine();if(routeIsActive()){captureRouteOrigin();requestTouristGeometry();}}
 else ensureRouteDisplay();
 renderRoutePanel();renderTourPassport();renderTourVisitCard();scheduleMapLayout();
 if(communityObject)renderCommunityRoutes(communityObject);
}
async function loadTourProgress(){
 const owner=myUser?.id||'';
 if(tourTest){if(owner===tourTest.owner&&adminToken)return;toggleTourTest(false);}
 if(owner!==tourProgressOwner){const previousOwner=tourProgressOwner;clearAchievementPopup();tourProgressOwner=owner;if(previousOwner){routeShown=false;routeStarted=false;selectedRoute=null;routeFitPending=false;resetRouteGeometry();routeOriginRefreshAt=0;if(mapLayer==='routes'){routeCatalogOpen=false;mapLayer='all';}}if(owner){if(selectedRoute)saveRouteDisplay();else restoreRouteDisplay();}tourProgress={};tourProgressLoaded=false;tourProgressLoading=false;tourActionBusy=false;tourProgressMessage='';tourProgressEpoch++;clearTourCandidate();renderTourVisitCard();renderTouristLine();renderRoutePanel();scheduleMapLayout();}
 if(!owner||tourProgressLoading||tourActionBusy)return;
 tourProgressLoading=true;renderTourVisitCard();const epoch=++tourProgressEpoch;
 try{const data=await profileRequest('/api/tour-progress');if(epoch!==tourProgressEpoch||myUser?.id!==owner)return;tourProgressMessage='';applyTourProgress(data);}
 catch{if(epoch===tourProgressEpoch)tourProgressLoaded=false;}
 finally{if(epoch===tourProgressEpoch){tourProgressLoading=false;renderRoutePanel();renderTourPassport();renderTourVisitCard();scheduleMapLayout();}}
}
function tourToast(text){const el=$('tourVisitToast');el.textContent=text;el.hidden=false;clearTimeout(tourToastTimer);tourToastTimer=setTimeout(()=>{el.hidden=true;},3800);}
function enableTourGps(){if(!mapGps.enabled||mapGps.watch===null){startMapTracking(true);mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');}renderRoutePanel();}
async function routeProgressAction(){
 if(tourTestActive()){if(selectedRoute&&!tourIsDone()){routeStarted=true;applyTourProgress(makeTestProgress(null,selectedRoute.id));captureRouteOrigin();requestTouristGeometry();}return;}
 if(!myUser||!selectedRoute||tourActionBusy||!tourProgressLoaded||tourIsDone())return;
 const r=selectedRoute,owner=myUser.id,epoch=++tourProgressEpoch,mode=routeMode;
 if(routeStarted){enableTourGps();captureRouteOrigin();return;}
 tourActionBusy=true;tourProgressMessage='';renderTourProgress();
 try{
  const data=await profileRequest('/api/tour-progress/'+encodeURIComponent(r.id)+'/start','POST',{mode});
  if(epoch!==tourProgressEpoch||myUser?.id!==owner||selectedRoute?.id!==r.id)return;routeStarted=true;saveRouteDisplay();geoarTrack('route_start',r.id,mode);applyTourProgress(data);enableTourGps();captureRouteOrigin();requestTouristGeometry();
 }catch(e){if(epoch===tourProgressEpoch)tourProgressMessage=e.message||'Не удалось начать маршрут';}
 finally{if(epoch===tourProgressEpoch){tourActionBusy=false;renderRoutePanel();renderTourVisitCard();}}
}
function nearestTourLandmark(fix,onlyRoute=null,includeVisited=false){
 if(!fix||!Number.isFinite(fix.lat)||!Number.isFinite(fix.lon)||!Number.isFinite(fix.accuracy)||fix.accuracy<0||fix.accuracy>50||!Number.isFinite(fix.t)||Date.now()-fix.t>30000||fix.t>Date.now()+5000)return null;
 let best=null,dist=50+Math.min(10,fix.accuracy*.25);
 for(const o of serverObjects){if(!isTourLandmark(o)||onlyRoute&&!onlyRoute.ids.includes(o.id)||!includeVisited&&tourPlaceVisited(o.id))continue;
  const d=mapGpsDistance([fix.lon,fix.lat],o.coords);if(d<=dist){dist=d;best=o;}
 }
 return best;
}
function clearTourCandidate(){clearTimeout(tourCandidateTimer);tourCandidateTimer=null;tourCandidate=null;}
function processAutoTourFix(fix){
 if(tourTestActive()||routeDisplayed()&&!routeStarted){clearTourCandidate();return;}
 if(!myUser||!tourProgressLoaded||tourActionBusy||!mapGps.enabled||document.hidden||mapLeaving||Date.now()<tourCandidateBackoff){clearTourCandidate();return;}
 if(!fix||fix.accuracy>35){clearTourCandidate();return;}
 const o=nearestTourLandmark(fix,null,true);
 if(!o||tourPlaceVisited(o.id)){clearTourCandidate();return;}
 if(!tourCandidate||tourCandidate.id!==o.id||fix.t<tourCandidate.first||fix.t-tourCandidate.first>45000){
  clearTourCandidate();tourCandidate={id:o.id,first:fix.t};
  tourCandidateTimer=setTimeout(async()=>{tourCandidateTimer=null;if(!tourCandidate||!mapGps.enabled||document.hidden||mapLeaving)return;try{const next=await freshCircleFix();processAutoTourFix(next);}catch{clearTourCandidate();}},13500);
  return;
 }
 if(fix.t-tourCandidate.first>=12000){clearTourCandidate();submitTourVisit(o,fix,true);}
}
async function submitTourVisit(o,fix=null,automatic=false,onlyRoute=null){
 if(tourTestActive()){if(automatic)return;const target=o||routeObjects(onlyRoute||selectedRoute).find(p=>p&&isTourLandmark(p)&&!tourPlaceVisited(p.id));if(!isTourLandmark(target)||tourPlaceVisited(target.id))return;applyTourProgress(makeTestProgress(target.id));if(!showAchievement(target.id,true))tourToast('✓ Тест: '+target.title);return;}
 if(!myUser||!tourProgressLoaded||tourActionBusy||o&&tourPlaceVisited(o.id))return;
 const owner=myUser.id,epoch=++tourProgressEpoch;
 tourActionBusy=true;tourProgressMessage='';if(!automatic&&o){cardVisitTarget=o.id;cardVisitMessage='';}clearTourCandidate();renderRoutePanel();renderTourVisitCard();
 try{
  const position=fix||await freshCircleFix();
  if(epoch!==tourProgressEpoch||myUser?.id!==owner||automatic&&(document.hidden||(publicAR?!active:(!mapGps.enabled||mapLeaving))))return;
  const target=o||nearestTourLandmark(position,onlyRoute);
  if(!target)throw Error('Подойди ближе к ещё не посещённой достопримечательности.');
  const data=await profileRequest('/api/tour-progress/visit','POST',{pointId:target.id,fix:position});
  if(epoch!==tourProgressEpoch||myUser?.id!==owner)return;
  const newVisit=data?._newVisit!==false&&!tourPlaceVisited(target.id)&&!!data?._visits?.[target.id];
  const newlyCompleted=touristRoutes.filter(r=>!tourIsDone(r)&&data?.[r.id]?.visited?.length===r.ids.length);
  if(newVisit)geoarTrack('tour_visit',target.id);for(const r of newlyCompleted)geoarTrack('route_complete',r.id);applyTourProgress(data);tourProgressMessage=newlyCompleted.length?'★ '+newlyCompleted.map(r=>r.title).join(', ')+' — пройдено!':'✓ '+target.title+' — посещено';
  if(!newVisit||!showAchievement(target.id,false,newlyCompleted.length?'Стикер добавлен в «Туризм». Маршрут завершён: '+newlyCompleted.map(r=>r.title).join(', ')+'!':''))tourToast(tourProgressMessage);
 }catch(e){if(epoch===tourProgressEpoch){tourCandidateBackoff=Date.now()+15000;if(!automatic){tourProgressMessage=e.message||'Не удалось подтвердить посещение';if(o){cardVisitTarget=o.id;cardVisitMessage=tourProgressMessage;}}}}
 finally{if(epoch===tourProgressEpoch){tourActionBusy=false;renderRoutePanel();renderTourPassport();renderTourVisitCard();scheduleMapLayout();}}
}
function updateTourVisitMarker(m){
 const old=m.el.querySelector('.tourVisitedMark'),show=isTourLandmark(m.o)&&tourPlaceVisited(m.o.id)&&!(routeDisplayed()&&routeIndex(m.o)>=0);
 if(!show){old?.remove();return;}if(old)return;
 const badge=document.createElement('span');badge.className='tourVisitedMark';badge.textContent='✓';badge.setAttribute('aria-hidden','true');m.el.append(badge);
}
