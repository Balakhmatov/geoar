let directOwner='',directPeer=null,directEpoch=0,directBusy=false,directSending=false,directInboxBusy=false,directHistory=[],directMore=false,directInboxRows=[],directInboxSignature='',directNewMode=false,directCircleBusy=false;
function directStatus(t){$('directStatus').textContent=t;}
function closeDirect(){directEpoch++;directPeer=null;directHistory=[];directMore=false;directBusy=false;directSending=false;$('directPanel').hidden=true;$('directList').replaceChildren();$('directText').value='';$('directSend').disabled=false;directStatus('');}
function syncDirectAccount(){const owner=myUser&&!myUser.guest?myUser.id:'';if(owner!==directOwner){closeDirect();directInboxRows=[];directInboxSignature='';directOwner=owner;$('directBadge').hidden=true;if(owner)refreshDirectInbox();}$('directOpen').hidden=!owner;}
function openDirect(peer=null){if(!myUser||myUser.guest)return;directNewMode=false;directInboxSignature='';$('directNew').setAttribute('aria-pressed','false');$('directSearch').value='';$('directPanel').classList.toggle('urbanInbox',!peer);$('directInboxTools').hidden=!!peer;$('directNew').hidden=!!peer;$('directClose').hidden=!peer;$('directNewHeading').hidden=true;directEpoch++;directPeer=peer;directHistory=[];directMore=false;directBusy=false;directSending=false;$('directPanel').hidden=false;$('directTitle').textContent=peer?directHandle(peer):directHandle(myUser);$('directTitleProfile').disabled=!peer;$('directTitleFace').hidden=!peer;if(peer)putAvatar($('directTitleFace'),peer.avatarPhoto,peer.name);$('directComposer').hidden=!peer;$('directBack').hidden=!peer;$('directOlder').hidden=true;$('directList').replaceChildren();$('directText').value='';$('directSend').disabled=false;directStatus('Загрузка…');if(peer)refreshDirectHistory();else{if(directInboxRows.length){renderDirectInbox(directInboxRows);directStatus('');}refreshDirectInbox();}}
function directHandle(p){const h=p?.username||'';return h?'@'+h:(p?.name||'Пользователь');}
function directAvatar(p,large=false){
 const wrap=document.createElement('span');wrap.className='urbanDmAvatar'+(large?' large':'');
 const face=document.createElement('span');face.className='dmFace';putAvatar(face,p.avatarPhoto,p.name);wrap.append(face);
 if(p.circle){wrap.dataset.storyRing=isCircleViewed(p.circle)?'seen':'new';decorateCircleViewed(wrap,p.circle);}
 if(p.online===true){const dot=document.createElement('span');dot.className='urbanOnlineDot';dot.setAttribute('role','img');dot.setAttribute('aria-label','В сети');wrap.append(dot);}
 return wrap;
}
async function openDirectCircle(p,attachment=null){
 if(directCircleBusy||!myUser||$('directPanel').hidden)return;
 const ref=attachment||p.circle;if(!ref)return;
 const epoch=directEpoch,owner=directOwner,scroll=$('directList').scrollTop,fromFriends=!$('friendsScreen').hidden;
 directCircleBusy=true;
 try{
  let place=circlePlaceById(ref.placeId);if(!place){await loadWorld();place=circlePlaceById(ref.placeId);}
  if(!isCommunity(place))throw Error('Место недоступно');
  const clips=await profileRequest('/api/communities/'+encodeURIComponent(ref.placeId)+'/circles?clipId='+encodeURIComponent(ref.id));
  if(epoch!==directEpoch||owner!==directOwner||$('directPanel').hidden)return;
  const clip=clips.find(x=>x.id===ref.id&&Date.parse(x.updatedAt)===Date.parse(ref.updatedAt||ref.version));
  if(!clip)throw Error('Пулл уже недоступен');
  $('directPanel').hidden=true;if(fromFriends)$('friendsScreen').hidden=true;openCommunity(place);playCircle(clip);circleReturnDirect={epoch,owner,scroll,fromFriends};
 }catch(e){if(epoch===directEpoch&&owner===directOwner)directStatus(e.message);}finally{directCircleBusy=false;}
}
function renderDirectInbox(rows){
 if(directPeer||$('directPanel').hidden)return;
 const list=$('directList'),rail=$('directFriendsRail'),q=$('directSearch').value.trim().toLocaleLowerCase('ru').replace(/^@/,'');
 const filtered=rows.filter(p=>!q||[p.username,p.name].some(v=>String(v||'').toLocaleLowerCase('ru').includes(q)));
 const signature=JSON.stringify([q,directNewMode,rows]);if(signature===directInboxSignature)return;directInboxSignature=signature;
 const scroll=list.scrollTop,railScroll=rail.scrollLeft;list.replaceChildren();rail.replaceChildren();
 rail.hidden=directNewMode||!!q||!rows.length;
 if(!rail.hidden)for(const p of [...rows].sort((a,b)=>Number(!!b.online)-Number(!!a.online))){
  const item=document.createElement('button');item.type='button';item.className='urbanDmFriend';item.append(directAvatar(p,true));const label=document.createElement('span');label.textContent=directHandle(p);item.append(label);item.onclick=()=>p.circle?openDirectCircle(p):openDirect(p);rail.append(item);
 }
 const items=directNewMode?filtered:filtered.filter(p=>p.last||q);
 if(!items.length){const empty=document.createElement('p');empty.className='urbanDmEmpty';empty.textContent=q?'Ничего не найдено':directNewMode?'Добавь друзей, чтобы начать переписку.':rows.length?'Начни новый чат с другом.':'Добавь друзей, чтобы начать переписку.';list.append(empty);}
 for(const p of items){
  const row=document.createElement('div');row.className='dmRow';row.dataset.unread=String(!!p.unread&&!directNewMode);
  const avatar=document.createElement('button');avatar.type='button';avatar.className='urbanDmAvatarButton';avatar.setAttribute('aria-label',p.circle?'Открыть пулл '+directHandle(p):'Профиль '+directHandle(p));avatar.append(directAvatar(p));avatar.onclick=()=>p.circle?openDirectCircle(p):openProfileFrom(p,{source:'direct'});
  const details=document.createElement('button');details.type='button';details.className='dmDetails';const name=document.createElement('b');name.textContent=directHandle(p);const last=document.createElement('small');
  last.textContent=p.online?'Сейчас в сети':directNewMode?(p.name||'Друг'):p.last?((p.last.sender===myUser.id?'Ты: ':'')+(p.last.text||(p.last.circle?'Пулл':''))):'Начать переписку';if(p.online)last.className='urbanDmOnlineText';
  details.append(name,last);details.onclick=()=>openDirect(p);row.append(avatar,details);
  if(p.unread&&!directNewMode){const count=document.createElement('span');count.className='dmUnread';count.textContent=p.unread>99?'99+':String(p.unread);count.setAttribute('aria-label','Непрочитанных: '+p.unread);row.append(count);}row.onclick=e=>{if(!e.target.closest('button'))openDirect(p);};list.append(row);
 }
 list.scrollTop=scroll;rail.scrollLeft=railScroll;
}
$('directSearch').oninput=()=>renderDirectInbox(directInboxRows);
$('directNew').onclick=()=>{directNewMode=!directNewMode;$('directNewHeading').hidden=!directNewMode;$('directNew').setAttribute('aria-pressed',String(directNewMode));$('directSearch').value='';directInboxSignature='';renderDirectInbox(directInboxRows);if(directNewMode)$('directSearch').focus();};
async function refreshDirectInbox(){if(!directOwner||directInboxBusy||document.hidden)return;const owner=directOwner;directInboxBusy=true;try{const rows=await profileRequest('/api/messages');if(directOwner!==owner||!Array.isArray(rows))return;directInboxRows=rows;window.urbanMapSocialLayout?.();const count=rows.reduce((n,r)=>n+(r.unread||0),0),badge=$('directBadge');badge.hidden=!count;badge.textContent=count>99?'99+':String(count);if(!$('directPanel').hidden&&!directPeer){renderDirectInbox(rows);directStatus('');}}catch(e){if(directOwner===owner&&!$('directPanel').hidden&&!directPeer)directStatus(e.message);}finally{directInboxBusy=false;}}
function renderDirectHistory(prepend=false){const list=$('directList'),before=list.scrollHeight,scroll=list.scrollTop,near=before-scroll-list.clientHeight<100;list.replaceChildren();for(const m of directHistory){const bubble=document.createElement('div');const own=m.sender===directOwner;bubble.className='dmBubble'+(own?' mine':'');const body=document.createElement('span');body.textContent=m.text;const time=document.createElement('small');time.className='dmTime';time.textContent=new Date(m.createdAt).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+(own?(m.readAt?' · ✓✓':' · ✓'):'');bubble.append(body,time);list.append(bubble);}if(!directHistory.length)list.textContent='Напиши первое сообщение';$('directOlder').hidden=!directMore;if(prepend)list.scrollTop=list.scrollHeight-before+scroll;else if(near||!before)list.scrollTop=list.scrollHeight;else list.scrollTop=scroll;}
async function refreshDirectHistory(older=false){if(!directPeer||directBusy||!directOwner||document.hidden||$('directPanel').hidden)return;const epoch=directEpoch,id=directPeer.id,owner=directOwner,before=older?directHistory[0]?.id:'';if(older&&!before)return;directBusy=true;try{const result=await profileRequest('/api/messages/'+encodeURIComponent(id)+(before?'?before='+encodeURIComponent(before):''));if(epoch!==directEpoch||owner!==directOwner||!directPeer)return;const rows=result.messages||[],merged=new Map(directHistory.map(m=>[m.id,m]));for(const m of rows)merged.set(m.id,m);const next=[...merged.values()].sort((a,b)=>a.id.localeCompare(b.id));const changed=JSON.stringify(next)!==JSON.stringify(directHistory);const had=directHistory.length;directHistory=next;if(older||!had)directMore=!!result.more;if(changed||!had)renderDirectHistory(older);directStatus('');const last=rows.filter(m=>m.recipient===owner&&!m.readAt).pop();if(last&&!document.hidden&&epoch===directEpoch){await profileRequest('/api/messages/'+encodeURIComponent(id)+'/read','POST',{through:last.id});refreshDirectInbox();}}catch(e){if(epoch===directEpoch){directStatus(e.message);if(e.status===403){directHistory=[];$('directList').replaceChildren();$('directComposer').hidden=true;}}}finally{if(epoch===directEpoch)directBusy=false;}}
$('directComposer').onsubmit=async e=>{e.preventDefault();const text=$('directText').value.trim(),peer=directPeer,epoch=directEpoch;if(!peer||!text||directSending)return;directSending=true;$('directSend').disabled=true;try{const m=await profileRequest('/api/messages/'+encodeURIComponent(peer.id),'POST',{text});if(epoch!==directEpoch)return;if($('directText').value.trim()===text)$('directText').value='';if(!directHistory.some(x=>x.id===m.id))directHistory.push(m);renderDirectHistory();$('directList').scrollTop=$('directList').scrollHeight;directStatus('');refreshDirectInbox();}catch(err){if(epoch===directEpoch)directStatus(err.message);}finally{if(epoch===directEpoch){directSending=false;$('directSend').disabled=false;}}};
$('directTitleProfile').onclick=()=>{if(directPeer)openProfileFrom(directPeer,{source:'direct'});};
$('directOpen').onclick=()=>openDirect();$('directBack').onclick=()=>openDirect();$('directClose').onclick=closeDirect;$('directOlder').onclick=()=>refreshDirectHistory(true);
setInterval(()=>{if(!document.hidden&&!$('directPanel').hidden&&directPeer)refreshDirectHistory();},4000);
setInterval(refreshDirectInbox,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshDirectInbox();if(directPeer)refreshDirectHistory();}});

function profileMsg(t){$('profileMessage').textContent=t;if(!$('authPopup').hidden)$('authPopupStatus').textContent=t;}
