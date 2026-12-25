// Run with Playwright, default engine WebKit. All test inputs stay offline.
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const engine = process.env.ENGINE || 'webkit';
const html = path.join(__dirname,'../Resources/pullup-ar-transition-v15.html');
const doc = fs.readFileSync(html,'utf8');
const artwork = s => s.match(/data:image\/(?:webp|png);base64,[A-Za-z0-9+/=]+/g);
const clouds=artwork(doc).filter(s=>s.startsWith('data:image/webp'));
const poses=s=>artwork(s).filter(a=>a.startsWith('data:image/png'));
assert.equal(clouds.length,18);
assert.equal(new Set(clouds).size,18);
assert.equal(poses(doc).length,5);
assert.doesNotMatch(doc,/data:image\/jpeg|<button|<input|previewFrame|mode==='demo'|getUserMedia/);
if (process.argv[2]) assert.deepEqual(poses(doc),poses(fs.readFileSync(process.argv[2],'utf8')));
(async()=>{
 const browser=await require('playwright')[engine].launch({executablePath:process.env.BROWSER_PATH||undefined});
 try{
  const page=await browser.newPage({viewport:{width:414,height:896},deviceScaleFactor:2,isMobile:true});
  const errors=[],requests=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(/^https?:/.test(req.url())) requests.push(req.url());});
  await page.addInitScript(()=>{
   let time=100,seq=0;
   const pending=new Map();
   window.requestAnimationFrame=fn=>{pending.set(++seq,fn);return seq;};
   window.cancelAnimationFrame=id=>pending.delete(id);
   window.advance=ms=>{
    for(let i=0;i<Math.round(ms*60/1000);i++){
     time+=1000/60;
     const frames=[...pending.values()];
     pending.clear();
     frames.forEach(fn=>fn(time));
    }
    return pending.size;
   };
   window.ends=[];
   Object.defineProperty(window,'webkit',{value:{messageHandlers:{pullupTransition:{postMessage:id=>ends.push(id)}}},configurable:true});
  });
  if(engine==='chromium'){
   await page.goto('about:blank');
   await page.setContent(doc);
  } else await page.goto(pathToFileURL(html).href);
  assert.deepEqual(errors,[]);
  const step=(ms,state)=>page.evaluate(({ms,state})=>{
   if(state) window.setCalibrationState(state);
   const raf=window.advance(ms);
   const cloud=[...document.querySelectorAll('.cloud')].map(e=>e.style.transform);
   const cat=document.getElementById('cat'),shadow=document.getElementById('catShadow');
   const trail=document.querySelector('canvas');
   return {raf,cloud,cat:cat.style.transform,pose:cat.querySelector('.current').id,opacity:cat.style.opacity,
     shadow:shadow.style.transform,shade:shadow.style.opacity,bar:document.querySelector('#bar').style.width,
     done:document.querySelectorAll('.done').length,ends:window.ends.slice(),
     width:trail.width,height:trail.height,under:document.getElementById('undercloud').style.opacity};
  },{ms,state});
  const initial=await step(0);
  assert.equal(initial.raf,0);
  assert.equal(initial.cloud.length,18);
  assert.equal(initial.under,'1');
  assert.equal(initial.width,828);
  assert.equal(initial.height,1792);
  assert.ok(await page.evaluate(()=>[...document.images].every(img=>img.complete&&img.naturalWidth>0)));
  // Decode the CSS backgrounds and check that all four paws have a surface.
  const surfaces=await page.evaluate(async()=>{
   return Promise.all(clouds.map(async c=>{
    const url=getComputedStyle(c.e).backgroundImage.match(/data:image[^"')]+/)[0];
    const sprite=new Image();
    sprite.src=url;
    await sprite.decode();
    if(sprite.naturalWidth!==660||sprite.naturalHeight!==420)return false;
    const at=perches.find(pt=>pt.id===c.i);
    if(!at)return true;
    const surface=document.createElement('canvas');
    surface.width=660; surface.height=420;
    const ctx=surface.getContext('2d');
    ctx.drawImage(sprite,0,0);
    const x=(100*at.x-c.left)*660/c.width;
    const y=(100*at.y-c.top)*660*hh/(c.width*sw);
    return ctx.getImageData(x,y,1,1).data[3]>245;
   }));
  });
  assert.ok(surfaces.every(Boolean));
  const zeros=await step(600,{revision:1,gps:false,tracking:false,heading:false});
  assert.equal(zeros.bar,'0%');
  assert.notEqual(zeros.cat,initial.cat);
  assert.notEqual(zeros.shadow,initial.shadow);
  assert.notEqual(zeros.shade,initial.shade);
  assert.equal(zeros.pose,'pose-jump');
  assert.ok(await page.evaluate(()=>{
    const canvas=document.querySelector('canvas');
    return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some(channel=>channel>0);
  }));
  // The glide must decelerate into a partial milestone and stay there.
  const partial=await step(1600,{tracking:true,headingProgress:0.25,revision:2});
  const pause=await step(500);
  assert.deepEqual(pause.cloud,partial.cloud);
  assert.notEqual(pause.cat,partial.cat);
  assert.equal(partial.bar,'40%');
  const held=await step(3300,{gps:true,headingProgress:1,revision:3});
  const later=await step(650);
  assert.equal(held.under,'0');
  assert.equal(held.done,2);
  assert.ok(Math.abs(parseFloat(held.bar)-1400/18)<.01);
  assert.equal(held.cloud.filter((x,i)=>x===initial.cloud[i]).length,4);
  assert.deepEqual(later.cloud,held.cloud);
  assert.notEqual(later.cat,held.cat);
  assert.deepEqual(later.ends,[]);
  const leaving=await step(300,{heading:true,revision:4});
  assert.ok(parseFloat(leaving.bar)>78);
  const interrupted=await step(0,{tracking:false,revision:5});
  assert.equal(await page.evaluate(()=>history.length===0 && exitPlan===null),true);
  assert.deepEqual(interrupted.ends,[]);
  const lost=await step(1400);
  assert.equal(lost.opacity,'1');
  assert.deepEqual(lost.ends,[]);
  assert.deepEqual(lost.cloud,held.cloud);
  const finished=await step(1200,{tracking:true,revision:6});
  assert.equal(finished.raf,0);
  assert.equal(finished.opacity,'0');
  assert.ok(await page.evaluate(()=>clouds.every(c=>c.e.style.opacity==='0')));
  assert.deepEqual(finished.ends,[6]);
  assert.equal(finished.bar,'100%');
  assert.equal((await step(1000,{revision:7})).raf,0);
  await page.evaluate(()=>window.resetTransition());
  assert.deepEqual((await step(200)).cloud,initial.cloud);
  await step(480,{tracking:true});
  await page.evaluate(()=>window.resetTransition());
  assert.equal((await step(1000)).raf,0);
  const replay=await step(4200,{gps:true,tracking:true,heading:true,revision:8});
  assert.deepEqual(replay.ends,[6,8]);
  // Sweep the final ready signal across all four jumps, including both
  // directions, takeoff, apex, impact and the following recovery.
  for(const size of [{width:414,height:896},{width:375,height:667},{width:390,height:844}]){
   await page.setViewportSize(size);
   const report=await page.evaluate(()=>{
    resize();
    let minGap=Infinity,maxShift=0,count=0;
    const logo=document.querySelector('.brand').getBoundingClientRect();
    for(let start=0;start<4*STEP;start+=25){
     const plan=planExit(start);
     let prev=hopping(start);
     for(let i=0;i<=48;i++){
      const q=departing(start+EXIT*i/48,plan);
      maxShift=Math.max(maxShift,Math.hypot((q.x-prev.x)*sw,(q.y-prev.y)*hh)/hh);
      if(q.alpha>.02&&Math.abs(q.x-.5)*sw<sw*.16+62){
       const height=Math.min(hh*.15,sw*.27)*q.sy;
       minGap=Math.min(minGap,q.y*hh-height-logo.bottom);
      }
      prev=q;
     }
     if(prev.alpha!==0)throw Error('Visible cat at completion');
     count++;
    }
    return {minGap,maxShift,count};
   });
   assert.equal(report.count,184);
   assert.ok(report.minGap>0,JSON.stringify({size,report}));
   assert.ok(report.maxShift<.06,JSON.stringify({size,report}));
  }
  // Check monotonicity and easing independently from the hop timing.
  const glide=await page.evaluate(()=>{
   resetTransition();
   setCalibrationState({tracking:true});
   const samples=[];
   for(let i=0;i<80;i++){
    advance(1000/60);
    samples.push(p);
   }
   resetTransition();
   return samples;
  });
  assert.ok(glide.every((v,i)=>v<=1/3 && (!i||v>=glide[i-1])));
  assert.ok(glide[1]-glide[0]<(glide[36]-glide[35])*.2);
  assert.ok(glide[72]-glide[71]<(glide[36]-glide[35])*.2);
  assert.equal(glide[79],1/3);
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
  console.log(engine,browser.version(),'OK: 552 exits, art, idle, hops, shadow, ribbon, progress, hold, tracking loss, completion, replay, offline');
 } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
