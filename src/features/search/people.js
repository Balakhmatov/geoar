/* People search uses the existing profile authorization ticket; no location data in results. */
(function(){
 const panel=$('urbanDirectory'),list=$('urbanDirectoryList'),status=$('urbanDirectoryStatus');let epoch=0,timer=null,lastKey='';
 function cancel(){epoch++;clearTimeout(timer);lastKey='';}
 window.urbanCancelPeopleSearch=cancel;
 window.urbanSearchPeople=value=>{
  const q=String(value||'').trim(),uid=myUser?.id||'',key=uid+':'+q;if(key===lastKey)return;cancel();lastKey=key;list.replaceChildren();
  if(!myUser||myUser.guest){status.textContent='Войди, чтобы искать людей.';return;}
  if(q.replace(/^@/,'').length<2){status.textContent='Введи имя или username (от двух символов).';return;}
  const gen=epoch;status.textContent='Ищем людей…';
  timer=setTimeout(async()=>{try{const rows=await profileRequest('/api/people/search?q='+encodeURIComponent(q));if(gen!==epoch||uid!==myUser?.id||panel.hidden||!panel.classList.contains('peopleMode'))return;
   status.textContent=rows.length?'':'Никого не найдено';for(const p of rows){const btn=document.createElement('button');btn.type='button';btn.className='urbanPeopleSearchRow';const avatar=document.createElement('span');avatar.className='urbanMapFriendFace';putAvatar(avatar,p.avatarPhoto,p.name);if(p.online){const dot=document.createElement('i');dot.className='urbanFriendOnline';avatar.append(dot);}
    const info=document.createElement('span');info.className='urbanPeopleSearchInfo';const name=document.createElement('b'),handle=document.createElement('small');name.textContent=p.name;handle.textContent='@'+p.username;info.append(name,handle);const tag=document.createElement('span');tag.className='urbanPeopleSearchTag';tag.textContent=p.state==='accepted'?'Друг':p.state==='outgoing'?'Заявка отправлена':p.state==='incoming'?'Входящая заявка':'›';btn.append(avatar,info,tag);btn.onclick=()=>openProfileFrom(p,{source:'peopleSearch',recommendation:p.ticket});list.append(btn);}
  }catch(e){if(gen===epoch){status.textContent=e.message;lastKey='';}}},300);
 };
})();


