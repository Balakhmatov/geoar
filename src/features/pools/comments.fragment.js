 /* Shared comment sheets: demo reactions stay in memory; real comments use authenticated API. */
 const demoReactions=new Map();
 function demoReaction(p){if(!demoReactions.has(p.id))demoReactions.set(p.id,{liked:false,likes:0,comments:[]});return demoReactions.get(p.id);}
 function commentUI(prefix,adapter){
  const overlay=$(prefix+'CommentsPanel'),list=$(prefix+'CommentsList'),form=$(prefix+'CommentsForm'),input=$(prefix+'CommentsInput'),status=$(prefix+'CommentsStatus'),send=$(prefix+'CommentsSend');let seq=0,active=null,busy=false,resume=false;
  const message=t=>status.textContent=t||'';
  function close(restore=true){seq++;active=null;overlay.hidden=true;busy=false;send.disabled=false;input.value='';message('');if(restore&&resume&&prefix==='circle'&&activeCircleReaction)$('circleVideo').play().catch(()=>{});resume=false;}
  function same(e){return e===seq&&active&&!overlay.hidden&&adapter.valid(active);}
  async function refresh(e){message('');list.replaceChildren(el('p','pullCommentEmpty','Загрузка…'));try{const data=await adapter.read(active);if(!same(e))return;list.replaceChildren();if(!data.length)list.append(el('p','pullCommentEmpty','Пока нет комментариев'));for(const item of data){const row=el('div','pullCommentRow'),face=el('span','pullCommentAvatar');putAvatar(face,item.author?.avatarPhoto||'',item.author?.name||'П');const body=el('div','pullCommentBody');body.append(el('b','',item.author?.username?'@'+item.author.username:item.author?.name||'Пользователь'),el('p','',item.text));row.append(face,body);if(item.canDelete||item.mine){const del=el('button','pullCommentDelete','×');del.type='button';del.setAttribute('aria-label','Удалить комментарий');del.onclick=async()=>{if(!same(e)||busy)return;busy=true;try{await adapter.remove(active,item);if(same(e))await refresh(e);}catch(err){if(same(e))message(err.message);}finally{if(same(e))busy=false;}};row.append(del);}list.append(row);}adapter.updated?.(active,data);}catch(err){if(same(e)){list.replaceChildren();message(err.message||'Не удалось загрузить комментарии');}}}
  async function open(){const p=adapter.current();if(!p)return;close(false);active=p;const e=++seq;overlay.hidden=false;form.hidden=!adapter.writeAllowed();if(form.hidden)message('Войди, чтобы оставить комментарий');if(prefix==='circle'){const video=$('circleVideo');resume=!video.paused&&!video.ended;video.pause();}await refresh(e);}
  $(prefix+'CommentsOpen').onclick=open;$(prefix+'CommentsClose').onclick=()=>close();overlay.onclick=e=>{if(e.target===overlay)close();};
  form.onsubmit=async e=>{e.preventDefault();const text=input.value.trim(),n=seq;if(!text||busy||!same(n)||!adapter.writeAllowed())return;busy=true;send.disabled=true;message('');try{await adapter.write(active,text);if(!same(n))return;input.value='';await refresh(n);if(same(n))list.scrollTop=list.scrollHeight;}catch(err){if(same(n))message(err.message||'Не удалось отправить комментарий');}finally{if(same(n)){busy=false;send.disabled=false;}}};
  return close;
 }
 function circleCommentPath(p){return '/api/communities/'+encodeURIComponent(p.place)+'/circles/'+encodeURIComponent(p.id)+'/comments';}
 window.urbanClosePoolComments=commentUI('circle',{
  current:()=>activeCircleReaction&&communityObject?{id:activeCircleReaction.id,place:communityObject.id,owner:String(myUser?.id)}:null,
  valid:p=>p.id===activeCircleReaction?.id&&p.place===communityObject?.id&&p.owner===String(myUser?.id),
  writeAllowed:()=>!!myUser&&!myUser.guest,
  read:p=>profileRequest(circleCommentPath(p)),
  write:(p,text)=>profileRequest(circleCommentPath(p),'POST',{text}),
  remove:(p,item)=>profileRequest(circleCommentPath(p)+'/'+encodeURIComponent(item.id),'DELETE')
 });
 commentUI('urbanDemo',{
  current:()=>demoDetailRows[demoDetailIndex],
  valid:p=>!$('urbanDemoDetail').hidden&&p.id===demoDetailRows[demoDetailIndex]?.id,
  writeAllowed:()=>true,
  read:async p=>demoReaction(p).comments.slice(),
  write:async(p,text)=>{demoReaction(p).comments.push({id:String(Date.now()),author:{name:'Ты',username:'demo'},text,mine:true});},
  remove:async(p,item)=>{const r=demoReaction(p);r.comments=r.comments.filter(c=>c.id!==item.id);},
  updated:p=>window.urbanDemoReactionRender(p)
 });
 window.urbanDemoReactionRender=p=>{const r=demoReaction(p);$('urbanDemoReactions').hidden=!['story','pool','post','poll','achievement'].includes(p.kind);$('urbanDemoLike').setAttribute('aria-pressed',String(r.liked));$('urbanDemoLikesCount').textContent=String(r.likes);$('urbanDemoCommentsCount').textContent=String(r.comments.length);};
 $('urbanDemoLike').onclick=()=>{const p=demoDetailRows[demoDetailIndex];if(!p)return;const r=demoReaction(p);r.liked=!r.liked;r.likes=r.liked?1:0;window.urbanDemoReactionRender(p);};
 document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!$('circleCommentsPanel').hidden)window.urbanClosePoolComments();else if(!$('urbanDemoCommentsPanel').hidden)$('urbanDemoCommentsClose').click();});

