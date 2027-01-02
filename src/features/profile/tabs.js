/* Profile tabs and real account content. */
(function(){
 const profile=$('socialProfile'),tabs=$('urbanProfileTabs'),stats=$('urbanProfileStats'),status=$('urbanProfileContentStatus');
 const panes={circles:$('urbanProfileCircles'),events:$('urbanProfileEvents')};
 let owner='',data=null,loading=null,epoch=0,tab='circles',lastLoad=0;
 const account=()=>myUser&&!myUser.guest?String(myUser.id):'';
 function syncOwner(){const now=account();if(now!==owner){owner=now;data=null;loading=null;lastLoad=0;epoch++;}return owner;}
 function empty(pane,t){pane.replaceChildren();const e=document.createElement('p');e.style.cssText='grid-column:1/-1;color:var(--pu-muted);font-size:13px;margin:4px 0';e.textContent=t;pane.append(e);}
 function tile(title,place,clip=null,preview=false){
  const btn=document.createElement('button');btn.type='button';btn.className='urbanProfileTile'+(clip?' urbanCircleTile':'');
  const picture=document.createElement('span');picture.className='urbanProfileTilePhoto';picture.textContent=clip?'':'⌖';if(clip){picture.dataset.circleTheme=String(circleTheme(clip.id));decorateCircleViewed(picture,clip);}
  const world=serverObjects.find(o=>o.id===String(place?._id||clip?.placeId));
  if(world&&activePlacePhoto(world)?.url){const img=document.createElement('img');img.alt='';img.loading='lazy';picture.append(img);loadActivePlacePhoto(img,world,true,()=>img.remove());}
  if(clip){if(preview){const video=document.createElement('video');video.muted=true;video.playsInline=true;video.preload='metadata';video.src='/api/communities/'+encodeURIComponent(clip.placeId)+'/circles/'+encodeURIComponent(clip.id)+'?t='+encodeURIComponent(clip.updatedAt)+'#t=0.1';video.onerror=()=>video.remove();picture.append(video);}}
  const label=document.createElement('span');label.className='urbanProfileTileLabel';label.textContent=title;btn.append(picture,label);
  btn.onclick=async()=>{const uid=account(),id=String(place?._id||clip?.placeId);let o=circlePlaceById(id);if(!o){await loadWorld();o=circlePlaceById(id);}if(uid!==account()||profile.hidden)return;if(!o){status.hidden=false;status.textContent='Место недоступно';return;}const scroll=profile.scrollTop;openCommunity(o,true);if(clip&&communityObject?.id===id){playCircle(clip);circleReturnProfile={scroll};}};
  return btn;
 }
 function render(){
  const uid=syncOwner(),own=!profile.hidden&&socialOwn&&!!uid;tabs.hidden=!own;stats.hidden=!own;
  profile.dataset.profileTab=own?tab:'places';
  for(const [key,pane] of Object.entries(panes))pane.hidden=!own||tab!==key;
  status.hidden=true;
  if(!own){for(const p of Object.values(panes))p.replaceChildren();return;}
  for(const btn of tabs.querySelectorAll('[data-profile-tab]'))btn.setAttribute('aria-pressed',String(btn.dataset.profileTab===tab));
  $('urbanProfileFriends').textContent=data?.friends??'—';$('urbanProfileFollowing').textContent=data?.following??'—';$('urbanProfileVisited').textContent=data?.visited??'—';
  if(!data){if(tab!=='places')empty(panes[tab],loading?'Загрузка…':'Нет данных');return;}
  const byId=new Map((data.places||[]).map(p=>[String(p._id),p]));
  if(tab==='circles'){
   const rows=data.circles||[];if(!rows.length)empty(panes.circles,'Активных пуллов пока нет.');else{panes.circles.replaceChildren();rows.forEach((p,i)=>panes.circles.append(tile(p.placeTitle,byId.get(String(p.placeId)),p,i<9)));}
  }else if(tab==='events'){
   const rows=(data.subscriptions||[]).map(id=>byId.get(String(id))).filter(p=>p?.type==='event');if(!rows.length)empty(panes.events,'Пока нет событий в подписках.');else{panes.events.replaceChildren();for(const p of rows)panes.events.append(tile(p.title,p));}
  }
 }
 async function load(force=false){
  const uid=syncOwner();if(!uid)return;if(loading)return loading;if(!force&&data&&Date.now()-lastLoad<15000)return;
  const gen=++epoch;
  loading=(async()=>{try{const result=await profileRequest('/api/me/profile-content');if(gen!==epoch||uid!==account())return;if(!result||!Array.isArray(result.circles))throw Error('Invalid profile content');data=result;lastLoad=Date.now();}catch(e){if(gen!==epoch||uid!==account())return;}finally{if(gen===epoch){loading=null;render();if(!data&&!profile.hidden){status.hidden=false;status.textContent='Не удалось загрузить содержимое профиля';}}}})();
  render();return loading;
 }
 for(const btn of tabs.querySelectorAll('[data-profile-tab]'))btn.onclick=()=>{tab=btn.dataset.profileTab;render();load();};
 let wasOpen=false,previousOwn=false;
 function sync(){const shown=!profile.hidden,own=shown&&socialOwn&&!!account();
  syncOwner();
  if(shown&&(!wasOpen||own!==previousOwn)){tab='circles';render();if(own)load(true);}else if(!shown&&wasOpen){for(const p of Object.values(panes))p.replaceChildren();render();}
  wasOpen=shown;previousOwn=own;
 }
 if(window.MutationObserver){const obs=new MutationObserver(sync);obs.observe(profile,{attributes:true,attributeFilter:['hidden']});}
 window.urbanProfileSync=sync;
 sync();
})();


