/* Social map: separate edge overlays from authoritative map coordinates. */
(function(){
 const edge=$('urbanFriendEdges'),rail=$('urbanMapFriends'),railList=$('urbanMapFriendsList'),root=$('mapHome');
 const edgeNodes=new Map();let railSignature='',owner='',queued=false;
 const now=()=>Date.now();
 function clear(){edgeNodes.clear();edge.replaceChildren();railList.replaceChildren();railSignature='';edge.hidden=true;rail.hidden=true;owner='';}
 window.urbanMapSocialClear=clear;
 function available(){return !root.hidden&&!mapLeaving&&!!cityMap&&mapMarkersReady&&['urbanDirectory','communityPage','socialProfile','profilePanel','directPanel','friendsScreen','urbanSettings','adminPanel','authPopup','geoIntro','installCoach','routePanel','mapCard'].every(id=>!$(id)||$(id).hidden);}
 function face(p,cls){const node=document.createElement('span');node.className=cls;putAvatar(node,p.avatarPhoto||p.photoAvatar,p.name||p.title);const dot=document.createElement('i');dot.className='urbanFriendOnline';node.append(dot);return node;}
 function makeAvatar(p){const btn=document.createElement('button');btn.type='button';btn.className='urbanMapFriend';btn.setAttribute('aria-label',(p.name||p.title)+' · в сети');btn.append(face(p,'urbanMapFriendFace'));btn.onclick=()=>openProfileFrom(p,{source:'map'});return btn;}
 function renderRail(){
  const accepted=(friendsRows||[]).filter(p=>p.state==='accepted'),valid=new Set(accepted.map(p=>p.id));
  const recent=directOwner===owner?directInboxRows.filter(p=>p.online&&(!friendsRows||valid.has(p.id))):[];
  const by=new Map(recent.map(p=>[p.id,p]));
  for(const p of accepted)if(p.online&&!by.has(p.id))by.set(p.id,p);
  const rows=[...by.values()].slice(0,3),sig=JSON.stringify(rows.map(p=>[p.id,p.name,p.avatarPhoto]));
  if(sig!==railSignature){railSignature=sig;railList.replaceChildren(...rows.map(makeAvatar));}
  const head=$('geoMascot').getBoundingClientRect(),base=root.getBoundingClientRect();
  rail.style.left=Math.max(8,head.left-base.left)+'px';rail.style.top=(head.bottom-base.top+11)+'px';rail.hidden=false;$('urbanMapFriendsAll').setAttribute('aria-label',rows.length?'Все друзья':'Найти друзей');
 }
 function createEdge(o){
  const btn=document.createElement('button');btn.type='button';btn.className='urbanFriendEdge';btn.append(face(o,'urbanMapFriendFace'));
  const arrow=document.createElement('span');arrow.className='urbanFriendDirection';arrow.innerHTML='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 8 4-4 4 4m-4-4v12"/></svg>';btn.append(arrow);
  btn.onclick=()=>{const current=worldMarkers.find(m=>m.o.kind==='people'&&m.o.id===o.id)?.o;if(!current||!personState(current).visible||!personState(current).online||Date.now()-current.locationAt>120000)return;mapGps.follow=false;$('locateMe').setAttribute('aria-pressed','false');cityMap?.easeTo({center:current.coords, duration:650});};
  edge.append(btn);return {btn,arrow,photo:o.photoAvatar};
 }
 function renderEdges(){
  const base=root.getBoundingClientRect(),w=base.width,h=base.height,header=root.querySelector('.urbanMapHeader').getBoundingClientRect(),dock=$('urbanDock').getBoundingClientRect();
  const top=Math.max(35,header.bottom-base.top+31),bottom=Math.min(h-33,dock.top-base.top-30),left=29,right=w-29;
  if(right-left<120||bottom-top<120){edge.hidden=true;return;}
  edge.hidden=false;const occupied=[],active=new Set(),cx=(left+right)/2,cy=(top+bottom)/2;
  const railBox=rail.getBoundingClientRect(),tools=root.querySelector('.urbanTools')?.getBoundingClientRect();
  const blocks=[railBox,tools,$('urbanHomeOpportunities').getBoundingClientRect(),$('urbanHomeBroadcast').getBoundingClientRect(),$('urbanHomeBottomModes').getBoundingClientRect()].filter(r=>r&&r.width>0&&r.height>0).map(r=>({left:r.left-base.left-27,right:r.right-base.left+27,top:r.top-base.top-27,bottom:r.bottom-base.top+27}));
  const candidates=worldMarkers.filter(m=>{const o=m.o,st=o.kind==='people'?personState(o):null;return o.friend&&st?.visible&&st.online&&layerMatches(o)&&now()-o.locationAt<=120000;});
  for(const m of candidates){
   const o=m.o,p=cityMap.project(o.coords);if(!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
   if(p.x>=0&&p.x<=w&&p.y>=top-30&&p.y<=bottom+30)continue;
   const dx=p.x-cx,dy=p.y-cy,t=Math.min(dx?((dx>0?right:left)-cx)/dx:Infinity,dy?((dy>0?bottom:top)-cy)/dy:Infinity);
   if(!Number.isFinite(t)||t<0)continue;
   const x=cx+dx*t,y=cy+dy*t,vertical=Math.abs(x-left)<1||Math.abs(x-right)<1;
   let pos=null;for(let step=0;step<18;step++){const shift=step===0?0:Math.ceil(step/2)*49*(step%2?1:-1),px=vertical?x:x+shift,py=vertical?y+shift:y;if(px<left-1||px>right+1||py<top-1||py>bottom+1)continue;if(blocks.some(b=>px>b.left&&px<b.right&&py>b.top&&py<b.bottom)||occupied.some(q=>Math.hypot(px-q.x,py-q.y)<48))continue;pos={x:px,y:py};break;}
   if(!pos)continue;occupied.push(pos);active.add(o.id);let n=edgeNodes.get(o.id);
   if(!n||n.photo!==o.photoAvatar){n?.btn.remove();n=createEdge(o);edgeNodes.set(o.id,n);}
   n.btn.setAttribute('aria-label',o.title+' · онлайн, показать на карте');n.btn.style.transform='translate3d('+Math.round(pos.x-21)+'px,'+Math.round(pos.y-21)+'px,0)';n.arrow.style.transform='rotate('+(Math.atan2(p.y-pos.y,p.x-pos.x)*180/Math.PI+90)+'deg)';
  }
  for(const [id,n] of edgeNodes)if(!active.has(id)){n.btn.remove();edgeNodes.delete(id);}
 }
 function layout(){
  if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;const uid=myUser&&!myUser.guest?String(myUser.id):'';if(uid!==owner){clear();owner=uid;}if(!available()||document.hidden){rail.hidden=true;edge.hidden=true;return;}if(!uid){rail.hidden=true;edge.hidden=true;return;}renderRail();renderEdges();});
 }
 window.urbanMapSocialLayout=layout;
 $('urbanMapFriendsAll').onclick=()=>{if(!myUser||myUser.guest){openProfile();return;}openOwnSocial();openFriendsScreen('friends');};
 window.addEventListener('resize',layout);document.addEventListener('visibilitychange',layout);setInterval(layout,5000);
})();
