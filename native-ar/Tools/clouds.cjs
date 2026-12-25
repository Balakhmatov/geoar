// Optional offline art build. Xcode ships only the local HTML with embedded WebPs.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const sharp=require('sharp');
const file=path.join(__dirname,'../Resources/pullup-ar-transition-v15.html');
const doc=fs.readFileSync(file,'utf8');
const sprite=/data:image\/webp;base64,[A-Za-z0-9+/=]+/g;

async function build(){
 if(doc.match(sprite)?.length!==18)throw Error('Expected 18 WebP sprites');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pullup-clouds-'));
 const render=path.join(dir,'render');
 try{
  execFileSync(process.env.CXX||'c++',['-std=c++17','-O3','-ffast-math',
   path.join(__dirname,'clouds.cpp'),'-o',render]);
  const frames=[];
  for(let id=0;id<18;id++){
   const raw=execFileSync(render,[String(id),'990'],{maxBuffer:3*1024*1024});
   const image=await sharp(raw,{raw:{width:990,height:630,channels:4}})
    .resize(660,420).webp({quality:90,alphaQuality:94,effort:5}).toBuffer();
   frames.push('data:image/webp;base64,'+image.toString('base64'));
  }
  let index=0;
  const updated=doc.replace(sprite,()=>frames[index++]);
  if(updated===doc)console.log('18 cloud sprites are up to date');
  else if(process.argv.includes('--write'))fs.writeFileSync(file,updated);
  else throw Error('New sprites differ. Use --write to replace the embedded WebPs.');
 }finally{
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
build().catch(err=>{console.error(err);process.exitCode=1;});
