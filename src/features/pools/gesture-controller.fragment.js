 function bindStoryGesture(target,enabled,step,options={}){
  const panel=options.panel,surface=options.surface;
  const hit=el('div','pullFullHit');hit.setAttribute('aria-hidden','true');target.insertBefore(hit,panel||null);
  const media=options.media;
  if(media)media.classList.add('pullGestureMedia');
  let active=null,closing=false,settleTimer=0,frame=0,suppressUntil=0,version=0;
  const token=()=>options.token?.();
  const valid=p=>enabled()&&p.token===token();
  const prevent=e=>{if(e.cancelable)e.preventDefault();};
  function resume(p){if(p.resume&&valid(p))options.resume?.();}
  function pause(p){if(!p.paused){p.paused=true;p.resume=options.pause?.()===true;}}
  function clear(){cancelAnimationFrame(frame);frame=0;surface.classList.remove('pullSurfaceMoving','pullSurfaceSettling');target.classList.remove('pullGestureActive');for(const k of ['--pull-x','--pull-y','--pull-scale','--pull-alpha','--pull-origin','--pull-media-scale','--pull-media-y'])surface.style.removeProperty(k);}
  function reset(){version++;clearTimeout(settleTimer);if(active)clearTimeout(active.holdTimer);active=null;closing=false;clear();}
  function paint(x,y,out=false){
   const h=Math.max(280,target.clientHeight),w=Math.max(240,target.clientWidth),distance=Math.hypot(x,y),progress=Math.min(1,distance/Math.min(h*.45,310)),vertical=Math.abs(y)>=Math.abs(x)*.65;
   const ox=vertical?'50%':x<0?'0%':'100%',oy=vertical?(y<0?'0%':'100%'):'50%';
   surface.style.setProperty('--pull-origin',ox+' '+oy);
   surface.style.setProperty('--pull-x',(out?x:x*.82)+'px');surface.style.setProperty('--pull-y',(out?y:y*.82)+'px');
   surface.style.setProperty('--pull-scale',String(out?.14:1-.32*progress));surface.style.setProperty('--pull-alpha',out?'0':'1');
   surface.style.setProperty('--pull-media-scale',String(out?.45:1-.22*progress));
   surface.style.setProperty('--pull-media-y',(vertical?(y<0?-1:1)*Math.min(26,distance*.12):0)+'px');
  }
  function queue(p){if(frame)return;frame=requestAnimationFrame(()=>{frame=0;if(active===p&&p.mode==='dismiss')paint(p.dx,p.dy);});}
  function decide(p,x,y){p.dx=x-p.x;p.dy=y-p.y;const ax=Math.abs(p.dx),ay=Math.abs(p.dy);if(!p.mode&&Math.hypot(ax,ay)>=5){clearTimeout(p.holdTimer);p.mode=p.held||ay>=ax*.72||!options.canPage?.(p.dx<0?1:-1)?'dismiss':'page';pause(p);if(p.mode==='dismiss'){target.classList.add('pullGestureActive');surface.classList.add('pullSurfaceMoving');paint(p.dx,p.dy);}}}
  function underlying(x,y){const previous=hit.style.pointerEvents;hit.style.pointerEvents='none';let node;try{node=document.elementFromPoint(x,y);}finally{hit.style.pointerEvents=previous;}return node&&surface.contains(node)?node:null;}
  function begin(id,x,y){if(active||closing||!enabled())return false;const origin=underlying(x,y),control=origin?.closest('button,a,[role=button]:not(video),input,textarea,select');const p={id,x,y,dx:0,dy:0,t:performance.now(),lastX:x,lastY:y,lastT:performance.now(),vx:0,vy:0,held:false,paused:false,resume:false,mode:'',token:token(),control};active=p;p.holdTimer=setTimeout(()=>{if(active===p&&!p.mode&&valid(p)){p.held=true;pause(p);}},160);return true;}
  function move(x,y){const p=active;if(!p)return;if(!valid(p)){reset();return;}const now=performance.now(),dt=now-p.lastT;if(dt>0){p.vx=(x-p.lastX)/dt;p.vy=(y-p.lastY)/dt;p.lastX=x;p.lastY=y;p.lastT=now;}decide(p,x,y);if(p.mode==='dismiss')queue(p);}
  function settle(p,dismiss){cancelAnimationFrame(frame);frame=0;closing=true;const id=++version;target.classList.add('pullGestureActive');surface.classList.add('pullSurfaceMoving');paint(p.dx,p.dy);void surface.offsetWidth;surface.classList.remove('pullSurfaceMoving');surface.classList.add('pullSurfaceSettling');if(dismiss){const d=Math.hypot(p.dx,p.dy)||1;const exit=Math.hypot(target.clientWidth,target.clientHeight)+70;paint(p.dx/d*exit,p.dy/d*exit,true);}else{surface.style.setProperty('--pull-x','0px');surface.style.setProperty('--pull-y','0px');surface.style.setProperty('--pull-scale','1');surface.style.setProperty('--pull-alpha','1');surface.style.setProperty('--pull-media-scale','1');surface.style.setProperty('--pull-media-y','0px');}settleTimer=setTimeout(()=>{if(id!==version)return;try{if(valid(p)){if(dismiss)options.close?.();else resume(p);}}finally{closing=false;clear();}},matchMedia('(prefers-reduced-motion: reduce)').matches?0:dismiss?220:260);}
  function finish(x,y,cancel=false){const p=active;if(!p)return;clearTimeout(p.holdTimer);active=null;if(!valid(p)){clear();return;}if(!cancel)decide(p,x,y);const dist=Math.hypot(p.dx,p.dy),ax=Math.abs(p.dx),ay=Math.abs(p.dy);suppressUntil=Date.now()+500;if(p.mode==='dismiss'){const recent=performance.now()-p.lastT<100;const velocity=recent?Math.hypot(p.vx,p.vy):0;const threshold=Math.min(100,Math.max(58,target.clientHeight*.09));settle(p,!cancel&&(dist>=threshold||(dist>=32&&velocity>.45)));return;}if(cancel){resume(p);clear();return;}if(p.held){resume(p);return;}let dir=0;if(ax>=40&&ax>ay*1.1)dir=p.dx<0?1:-1;else if(dist<12){if(p.control&&!p.control.disabled){p.control.click();return;}const r=target.getBoundingClientRect(),at=x-r.left;if(at<r.width*.23)dir=-1;else if(at>r.width*.77)dir=1;else options.tap?.();}if(dir)step(dir);if(p.token===token())resume(p);}
  const find=(touches,id)=>Array.from(touches||[]).find(t=>t.identifier===id);
  hit.addEventListener('touchstart',e=>{if(e.touches.length!==1)return;const t=e.changedTouches[0];if(t&&begin(t.identifier,t.clientX,t.clientY))prevent(e);},{passive:false});
  window.addEventListener('touchmove',e=>{if(!active||typeof active.id!=='number')return;const t=find(e.touches,active.id);if(!t)return;prevent(e);move(t.clientX,t.clientY);},{capture:true,passive:false});
  window.addEventListener('touchend',e=>{if(!active||typeof active.id!=='number')return;const t=find(e.changedTouches,active.id);if(!t)return;prevent(e);finish(t.clientX,t.clientY);},{capture:true,passive:false});
  window.addEventListener('touchcancel',e=>{if(!active||typeof active.id!=='number')return;const t=find(e.changedTouches,active.id);if(t){prevent(e);finish(t.clientX,t.clientY,true);}},{capture:true,passive:false});
  hit.addEventListener('mousedown',e=>{if(e.button===0&&Date.now()>=suppressUntil&&begin('mouse',e.clientX,e.clientY))prevent(e);});
  window.addEventListener('mousemove',e=>{if(active?.id==='mouse'){prevent(e);move(e.clientX,e.clientY);}});
  window.addEventListener('mouseup',e=>{if(active?.id==='mouse'){prevent(e);finish(e.clientX,e.clientY);}});
  window.addEventListener('blur',()=>{if(active){const p=active;finish(p.lastX,p.lastY,true);}});
  hit.addEventListener('contextmenu',prevent);hit.addEventListener('click',prevent);
  target.addEventListener('keydown',e=>{if(enabled()&&['ArrowLeft','ArrowRight'].includes(e.key)&&!e.target.closest?.('input,textarea,button')){if(step(e.key==='ArrowRight'?1:-1))prevent(e);}});
  new MutationObserver(()=>{if(target.hidden)reset();}).observe(target,{attributes:true,attributeFilter:['hidden']});
  if(panel)new MutationObserver(()=>{if(!panel.hidden&&active){const p=active;reset();if(p.resume&&p.token===token())options.resume?.();}}).observe(panel,{attributes:true,attributeFilter:['hidden']});
 }

