const mascot=$('geoMascot');
if(mascot){
let mascotTapTimer;
mascot.addEventListener('click',()=>{
 mascot.classList.remove('happy','curious','mascotAdjust');void mascot.offsetWidth;mascot.classList.add('happy','mascotAdjust');
 clearTimeout(mascotTapTimer);mascotTapTimer=setTimeout(()=>mascot.classList.remove('happy','mascotAdjust'),1350);
});
function mascotGaze(event){
 if(mapLeaving||document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const b=mascot.getBoundingClientRect();
 const dx=event.clientX-(b.left+b.width/2),dy=event.clientY-(b.top+b.height/2);
 const distance=Math.max(70,Math.hypot(dx,dy));
 mascot.style.setProperty('--look-x',Math.round(5*dx/distance)+'px');
 mascot.style.setProperty('--look-y',Math.round(4*dy/distance)+'px');
}
document.addEventListener('pointerdown',mascotGaze,{passive:true});
let mascotTiltTimer;
let mascotIdle=setInterval(()=>{
 if(mapLeaving||document.hidden||mascot.classList.contains('happy')||mascot.classList.contains('mascotReading'))return;
 if(Math.random()<.55){mascot.classList.add('curious','mascotAdjust');clearTimeout(mascotTiltTimer);mascotTiltTimer=setTimeout(()=>mascot.classList.remove('curious','mascotAdjust'),1700);}
 mascot.style.setProperty('--look-x',(Math.random()<.5?-4:4)+'px');
 mascot.style.setProperty('--look-y',(Math.random()<.5?-2:2)+'px');
},4200);
addEventListener('pagehide',()=>{clearInterval(mascotIdle);clearTimeout(mascotTapTimer);clearTimeout(mascotTiltTimer);});
}

