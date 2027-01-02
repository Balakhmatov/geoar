/* Urban Pop map navigation: real objects, existing community/profile/AR actions. */
(function(){
 let category='all',limit=24,renderEpoch=0;
 const panel=$('urbanDirectory'),root=$('mapHome'),query=$('urbanPlaceQuery'),list=$('urbanDirectoryList'),more=$('urbanDirectoryMore');
 function closeDirectory(){renderEpoch++;window.urbanGlobalSearchCancel?.();panel.classList.remove('globalMode');window.urbanCancelPeopleSearch?.();window.urbanFeedClose?.();panel.hidden=true;root.classList.remove('urbanDirectoryOpen');$('urbanMapTab').setAttribute('aria-current','page');$('urbanCommunities').removeAttribute('aria-current');}
 window.urbanCloseDirectory=closeDirectory;
 function renderDirectory(){
  if(panel.hidden||panel.classList.contains('feedMode'))return;if(panel.classList.contains('globalMode')){window.urbanGlobalSearch?.(query.value);return;}
  panel.classList.toggle('peopleMode',category==='people');query.placeholder=category==='people'?'Имя, @username или ID':'Найти место или человека';if(category==='people'){more.hidden=true;window.urbanSearchPeople?.(query.value);return;}window.urbanCancelPeopleSearch?.();
  const q=query.value.trim().toLocaleLowerCase('ru'),all=serverObjects.filter(isCommunity).filter(o=>category==='all'||category==='sights'&&['history','tourism'].includes(o.type)||o.type===category).filter(o=>!q||[o.title,o.tag,o.description].some(v=>String(v||'').toLocaleLowerCase('ru').includes(q)));
  list.replaceChildren();more.hidden=all.length<=limit;
  $('urbanDirectoryStatus').textContent=all.length?'':worldLoadState==='loading'?'Загружаем места…':worldLoadState==='error'?'Не удалось загрузить места. Попробуй открыть раздел снова.':'Ничего не найдено';
  for(const o of all.slice(0,limit)){
   const tile=document.createElement('button');tile.type='button';tile.className='urbanPlaceTile';tile.setAttribute('aria-label',o.title);
   const photo=document.createElement('span');photo.className='urbanPlacePhoto';photo.textContent=o.type==='business'?'☕':o.type==='event'?'✦':'⌖';
   const p=activePlacePhoto(o);if(p?.url){const img=document.createElement('img');img.alt='';img.loading='lazy';img.hidden=true;photo.append(img);loadActivePlacePhoto(img,o,true,()=>img.remove(),()=>{},p);}
   const info=document.createElement('span');info.className='urbanPlaceInfo';const title=document.createElement('b'),tag=document.createElement('small');title.textContent=o.title;tag.textContent=o.tag||'Место PullUp!';info.append(title,tag);tile.append(photo,info);
   tile.onclick=()=>{openCommunity(o);};list.append(tile);
  }
 }
 async function openDirectory(focus=false){
  closeCityCard();panel.hidden=false;root.classList.add('urbanDirectoryOpen');$('urbanCommunities').setAttribute('aria-current','page');$('urbanMapTab').removeAttribute('aria-current');
  limit=24;panel.scrollTop=0;setDirectoryMode(!focus);if(focus)query.focus();
  if(!serverObjects.length){const epoch=++renderEpoch;await loadWorld();if(epoch===renderEpoch&&!panel.hidden)renderDirectory();}
 }
 function setDirectoryMode(feed){window.urbanGlobalSearchCancel?.();panel.classList.remove('globalMode');if(!feed)window.urbanFeedClose?.();else window.urbanCancelPeopleSearch?.();panel.classList.toggle('feedMode',feed);panel.classList.remove('peopleMode');$('urbanFeed').hidden=!feed;$('urbanFeedBack').hidden=feed;query.value='';query.placeholder=feed?'Поиск в ленте':'Найти место или человека';query.setAttribute('aria-label',query.placeholder);if(feed)window.urbanFeedLoad?.(true);else renderDirectory();}
 $('urbanFeedPlaces').onclick=()=>{setDirectoryMode(false);query.focus();};$('urbanFeedBack').onclick=()=>setDirectoryMode(true);
 function primaryOpen(){return !$('urbanSettings').hidden||!panel.hidden||['socialProfile','profilePanel','communityPage','directPanel','friendsScreen'].some(id=>!$(id).hidden);}
 function closePrimaryViews(){window.urbanCloseCatMoments?.();if(needsPublicUsername()){syncUsernameSetup();return;}window.urbanCloseSettings?.();closeDirectory();communityReturnOwn=false;if(communityObject)closeCommunity();if(!$('socialProfile').hidden)closeSocialProfile();if(!$('directPanel').hidden)closeDirect();if(!$('friendsScreen').hidden)closeFriendsScreen();$('profilePanel').hidden=true;closeAuthPrompt();}
 $('urbanMapTab').onclick=()=>{if(needsPublicUsername())return;const wasOpen=primaryOpen();closePrimaryViews();if(!wasOpen)$('mapResetView').click();};
 $('urbanCommunities').onclick=()=>{if(needsPublicUsername())return;if(!panel.hidden&&panel.classList.contains('feedMode')&&$('communityPage').hidden&&$('socialProfile').hidden&&$('directPanel').hidden&&$('friendsScreen').hidden)return;closePrimaryViews();openDirectory();};
 $('urbanSearch').onclick=()=>{if(needsPublicUsername())return;closePrimaryViews();closeCityCard();panel.hidden=false;root.classList.add('urbanDirectoryOpen');panel.classList.remove('feedMode','peopleMode');panel.classList.add('globalMode');$('urbanFeed').hidden=true;$('urbanFeedBack').hidden=true;query.value='';query.placeholder='Поиск в PullUp!';query.setAttribute('aria-label','Поиск по приложению: имя, @username, ID, места и контент');panel.scrollTop=0;window.urbanGlobalSearchStart?.();query.focus();};
 window.urbanCreateNavigate=closePrimaryViews;
 $('urbanCamera').onclick=()=>{if(needsPublicUsername())return;window.urbanHomeCreate?.();};
 $('urbanGuestMessages').onclick=()=>{closePrimaryViews();openProfile();};
 $('urbanDirectoryAlerts').onclick=()=>window.urbanCatOpen?.();
 $('profileOpen').onclick=()=>{if(needsPublicUsername()){syncUsernameSetup();return;}if(!$('socialProfile').hidden&&socialOwn&&$('directPanel').hidden&&$('friendsScreen').hidden)return;closePrimaryViews();openOwnSocial();};
 $('directOpen').onclick=()=>{if(needsPublicUsername())return;if(!$('directPanel').hidden&&!directPeer)return;closePrimaryViews();openDirect();};
 function syncDock(){
  window.urbanMapSocialLayout?.();window.urbanHomeLayout?.();const dock=$('urbanDock'),active=!$('directPanel').hidden?'chat':!$('socialProfile').hidden||!$('profilePanel').hidden||(!$('friendsScreen').hidden&&friendsMode==='friends')?'profile':!$('communityPage').hidden||!panel.hidden&&!panel.classList.contains('globalMode')?'community':'map';
  const visible=id=>!!$(id)&&!$(id).hidden;
  $('socialDirect').setAttribute('aria-pressed',String(!$('socialProfile').hidden&&!$('directPanel').hidden));$('socialFriends').setAttribute('aria-pressed',String(!$('socialProfile').hidden&&!$('friendsScreen').hidden&&friendsMode==='friends'));
  dock.hidden=root.hidden||needsPublicUsername()||['geoIntro','startupRecovery','authPopup','adminPanel','installCoach'].some(visible)||document.querySelector('#circlePreview.circleFullscreen:not([hidden])')!==null||visible('urbanCouponOverlay');
  for(const [id,key] of [['urbanMapTab','map'],['urbanCommunities','community'],['directOpen','chat'],['profileOpen','profile']]){
   const b=$(id);if(active===key)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
   const slot=b.closest('.urbanDockSlot');if(slot)slot.dataset.active=String(active===key);
  }
 }
 function watchDock(){if(window.MutationObserver){const obs=new MutationObserver(syncDock);for(const id of ['mapHome','geoIntro','startupRecovery','authPopup','adminPanel','circlePreview','urbanCouponOverlay','urbanSettings','communityPage','urbanDirectory','socialProfile','profilePanel','directPanel','friendsScreen','installCoach']){const el=$(id);if(el)obs.observe(el,{attributes:true,attributeFilter:['hidden','class']});}}syncDock();}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watchDock,{once:true});else watchDock();
 syncDock();
 $('urbanLayersToggle').onclick=()=>{const filters=document.querySelector('#mapHome .urbanLayers');filters.hidden=!filters.hidden;$('urbanLayersToggle').setAttribute('aria-expanded',String(!filters.hidden));};
 for(const b of panel.querySelectorAll('[data-urban-category]'))b.onclick=()=>{category=b.dataset.urbanCategory;limit=24;for(const x of panel.querySelectorAll('[data-urban-category]'))x.setAttribute('aria-pressed',String(x===b));renderDirectory();};
 query.oninput=()=>{if(panel.classList.contains('feedMode'))window.urbanFeedRender?.();else{limit=24;renderDirectory();}};more.onclick=()=>{if(panel.classList.contains('globalMode')){window.urbanGlobalSearchMore?.();return;}limit+=24;renderDirectory();};

})();

