/* "Твой круг" — account-bound suggestions, not a random people directory. */
(function(){
 const section=$('urbanPeopleSuggestions'),rail=$('urbanPeopleRail'),status=$('urbanPeopleStatus'),profile=$('socialProfile');
 let owner='',rows=[],epoch=0,loading=false,loadedAt=0,closed=false,wasOwn=false;
 window.urbanPeopleFeedback=t=>{status.textContent=t||'';};
 function syncOwner(){const uid=myUser&&!myUser.guest?String(myUser.id):'';if(uid!==owner){owner=uid;epoch++;rows=[];loadedAt=0;loading=false;closed=false;wasOwn=false;try{closed=sessionStorage.getItem('pullup.suggestions.closed.'+uid)==='1';}catch{}}return uid;}
 function ownVisible(){return !profile.hidden&&socialOwn&&!!syncOwner();}
 function render(){
  const show=ownVisible()&&!closed&&rows.length>0;section.hidden=!show;if(!show){rail.replaceChildren();return;}
  const pos=rail.scrollLeft;rail.replaceChildren();
  for(const p of rows){
   const card=document.createElement('article');card.className='urbanPeopleCard';const skip=document.createElement('button');skip.className='urbanPeopleSkip';skip.type='button';skip.setAttribute('aria-label','Не предлагать '+p.name);skip.textContent='×';
   skip.onclick=async()=>{if(skip.disabled)return;skip.disabled=true;const uid=owner;try{await profileRequest('/api/me/recommendations/'+encodeURIComponent(p.id)+'/dismiss','PUT');if(owner===uid){rows=rows.filter(x=>x.id!==p.id);render();}}catch(e){if(owner===uid){status.textContent=e.message;skip.disabled=false;}}};
   const identity=document.createElement('button');identity.type='button';identity.className='urbanPeopleIdentity';const photo=document.createElement('span');photo.className='urbanPeopleAvatar';putAvatar(photo,p.avatarPhoto,p.name);const name=document.createElement('b');name.textContent=p.name;const handle=document.createElement('span');handle.className='urbanPeopleHandle';handle.textContent='@'+p.username;identity.append(photo,name,handle);identity.onclick=()=>openProfileFrom(p,{source:'recommendations',recommendation:p.ticket});
   const reason=document.createElement('span');reason.className='urbanPeopleReason';reason.textContent=p.reason;
   const add=document.createElement('button');add.type='button';add.className='urbanPeopleAdd';add.textContent=p.pending?'Заявка отправлена':'Добавить в друзья';add.disabled=!!p.pending;
   add.onclick=async()=>{if(add.disabled||friendBusy)return;const uid=owner;add.disabled=true;try{const result=await friendAction('/api/friends/request','POST',{id:p.id});if(owner!==uid)return;if(!result){add.disabled=false;return;}if(result.state==='accepted'){rows=rows.filter(x=>x.id!==p.id);render();}else if(result.state==='incoming'){rows=rows.filter(x=>x.id!==p.id);render();status.textContent='Входящая заявка — в разделе друзей';}else{p.pending=true;add.textContent='Заявка отправлена';}}catch(e){if(owner===uid){add.disabled=false;status.textContent=e.message;}}};
   card.append(skip,identity,reason,add);rail.append(card);
  }
  rail.scrollLeft=pos;
 }
 async function load(){
  const uid=syncOwner();if(!uid||closed||loading||!ownVisible())return;
  const gen=++epoch;loading=true;
  try{const data=await profileRequest('/api/me/recommendations');if(gen!==epoch||uid!==owner||uid!==myUser?.id)return;if(!Array.isArray(data))throw Error('Неверные рекомендации');rows=data;loadedAt=Date.now();status.textContent='';render();}
  catch(e){if(gen===epoch){loadedAt=Date.now();if(rows.length)status.textContent='Не удалось обновить рекомендации';}}finally{if(gen===epoch)loading=false;}
 }
 function sync(){
  syncOwner();const visible=ownVisible();
  if(!visible){section.hidden=true;wasOwn=false;return;}
  if(!wasOwn){render();if(Date.now()-loadedAt>45000)load();}else if(Date.now()-loadedAt>5*60000)load();
  wasOwn=true;
 }
 $('urbanPeopleClose').onclick=()=>{closed=true;section.hidden=true;try{sessionStorage.setItem('pullup.suggestions.closed.'+owner,'1');}catch{}};
 window.urbanPeopleSync=sync;
 if(window.MutationObserver){const obs=new MutationObserver(sync);obs.observe(profile,{attributes:true,attributeFilter:['hidden']});}
 sync();
})();


