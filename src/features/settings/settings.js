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
  for(const id of ['urbanSettingsNew','urbanSettingsMetrics','urbanSettingsAR','urbanSettingsFx','urbanSettingsAdminExit'])$(id).hidden=!access;
  $('urbanSettingsAdminExit').hidden=!adminToken;
  $('urbanSettingsSession').hidden=!registered;
 }
 function showPane(value){
  pane=value;requestEpoch++;setStatus('');home.hidden=value!=='home';$('urbanPrivilegesPane').hidden=value!=='privileges';
  $('urbanSettingsAnalyticsPane').hidden=value!=='analytics';$('urbanSettingsHiddenPane').hidden=value!=='hidden';
  $('urbanSettingsTitle').textContent=value==='analytics'?'Статистика использования':value==='hidden'?'Скрытые пользователи':value==='privileges'?'Привилегии':'Настройки и действия';screen.scrollTop=0;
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


