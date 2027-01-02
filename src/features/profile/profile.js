let socialPerson=null,socialOwn=false,returnToOwn=false,socialImage=null,socialImageEpoch=0,socialDetached=false,socialReturn=null,socialOpenEpoch=0;
function resetSocialImage(){socialImage=null;socialImageEpoch++;}
function closeSocialProfile(){socialOpenEpoch++;resetSocialImage();socialPerson=null;socialOwn=false;socialDetached=false;socialReturn=null;returnToOwn=false;$('socialProfile').hidden=true;}
function renderSocialProfile(){
 if($('socialProfile').hidden)return;
 const p=socialOwn?myUser:socialPerson;if(!p){closeSocialProfile();return;}
 const own=socialOwn,name=own?p.name:p.title,status=p.status||'';
 const thumb=own?p.avatarPhoto:p.photoAvatar;
 const photo=socialImage?.id===p.id&&socialImage.thumb===thumb?socialImage.photo:thumb;
 const face=$('socialAvatar');if(face.dataset.photo!==photo||face.dataset.person!==p.id){putAvatar(face,photo,name);face.dataset.photo=photo||'';face.dataset.person=p.id;}
 if(thumb&&(!socialImage||socialImage.id!==p.id||socialImage.thumb!==thumb))loadSocialImage(p.id,thumb);
 $('socialName').textContent=name;const nick=$('socialNick');const handle=p.username||(!own?p.login:'');nick.textContent=handle&&!/^(?:id_|guest_|oauth_)/i.test(handle)?'@'+handle:'';nick.hidden=!nick.textContent;
 const st=own?{online:true,activity:'Сейчас в приложении'}:socialDetached?{online:!!p.online,activity:!p.showOnline?'Активность скрыта':p.online?'Сейчас в приложении':elapsedLabel(p.lastSeenAt)}:personState(p);
 $('socialActivity').textContent='';$('socialActivity').hidden=true;$('socialOnlineDot').hidden=!st.online;
 $('socialStatus').textContent=status;$('socialStatus').hidden=!status;
 $('socialEdit').hidden=!own;$('socialSpacer').hidden=own;
 const ownAccount=own&&!!myUser&&!myUser.guest;$('urbanProfilePrivileges').hidden=!ownAccount;$('socialFriends').hidden=!ownAccount;$('socialAccountActions').hidden=!ownAccount;$('socialAccountActions').style.display=ownAccount?'flex':'none';$('socialAdminOpen').hidden=!ownAccount||myUser.admin!==true;
 const state=p.friendState||'none',action=$('socialAction');
 const dm=$('socialDirect');dm.hidden=!myUser||!!myUser.guest||(!own&&state!=='accepted');dm.textContent=own?'Сообщения':'Написать';
 action.hidden=!myUser||(!own&&p.guest===true);action.disabled=!own&&(state==='accepted'||state==='outgoing');
 action.textContent=own?(myUser.guest?'Настроить профиль / регистрация':'Редактировать профиль'):myUser?.guest?'Зарегистрироваться':state==='accepted'?'В друзьях':state==='incoming'?'Принять заявку':state==='outgoing'?'Заявка отправлена':'Добавить в друзья';
 $('socialFollowedBlock').hidden=!own||!!myUser?.guest;const mapPerson=!own?(socialDetached?worldMarkers.find(m=>m.o.kind==='people'&&m.o.id===p.id)?.o:p):null,locationState=mapPerson?personState(mapPerson):null;$('socialLocationBlock').hidden=!locationState?.visible;renderTourPassport();
 window.urbanProfileSync?.();window.urbanPeopleSync?.();
 if(locationState?.visible)$('socialLocation').textContent='Последняя позиция: '+locationState.location+(mapPerson.exact?' · точная GPS'+(Number.isFinite(mapPerson.accuracy)?' (±'+Math.round(mapPerson.accuracy)+' м)':''):' · приблизительно');else $('socialLocation').textContent='';
}
async function loadSocialImage(id,thumb){
 const epoch=++socialImageEpoch;socialImage={id,thumb,photo:thumb};
 try{
  const result=await profileRequest('/api/profile-avatar/'+encodeURIComponent(id));
  if(epoch!==socialImageEpoch||$('socialProfile').hidden||!myUser)return;
  if(validAvatar(result.photo,350000)){socialImage.photo=result.photo;renderSocialProfile();}
 }catch{}
}
function bindProfileLink(el,p,context={}){if(!p?.id)return;el.classList.add('profileLink');el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label','Открыть профиль '+(p.name||p.title||''));const activate=e=>{e.stopPropagation();openProfileFrom(p,context);};el.addEventListener('click',activate);el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate(e);}});}
async function openProfileFrom(p,context={}){
 if(!myUser||!p?.id)return;const owner=myUser.id,epoch=++socialOpenEpoch,source=context.source||'map',place=context.place,communityAt=communityEpoch,dmAt=directEpoch;
 const feedback=t=>{if(source==='community')communityMsg(t);else if(source==='direct')directStatus(t);else if(source==='friends')friendMessage(t);else if(source==='recommendations')window.urbanPeopleFeedback?.(t);else if(source==='peopleSearch')$('urbanDirectoryStatus').textContent=t;else mapNotice(t);};
 let data;try{data=await profileRequest('/api/profiles/'+encodeURIComponent(p.id)+(place?'?place='+encodeURIComponent(place):context.recommendation?'?recommendation='+encodeURIComponent(context.recommendation):''));}catch(e){if(epoch===socialOpenEpoch&&myUser?.id===owner)feedback(e.message);return;}
 if(epoch!==socialOpenEpoch||myUser?.id!==owner||(source==='community'&&(communityEpoch!==communityAt||$('communityPage').hidden))||(source==='direct'&&(directEpoch!==dmAt||$('directPanel').hidden))||(source==='friends'&&$('friendsScreen').hidden)||(source==='recommendations'&&($('socialProfile').hidden||!socialOwn))||(source==='peopleSearch'&&($('urbanDirectory').hidden||!$('urbanDirectory').classList.contains('peopleMode')&&!$('urbanDirectory').classList.contains('globalMode'))))return;
 resetSocialImage();closeCityCard();
 const recommendScroll=source==='recommendations'?$('socialProfile').scrollTop:0;
 socialReturn=source==='peopleSearch'?()=>{if(myUser?.id===owner){$('urbanDirectory').hidden=false;}}:source==='recommendations'?()=>{if(myUser?.id===owner){openOwnSocial();requestAnimationFrame(()=>{$('socialProfile').scrollTop=recommendScroll;});}}:source==='community'?()=>{if(communityEpoch===communityAt&&communityObject){$('communityPage').hidden=false;if(activeCircleReaction)$('circleVideo').pause();refreshCommunity();}}:source==='direct'?()=>{if(directOwner===owner&&directEpoch===dmAt){$('directPanel').hidden=false;if(directPeer)refreshDirectHistory();else refreshDirectInbox();}}:source==='friends'?()=>{if(myUser?.id===owner)openFriendsScreen(friendsMode);}:null;
 if(source==='community')$('circleVideo').pause();if(source==='direct')$('directPanel').hidden=true;if(source==='friends')$('friendsScreen').hidden=true;
 $('profilePanel').hidden=true;socialOwn=data.id===owner;socialDetached=!socialOwn;socialPerson=socialOwn?null:{id:data.id,title:data.name,login:data.login,username:data.username,photoAvatar:data.avatarPhoto,guest:data.guest,friendState:data.friendState,friend:data.friendState==='accepted',status:data.status,bio:data.bio,showOnline:data.showActivity,online:data.online,lastSeenAt:data.lastSeenAt?Date.parse(data.lastSeenAt):NaN};
 if(data.photo&&data.avatarPhoto)socialImage={id:data.id,thumb:data.avatarPhoto,photo:data.photo};
 if(socialOwn){profileAchievementTab='';$('socialAchievementRoutes').open=false;}
 $('socialBack').setAttribute('aria-label','Назад');$('socialFeedback').textContent='';$('socialProfile').hidden=false;$('socialProfile').scrollTop=0;renderSocialProfile();if(socialOwn)loadFollowedPlaces();
}
function openSocialProfile(p){openProfileFrom({id:p.id,name:p.title},{source:'map'});}
function openOwnSocial(){
 socialReturn=null;socialDetached=false;socialOpenEpoch++;if(communityObject){communityReturnOwn=false;closeCommunity();}resetSocialImage();if(!myUser){openProfile();return;}
 closeCityCard();$('profilePanel').hidden=true;socialOwn=true;socialPerson=null;profileAchievementTab='';$('socialAchievementRoutes').open=false;$('socialFeedback').textContent='';$('socialProfile').hidden=false;$('socialProfile').scrollTop=0;renderSocialProfile();loadFollowedPlaces();
}
function editOwnSocial(){closeSocialProfile();returnToOwn=true;openProfile();if(myUser&&!myUser.guest&&!needsPublicUsername()){$('profilePanel').classList.add('urbanProfileEdit');$('profilePanel').querySelector('h2').textContent='Редактировать профиль';}}
function refreshSocialFromPeople(){
 if($('socialProfile').hidden)return;
 if(socialOwn||socialDetached){renderSocialProfile();return;}
 const p=worldMarkers.find(m=>m.o.kind==='people'&&m.o.id===socialPerson?.id)?.o;
 if(!p||!personState(p).visible){closeSocialProfile();return;}
 socialPerson=p;renderSocialProfile();
}
$('socialDirect').onclick=()=>socialOwn?openDirect():socialPerson&&openDirect({id:socialPerson.id,name:socialPerson.title,avatarPhoto:socialPerson.photoAvatar});$('socialFriends').onclick=()=>openFriendsScreen('friends');
$('socialBack').onclick=()=>{const back=socialReturn;closeSocialProfile();if(back)back();};$('socialEdit').onclick=()=>window.urbanOpenSettings?.('profile');$('socialAdminOpen').onclick=openAccountAdmin;$('profileAdminOpen').onclick=openAccountAdmin;
$('socialAction').onclick=async()=>{
 if(socialOwn){editOwnSocial();return;}
 if(myUser?.guest){closeSocialProfile();openProfile();return;}
 const p=socialPerson;if(!p||!myUser||friendBusy)return;
 try{const result=await friendAction(p.friendState==='incoming'?'/api/friends/'+encodeURIComponent(p.id)+'/accept':'/api/friends/request','POST',p.friendState==='incoming'?undefined:{id:p.id});if(result&&socialPerson?.id===p.id){socialPerson.friendState=result.state;renderSocialProfile();}}
 catch(e){$('socialFeedback').textContent=e.message;}
};
function syncProfileVisibility(){const mode=$('profileShare').value;const geo=$('profileRecommendPlaces');if(geo){geo.disabled=mode==='private'||!$('profileDiscoverable').checked||!!myUser?.guest;if(geo.disabled)geo.checked=false;}$('profileExactPublicLabel').hidden=mode!=='public';$('profileExactPublicLabel').style.display=mode==='public'?'flex':'none';$('profileExactFriendsLabel').hidden=mode==='private'||!!myUser?.guest;$('profileExactFriendsLabel').style.display=mode==='private'||!!myUser?.guest?'none':'flex';}
$('profileShare').onchange=syncProfileVisibility;$('profileDiscoverable').onchange=syncProfileVisibility;
function renderProfile(){syncDirectAccount();syncFriendsAccount();if(myUser&&!myUser.guest)closeAuthPrompt();refreshMyAvatar();const guest=myUser?.guest===true;$('profileGuest').hidden=!!myUser&&!guest;$('profileAccount').hidden=!myUser;$('guestIntro').hidden=!guest;$('registeredStatus').hidden=guest;$('profileUsernameField').hidden=!myUser||guest;$('profileExactFriendsLabel').hidden=guest;$('friendsPanel').hidden=guest;const registered=!!myUser&&!guest;$('profileAccountActions').hidden=!registered;$('profileAccountActions').style.display=registered?'flex':'none';$('profileAdminOpen').hidden=!registered||myUser.admin!==true;$('profileResetGuest').hidden=!guest;$('profileShare').querySelector('option[value="friends"]').disabled=guest;if(myUser){$('profileEditName').value=myUser.name;$('profileEditUsername').value=myUser.username||'';if(guest&&!$('profileName').value&&myUser.name!=='Гость')$('profileName').value=myUser.name;$('profileEditStatus').value=myUser.status||'';$('profileStatusCount').textContent=$('profileEditStatus').value.length+'/50';$('profileShare').value=myUser.visibility;$('profileExactPublic').checked=myUser.exactPublic===true;syncProfileVisibility();$('profileExactFriends').checked=myUser.exactFriends===true;$('myFriendLogin').textContent=myUser.username?'@'+myUser.username:'Не задан — укажи в профиле';$('profileActivity').checked=myUser.showActivity!==false;$('urbanDiscoverySettings').hidden=guest;$('profileDiscoverable').checked=myUser.discoverable!==false;$('profileRecommendPlaces').checked=myUser.recommendByPlaces===true;$('profileShareAchievements').checked=myUser.shareAchievements===true;syncProfileVisibility();publishStatus(mapGps.publishError);}}
function openProfile(){window.urbanResetProfileMode?.();closeAuthPrompt();loadOAuthChoices();$('profilePanel').hidden=false;profileMsg(restorePending||restoreBusy?'Восстанавливаем сохранённую сессию…':'');renderProfile();if(myUser)refreshFriends();if(restorePending&&!restoreBusy)restoreProfile();}
