const mascot=$('geoMascot');
if(mascot){
 const picture=mascot.querySelector('.mascotBody'), motion=matchMedia('(prefers-reduced-motion: reduce)');
 const original=picture.src;
 let idleTimer=0,finishTimer=0,loadTimer=0,playUrl='',generation=0,animationBlob=null,restReady=false,pageInactive=false;
 function visible(){return !pageInactive&&!mapLeaving&&!document.hidden&&mascot.getClientRects().length>0&&mascot.offsetWidth>0;}
 const restImage=new Image();
 restImage.onload=()=>{restReady=true;if(!playUrl)picture.src=pullupMascotFrames.rest;};
 restImage.src=pullupMascotFrames.rest;
 function cancelIdle(){clearTimeout(idleTimer);idleTimer=0;}
 function stop(){generation++;clearTimeout(finishTimer);clearTimeout(loadTimer);finishTimer=loadTimer=0;picture.onload=null;picture.onerror=null;const old=playUrl;playUrl='';mascot.classList.remove('mascotFramePlaying');picture.src=restReady?pullupMascotFrames.rest:original;if(old)URL.revokeObjectURL(old);}
 function schedule(){cancelIdle();if(pageInactive||document.hidden||motion.matches)return;idleTimer=setTimeout(()=>{if(visible()&&!mascot.classList.contains('mascotReading'))play();schedule();},10000+Math.random()*8000);}
 function play(){
  if(!restReady||!visible()||motion.matches||playUrl)return;
  try{
   if(!animationBlob){const raw=atob(pullupMascotFrames.animationBase64),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);animationBlob=new Blob([bytes],{type:'image/webp'});}
   const id=++generation;playUrl=URL.createObjectURL(animationBlob);mascot.classList.add('mascotFramePlaying');
   picture.onload=()=>{if(id!==generation)return;clearTimeout(loadTimer);finishTimer=setTimeout(()=>{if(id===generation)stop();},pullupMascotFrames.duration+60);};
   picture.onerror=()=>{if(id===generation)stop();};
   loadTimer=setTimeout(()=>{if(id===generation)stop();},2500);
   picture.src=playUrl;
  }catch{stop();}
 }
 mascot.addEventListener('click',()=>{play();schedule();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelIdle();stop();}else schedule();});
 function motionChange(){if(motion.matches){cancelIdle();stop();}else schedule();}
 if(motion.addEventListener)motion.addEventListener('change',motionChange);else motion.addListener?.(motionChange);
 addEventListener('pagehide',()=>{pageInactive=true;cancelIdle();stop();});
 addEventListener('pageshow',()=>{pageInactive=false;schedule();});
 schedule();
}

