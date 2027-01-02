/* Unified settings navigation; existing account and admin operations stay authoritative. */
(function(){
 const screen=$('urbanSettings'),profile=$('profilePanel'),home=$('urbanSettingsHome'),status=$('urbanSettingsStatus');
 let origin='map',pane='home',returnFromEdit=false,requestEpoch=0;
 const setStatus=t=>{status.textContent=t||'';};
 function render(){
  const registered=!!myUser&&!myUser.guest,admin=registered&&myUser.admin===true,access=!!adminToken||admin;
  putAvatar($('urbanSettingsAvatar'),myUser?.avatarPhoto,myUser?.name||'Гость');
  $('urbanSettingsName').textContent=myUser?.name||'Гостевой профиль';
  $('urbanSettingsHandle').textContent=registered?(myUser.username?'@'+myUser.username:''):'Войти или зарегистрироваться';
  $('urbanSettingsEdit').hidden=!myUser;$('urbanSettingsPrivacy').hidden=!myUser;
  $('urbanSettingsPrivileges').hidden=!registered;$('urbanSettingsHidden').hidden=!registered;$('urbanSettingsNotifications').hidden=!registered;
  $('urbanSettingsAdmin').hidden=!access&&!adminMode;
  for(const id of ['urbanSettingsMapGuide','urbanSettingsNew','urbanSettingsMetrics','urbanSettingsAR','urbanSettingsFx','urbanSettingsAdminExit'])$(id).hidden=!access;
  $('urbanSettingsAdminExit').hidden=!adminToken;
  $('urbanSettingsSession').hidden=!registered;
 }
 function showPane(value){
  pane=value;requestEpoch++;setStatus('');home.hidden=value!=='home';$('urbanPrivilegesPane').hidden=value!=='privileges';
  $('urbanSettingsMapGuidePane').hidden=value!=='mapGuide';$('urbanSettingsAnalyticsPane').hidden=value!=='analytics';$('urbanSettingsHiddenPane').hidden=value!=='hidden';
  $('urbanSettingsTitle').textContent=value==='mapGuide'?'Объекты карты':value==='analytics'?'Статистика использования':value==='hidden'?'Скрытые пользователи':value==='privileges'?'Привилегии':'Настройки и действия';screen.scrollTop=0;
 }
 function open(from='map'){
  if(needsPublicUsername()){syncUsernameSetup();return;}
  origin=from;returnFromEdit=false;profile.hidden=true;render();showPane('home');screen.hidden=false;
 }
 function hide(){requestEpoch++;screen.hidden=true;returnFromEdit=false;profile.classList.remove('urbanProfileEdit','urbanProfilePrivacy');}
 window.urbanOpenSettings=open;window.urbanCloseSettings=hide;
 window.urbanResetProfileMode=()=>{profile.classList.remove('urbanProfileEdit','urbanProfilePrivacy');returnFromEdit=false;$('profilePanel').querySelector('h2').textContent='Мой профиль';};
 window.urbanReturnSettings=()=>{if(!returnFromEdit||needsPublicUsername())return;returnFromEdit=false;profile.classList.remove('urbanProfileEdit','urbanProfilePrivacy');render();showPane('home');screen.hidden=false;};
 function back(){if(pane!=='home'){showPane('home');return;}hide();if(origin==='profile'&&myUser&&$('socialProfile').hidden)openOwnSocial();}
 function edit(mode){
  screen.hidden=true;openProfile();returnToOwn=false;returnFromEdit=true;
  if(myUser&&!myUser.guest&&!needsPublicUsername())profile.classList.add(mode==='privacy'?'urbanProfilePrivacy':'urbanProfileEdit');
  profile.querySelector('h2').textContent=mode==='privacy'?'Конфиденциальность':'Редактировать профиль';
  profile.scrollTop=0;
 }
 async function loadHidden(){
  showPane('hidden');const epoch=requestEpoch,owner=myUser?.id,rows=$('urbanSettingsHiddenRows');rows.replaceChildren();setStatus('Загрузка…');
  try{const users=await profileRequest('/api/me/hidden-circle-users');if(epoch!==requestEpoch||owner!==myUser?.id||screen.hidden)return;
   setStatus(users.length?'':'Нет скрытых пользователей');
   for(const u of users){const item=document.createElement('div');item.className='urbanSettingsHiddenRow';const avatar=document.createElement('span');avatar.className='urbanSettingsAvatar';putAvatar(avatar,u.avatarPhoto,u.name);const info=document.createElement('span');info.className='urbanSettingsText';const b=document.createElement('b');b.textContent=u.name;const small=document.createElement('small');small.textContent=u.username?'@'+u.username:'';info.append(b,small);const btn=document.createElement('button');btn.type='button';btn.textContent='Показать';btn.onclick=async()=>{btn.disabled=true;try{await profileRequest('/api/me/hidden-circle-users/'+encodeURIComponent(u.id),'PUT',{hidden:false});if(epoch===requestEpoch)loadHidden();}catch(e){if(epoch===requestEpoch){setStatus(e.message);btn.disabled=false;}}};item.append(avatar,info,btn);rows.append(item);}
  }catch(e){if(epoch===requestEpoch)setStatus(e.message);}
 }
 async function adminAction(action){
  if(adminBusy||(!adminToken&&myUser?.admin!==true&&!adminMode))return;
  hide();if(!$('socialProfile').hidden)closeSocialProfile();if(!$('friendsScreen').hidden)closeFriendsScreen();if(!$('directPanel').hidden)closeDirect();if(communityObject){communityReturnOwn=false;closeCommunity();}window.urbanCloseDirectory?.();
  if(action==='exit'){$('adminExit').click();return;}
  await openAccountAdmin();
  if(!adminToken||adminBusy)return;
  const target={new:'adminCreate',metrics:'adminAnalyticsOpen',ar:'adminARLab',fx:'adminFxOpen'}[action];if(target)$(target).click();
 }

 /* MAP OBJECT REGISTER — update this data whenever map markers, visibility, states or event rules change. */
 const mapGuideRows=[
 ['🧍','Люди и друзья','Динамические маркеры, не записи WorldObject.','Видимость зависит от разрешения GPS и настроек пользователя: никому, друзьям, всем. Точность определяется отдельными настройками. Онлайн-друзья за пределами экрана могут отображаться на краю; положение не подменяется.','Движение, онлайн, статус, приватность.'],
 ['☕','Заведения · business','Кафе, магазины, клубы и прочие реальные места.','Базовый zoom 12, приоритет 40; реальные бизнес-маркеры закреплены и не сдвигаются. Категория, фотография и подпись зависят от данных объекта и масштаба.','Подписчики, пуллы, отметки, друзья рядом, скидки, временный эффект события.'],
 ['🏛️','История · history','Памятники и исторические точки.','Базовый zoom 14, приоритет 55; для старых точек есть индивидуальные ранги. Могут участвовать в туристическом маршруте.','Фото, номер остановки маршрута, посещение, социальные эффекты.'],
 ['🧭','Туризм · tourism','Достопримечательности, городские места и точки маршрутов.','Базовый zoom 14, приоритет 60. Выбранные остановки маршрута имеют особый приоритет и доступны с zoom 3.','Маршрут, прогресс, фото, пуллы и присутствие.'],
 ['🎉','Мероприятия · event','Самостоятельные временные объекты: встреча пользователя, мероприятие организации или фестиваль PullUp!. Не скидка.','Базовый zoom 14, приоритет 65. Пользователи и организации отправляют на модерацию, владелец публикует напрямую. Новые мероприятия видны после одобрения до окончания; старые объекты без даты могут оставаться активными.','Название, описание, место, организатор, начало и конец, статус модерации/отмена. Могут иметь профиль места и пуллы.'],
 ['🎁','Подарки · bonus','Объект AR с наградой: баллы, купон или коллекционный предмет.','Базовый zoom 14.5, приоритет 55. В правой панели подарков только при заданной ненулевой награде; выдача зависит от правил объекта.','Награда, радиус взаимодействия, активность.'],
 ['✦','Персонажи · ai_character','Виртуальный персонаж или AR-объект.','Базовый zoom 14.5, приоритет 50; не обычное заведение.','AR-режим, модель/картинка, масштаб, высота, фотоопоры.'],
 ['◇','AR-находки · activityEnabled','Дополнительная функция существующего объекта, не новый тип.','Включена администратором; доступность и получение проверяются сервером. В правой панели отображаются доступные активности.','Выполнено, полученное достижение, добровольная публикация в ленту.'],
 ['%','Скидки и студенческие привилегии','Свойства заведения business, не мероприятия и не отдельная точка.','Обычная скидка — communityDiscountPercent, студенческая — studentDiscountPercent. Положительный процент добавляет предложение в соответствующую категорию. Для студенческой привилегии требуется подтверждённый статус.','Процент, доступность, QR-купон.'],
 ['▶','Пуллы и коллективные истории','Социальный слой поверх места, не постоянная отдельная точка.','Новые видео формируют истории места и маркеры активности; действуют сроки видео и видимость. Свежие пуллы также появляются в списке кота.','Аватар автора, число пуллов, просмотренное состояние, реакции.'],
 ['↝','Маршруты','Линии и остановки выбранного туристического маршрута.','При активном маршруте применяются особые приоритеты, номера остановок, фильтр маршрутов.','Прогресс, выбранный маршрут, режим перемещения.'],
 ['⌖','Обычные POI и картография','Фоновые места OpenStreetMap, дороги, парки и здания.','Слои POI используют пороги 14.2, 15.2, 16.3; не все фоновые POI являются заведениями PullUp!.','Плотность, подписи и иконки зависят от масштаба.']
 ];
 function guideNode(tag,t,cls){const e=document.createElement(tag);if(t!==undefined)e.textContent=t;if(cls)e.className=cls;return e;}
 function guideAdmin(){return !!adminToken||myUser?.admin===true;}
 function drawGuide(){const root=$('urbanMapGuideRows');root.replaceChildren();for(const [icon,title,what,when,change] of mapGuideRows){const box=guideNode('details',undefined,'mapGuideCard'),summary=guideNode('summary'),symbol=guideNode('span',icon,'mapGuideGlyph');summary.append(symbol,guideNode('span',title));box.append(summary,guideNode('p',what),guideNode('b','Когда виден'),guideNode('p',when),guideNode('b','Что меняется'),guideNode('p',change));root.append(box);}const counts={};for(const o of serverObjects)if(o.server&&!o.demo)counts[o.type]=(counts[o.type]||0)+1;$('urbanMapGuideCounts').textContent=serverObjects.length?'Загруженные реальные объекты: '+['business','history','tourism','event','bonus','ai_character'].map(k=>k+' '+(counts[k]||0)).join(' · '):'Каталог ещё не загружен.';}
 async function loadEventReview(){const list=$('urbanEventReviewRows');list.replaceChildren();if(!guideAdmin())return;const epoch=requestEpoch;try{const rows=await adminRequest('/api/admin/events/pending');if(epoch!==requestEpoch||pane!=='mapGuide'||screen.hidden)return;if(!rows.length)list.append(guideNode('p','Нет мероприятий на модерации'));for(const p of rows){const box=guideNode('div',undefined,'mapGuideReview');box.append(guideNode('b',p.title),guideNode('p',p.eventOrganizerName+' · '+new Date(p.eventStart).toLocaleString('ru-RU')+' — '+new Date(p.activeTo).toLocaleString('ru-RU')),guideNode('p',p.venueAddress||Number(p.lat).toFixed(5)+', '+Number(p.lon).toFixed(5)),guideNode('p',p.description));const actions=guideNode('div',undefined,'mapGuideActions');for(const [state,t] of [['approved','Опубликовать'],['rejected','Отклонить']]){const btn=guideNode('button',t);btn.type='button';btn.onclick=async()=>{if(!guideAdmin())return;btn.disabled=true;try{await adminRequest('/api/admin/events/'+encodeURIComponent(p._id)+'/review','PUT',{state});await loadWorld();await loadEventReview();}catch(e){setStatus(e.message);}finally{btn.disabled=false;}};actions.append(btn);}box.append(actions);list.append(box);}}catch(e){if(epoch===requestEpoch)setStatus(e.message);}}
 $('urbanSettingsMapGuide').onclick=()=>{if(!guideAdmin())return;showPane('mapGuide');organizerReset();drawGuide();loadEventReview();};
 $('urbanMapGuideEdit').onclick=()=>adminAction('objects');
 $('urbanMapGuideRefresh').onclick=()=>{drawGuide();loadEventReview();};
 let organizerSelected=null,organizerTimer=0,organizerEpoch=0,organizerBusy=false;
 const organizerQuery=$('urbanOrganizerQuery'),organizerResults=$('urbanOrganizerResults'),organizerChoice=$('urbanOrganizerChoice'),organizerRole=$('urbanOrganizerRole'),organizerName=$('urbanOrganizerName'),organizerSave=$('urbanOrganizerSave'),organizerStatus=$('urbanOrganizerStatus');
 function organizerSync(){const valid=!!organizerSelected&&organizerSelected.role!=='admin';organizerRole.disabled=!valid||organizerBusy;organizerName.disabled=!valid||organizerBusy||organizerRole.value!=='organization';organizerName.required=valid&&organizerRole.value==='organization';organizerSave.disabled=!valid||organizerBusy;organizerQuery.disabled=organizerBusy;}
 function organizerReset(){clearTimeout(organizerTimer);organizerEpoch++;organizerSelected=null;organizerQuery.value='';organizerResults.replaceChildren();organizerChoice.textContent='';organizerStatus.textContent='';organizerRole.value='user';organizerName.value='';organizerSync();}
 function organizerPick(u){organizerSelected=u;organizerResults.replaceChildren();organizerChoice.textContent=[u.name,u.username?'@'+u.username:'',u.id].filter(Boolean).join(' · ');organizerRole.value=u.role==='organization'?'organization':'user';organizerName.value=u.organizationName||'';organizerStatus.textContent=u.role==='admin'?'Роль администратора защищена.':'Выбран пользователь';organizerSync();}
 organizerQuery.oninput=()=>{clearTimeout(organizerTimer);const ep=++organizerEpoch,q=organizerQuery.value.trim(),view=requestEpoch;organizerSelected=null;organizerChoice.textContent='';organizerResults.replaceChildren();organizerStatus.textContent='';organizerSync();if(q.length<2)return;organizerStatus.textContent='Поиск…';organizerTimer=setTimeout(async()=>{try{const rows=await adminRequest('/api/admin/organizer-users?q='+encodeURIComponent(q));if(ep!==organizerEpoch||view!==requestEpoch||pane!=='mapGuide'||screen.hidden)return;organizerStatus.textContent=rows.length?'Выбери пользователя':'Никого не найдено';for(const u of rows){const btn=guideNode('button',undefined,'organizerResult');btn.type='button';btn.append(guideNode('b',u.name||u.username||'Пользователь'),guideNode('small',[u.username?'@'+u.username:'',u.role==='admin'?'Администратор':u.role==='organization'?'Организация':'Пользователь',u.id].filter(Boolean).join(' · ')));btn.onclick=()=>organizerPick(u);organizerResults.append(btn);}}catch(e){if(ep===organizerEpoch&&view===requestEpoch)organizerStatus.textContent=e.message;}},250);};
 organizerRole.onchange=organizerSync;
 $('urbanOrganizerRoleForm').onsubmit=async e=>{e.preventDefault();if(!guideAdmin()||!organizerSelected||organizerSelected.role==='admin'||organizerBusy)return;const id=organizerSelected.id,view=requestEpoch;organizerBusy=true;organizerSync();try{const r=await adminRequest('/api/admin/organizer-role','PUT',{userId:id,role:organizerRole.value,organizationName:organizerName.value});if(view===requestEpoch&&organizerSelected?.id===id){organizerPick(r);organizerStatus.textContent='Роль сохранена · '+(r.role==='organization'?'Организация: '+r.organizationName:'Обычный пользователь');}}catch(err){if(view===requestEpoch)organizerStatus.textContent=err.message;}finally{organizerBusy=false;organizerSync();}};
 organizerSync();

 $('urbanSettingsOpen').onclick=()=>open('map');$('urbanSettingsBack').onclick=back;
 $('urbanSettingsAccount').onclick=()=>{if(myUser&&!myUser.guest){hide();openOwnSocial();}else edit('edit');};
 $('urbanSettingsEdit').onclick=()=>edit('edit');$('urbanSettingsPrivacy').onclick=()=>edit('privacy');$('urbanSettingsHidden').onclick=loadHidden;
 $('urbanSettingsNotifications').onclick=()=>{hide();openFriendsScreen('requests');};
 $('urbanSettingsHelp').onclick=()=>$('profileIntroHelp').click();
 $('urbanSettingsInvite').onclick=()=>{hide();if(!$('socialProfile').hidden)closeSocialProfile();$('inviteFriends').click();};
 $('urbanSettingsAnalytics').onclick=()=>showPane('analytics');$('urbanSettingsPrivileges').onclick=()=>{showPane('privileges');window.urbanLoadPrivileges?.();};$('urbanProfilePrivileges').onclick=()=>{open('profile');showPane('privileges');window.urbanLoadPrivileges?.();};
 $('urbanSettingsLogout').onclick=async()=>{if(!confirm('Выйти из аккаунта?'))return;await logoutProfile();if(!myUser)hide();else setStatus('Не удалось выйти из аккаунта.');};
 for(const [id,action] of [['urbanSettingsObjects','objects'],['urbanSettingsNew','new'],['urbanSettingsMetrics','metrics'],['urbanSettingsAR','ar'],['urbanSettingsFx','fx'],['urbanSettingsAdminExit','exit']])$(id).onclick=()=>adminAction(action);
})();


