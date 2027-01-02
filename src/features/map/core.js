const cityCenter=[31.231747,58.526708];
const selectedTarget=()=>{const latText=$('lat').value.trim(),lonText=$('lon').value.trim(),lat=Number(latText.replace(',','.')),lon=Number(lonText.replace(',','.'));return latText&&lonText&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=85&&Math.abs(lon)<=180?[lon,lat]:cityCenter.slice();};
let cityMap=null,mapLeaving=false,mapLayer='all',worldMarkers=[],meMarker=null,mapSelected=null,mapLoadTimer=null,mapLocationBusy=false;
const initialTarget=selectedTarget();
const demoNow=Date.now(), MIN=60000, DAY=86400000;
function elapsedLabel(ts,now=Date.now()){
 if(!Number.isFinite(ts))return 'Нет данных';
 const mins=Math.max(0,Math.floor((now-ts)/MIN));
 if(mins<1)return 'Только что';
 if(mins<60)return mins+' мин назад';
 if(mins<1440)return Math.floor(mins/60)+' ч назад';
 return Math.floor(mins/1440)+' дн назад';
}
function activityBadge(ts,now=Date.now()){
 if(!Number.isFinite(ts))return '';
 const mins=Math.max(0,Math.floor((now-ts)/MIN));
 if(mins<1)return '<1 мин';
 if(mins<60)return mins+' мин';
 if(mins<1440)return Math.floor(mins/60)+' ч';
 return Math.floor(mins/1440)+' д';
}
function personState(o,now=Date.now()){
 const online=o.showOnline&&o.online&&Number.isFinite(o.lastSeenAt)&&now-o.lastSeenAt<MIN;
 const stale=!Number.isFinite(o.locationAt)||now-o.locationAt>30*MIN;
 const expired=(o.showOnline&&now-o.lastSeenAt>=7*DAY)||!Number.isFinite(o.locationAt)||now-o.locationAt>=7*DAY;
 const visible=o.visibility!=='private'&&(o.visibility==='public'||o.friend)&&!expired;
 return {online,stale,visible,badge:o.showOnline&&!online?activityBadge(o.lastSeenAt,now):'',activity:!o.showOnline?'Скрыта':online?'Сейчас в приложении':elapsedLabel(o.lastSeenAt,now),location:elapsedLabel(o.locationAt,now)};
}

const objectThemes={
 bonus:{label:'Бонус',icon:'🎁',glow:'#ffdc8a'},
 history:{label:'История',icon:'🏛️',glow:'#eac59d'},
 tourism:{label:'Туризм',icon:'🧭',glow:'#9ce9f5'},
 business:{label:'Бизнес',icon:'☕',glow:'#baff76'},
 ai_character:{label:'Виртуальный персонаж',icon:'✦',glow:'#d7baff'},
 event:{label:'Событие',icon:'🎉',glow:'#ffb4db'}
};
let serverObjects=[],worldLoadState='loading',chosenWorld=null;
const mapBaseValues=Object.fromEntries(['lat','lon','height','radius','bubbleWidth','minBubblePx'].map(id=>[id,$(id).value]));
function safeCover(p){
 if(!p||typeof p.url!=='string')return null;
 const ok=v=>typeof v==='string'&&(/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(v)||/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(v));
 if(!ok(p.url))return null;
 return {url:p.url,thumbUrl:ok(p.thumbUrl)?p.thumbUrl:p.url,creditUrl:typeof p.creditUrl==='string'&&p.creditUrl.startsWith('https://commons.wikimedia.org/wiki/File:')?p.creditUrl:'',credit:typeof p.credit==='string'?p.credit.slice(0,180):''};
}
function safeReferenceCover(p){
 if(!p||typeof p.url!=='string')return null;
 const approved=['fs.tonkosti.ru','uploads2.stells.info','gpvn.ru','static.tildacdn.com','assets.allcafe.ru','s2.afisha.ru','www.afisha.ru','pr6.zoon.ru','tk-podvorie.ru','gusli.rest','borisstars.ru','commons.wikimedia.org','novgorod.travel','volchkva.ru','img01.rl0.ru','sarosco.com','culttourism.ru','i.novgorod.ru'];
 const safe=v=>{try{const u=new URL(v);return u.protocol==='https:'&&approved.includes(u.hostname)&&!u.username&&!u.password;}catch{return false;}};
 if(!safe(p.url))return null;
 return {url:p.url,thumbUrl:safe(p.thumbUrl)?p.thumbUrl:p.url,creditUrl:typeof p.creditUrl==='string'&&p.creditUrl.startsWith('https://')?p.creditUrl:'',credit:String(p.credit||'Внешнее фото').slice(0,180),theme:p.theme==='evening'?'evening':'',reference:true};
}
const guidePhotoKeys=new Map(Object.entries({"https://gpvn.ru/files/2024/12/vn18261.jpg":"guide-1","https://gpvn.ru/files/2024/12/vn18262.jpg":"guide-2","https://novgorod.travel/storage/app/uploads/public/68b/dc4/9af/68bdc49af1819838743369.jpg":"guide-3","https://novgorod.travel/storage/app/uploads/public/68b/dc3/713/68bdc3713e8f9492304582.jpg":"guide-4","https://novgorod.travel/storage/app/uploads/public/68b/dc3/720/68bdc37205ef5362673632.jpg":"guide-5","https://static.tildacdn.com/tild3965-3736-4234-b866-643662363266/photo.jpg":"guide-6","https://gpvn.ru/files/2024/08/vn16797.jpg":"guide-7","https://novgorod.travel/assets/media/places/IMG_8607.jpg":"guide-8","https://i.novgorod.ru/news/images/46/46/964646/big_964646.jpg":"guide-9","https://culttourism.ru/data/photos/7/9/7959487e05709c64f21270bebea3c274.jpg":"guide-10","https://gpvn.ru/files/2021/09/vn06645.jpg":"guide-11","https://sarosco.com/images/projects/V_Novgorod_Nabereznaya/novgorod_naberez_12.jpg":"guide-12","https://novgorod.travel/assets/media/skulpture/turistka.jpg":"guide-13","https://fs.tonkosti.ru/64/ud/64ud1sh8jrksocoko08osog04.jpg":"guide-14","https://uploads2.stells.info/-JttO5LyOBwDASKnVSzAW0jp8nQ%3D/952x600/jpg/f/99/f99617027eda42187d219a90e979f676.jpg":"guide-15"}));
const smallPhotoFailures=new Map();
function photoCandidates(p,small=false){
 if(!p)return [];const urls=[small?p.thumbUrl:p.url,small?p.url:p.thumbUrl].filter(Boolean),out=[];
 for(const url of urls){
  const relay=guidePhotoKeys.get(url);if(relay)out.push('/api/guide-photo/'+relay);
  if(/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\//.test(url)){const canonical=url.replace(/\/\d+px-([^/]+)$/,'/'+(small?'320':'640')+'px-$1');if(small)out.push(canonical.replace(/\/320px-/,'/120px-'));out.push(canonical,canonical.replace('https://upload.wikimedia.org/','https://thumb.wikimedia.org/'));}out.push(url);
 }
 const original=urls.find(u=>/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\//.test(u));
 if(original)out.push(original.replace('https://thumb.wikimedia.org/','https://upload.wikimedia.org/').replace('/commons/thumb/','/commons/').replace(/\/[^/]+$/,''));
 return [...new Set(out)];
}
function loadPlacePhoto(img,p,small=false,failed=()=>{},loaded=()=>{}){
 const now=Date.now(),urls=photoCandidates(p,small).filter(url=>!small||(smallPhotoFailures.get(url)||0)<=now);let i=0;
 img.referrerPolicy='no-referrer';img.onload=()=>{img.hidden=false;loaded();};
 img.onerror=()=>{if(small){if(smallPhotoFailures.size>=512)smallPhotoFailures.delete(smallPhotoFailures.keys().next().value);smallPhotoFailures.set(urls[i],Date.now()+60000);}if(++i<urls.length)img.src=urls[i];else{img.hidden=true;failed();}};
 if(urls.length){img.hidden=false;img.src=urls[0];}else{img.hidden=true;failed();}
}
const legacyLandmarkRanks=[[100,10.5],[96,12.8],[92,13.2],[68,14.7],[65,14.2],[94,12],[82,14],[58,15],[86,13.5],[76,14.2],[74,14],[85,13.2],[80,13.5],[62,14.2],[84,13],[93,11.8],[91,11.8],[90,12],[77,13.5],[73,13.5],[56,15],[67,14.5],[59,15],[72,14.5]];
function mapRank(o){
 const fallback=o.demo?[20,15]:({history:[55,14],tourism:[60,14],business:[40,12],bonus:[55,14.5],event:[65,14],ai_character:[50,14.5]})[o.type]||[40,15];
 const id=String(o._id||o.id||'');
 const i=/^6800000000000000000000[0-9a-f]{2}$/.test(id)?parseInt(id.slice(-2),16)-1:-1;
 const [p,z]=legacyLandmarkRanks[i]||fallback;
 return {priority:Number.isFinite(o.priority)?clamp(o.priority,1,100):p,minZoom:o.type==='business'&&!o.demo?12:(Number.isFinite(o.minZoom)?clamp(o.minZoom,3,20):z)};
}
function safeSharedRefs(value){
 if(!Array.isArray(value))return [];
 const unit=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;
 return value.slice(0,6).filter(ref=>ref&&typeof ref.url==='string'&&/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(ref.url)&&ref.region&&ref.anchor&&[ref.region.x0,ref.region.y0,ref.region.x1,ref.region.y1,ref.anchor.x,ref.anchor.y].every(unit)&&ref.region.x1-ref.region.x0>=.08&&ref.region.y1-ref.region.y0>=.08);
}
const categoryIcons={"restaurant":["Ресторан",""],"bar":["Бар / паб","<ellipse cx=\"32\" cy=\"52\" rx=\"15\" ry=\"4\" fill=\"#a8b8c5\"/><path d=\"M29 30h6v19h-6z\" fill=\"#769eb5\"/><path d=\"M10 10h44L35 33h-6z\" fill=\"#c6e5f1\" stroke=\"#6b95ad\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M18 15h28L32 29z\" fill=\"#f3fbff\"/><path d=\"M13 11h38\" stroke=\"#fff\" stroke-width=\"3\" stroke-linecap=\"round\"/>"],"coffee":["Кофейня","<ellipse cx=\"31\" cy=\"49\" rx=\"25\" ry=\"8\" fill=\"#b8bec5\"/><ellipse cx=\"31\" cy=\"45\" rx=\"25\" ry=\"8\" fill=\"#fff\" stroke=\"#d4d7dc\"/><path d=\"M44 21q18-3 14 12-2 7-14 7\" fill=\"none\" stroke=\"#b89d80\" stroke-width=\"7\"/><path d=\"M44 20q15-1 12 10-1 5-10 5\" fill=\"none\" stroke=\"#fff3e4\" stroke-width=\"5\"/><path d=\"M10 19h37l-3 18q-3 9-16 9t-15-9z\" fill=\"#c9b49a\"/><path d=\"M10 19h37l-3 15q-3 9-16 9t-15-9z\" fill=\"#fff5e7\"/><ellipse cx=\"28.5\" cy=\"19\" rx=\"18.5\" ry=\"8\" fill=\"#ae6133\"/><ellipse cx=\"28.5\" cy=\"19\" rx=\"15\" ry=\"5.5\" fill=\"#d38b49\"/><path d=\"M21 19q5-6 8 0 3-6 8 0l-8 4z\" fill=\"#fff2d6\"/>"],"bakery":["Пекарня",""],"fastfood":["Фастфуд",""],"shop":["Магазин",""],"clothes":["Одежда",""],"souvenir":["Сувениры",""],"beauty":["Салон красоты",""],"hair":["Парикмахерская / барбершоп",""],"nails":["Маникюр",""],"spa":["SPA / массаж",""],"pharmacy":["Аптека",""],"medical":["Медицина",""],"fitness":["Фитнес",""],"event":["События","<path d=\"M8 19h48v36H8z\" fill=\"#be5014\"/><path d=\"M6 15h48v35H6q5-8 0-13 5-5 0-12z\" fill=\"#ff9824\"/><path d=\"M42 17v31\" stroke=\"#ffda91\" stroke-width=\"2\" stroke-dasharray=\"3 4\"/><path d=\"M23 23l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z\" fill=\"#fff3c9\"/>"],"culture":["Культура / досуг",""],"hotel":["Отель",""],"bonus":["Бонус","<path d=\"M9 24h48v30H9z\" fill=\"#c8cbd1\"/><path d=\"M6 20h46v31H6z\" fill=\"#fff2e4\"/><path d=\"M52 20l5 4v30l-5-3z\" fill=\"#c9c4bd\"/><rect x=\"24\" y=\"20\" width=\"10\" height=\"31\" fill=\"#f23840\"/><path d=\"M6 19h46v10H6z\" fill=\"#fff\"/><path d=\"M24 19h10v10H24z\" fill=\"#ff454e\"/><path d=\"M29 20C4 22 9 0 22 8l7 12C53-4 60 23 29 20z\" fill=\"#e3313c\" stroke=\"#bf2030\" stroke-width=\"2\"/>"],"park":["Парк","<path d=\"M28 30h9v25h-9z\" fill=\"#9d6943\"/><path d=\"M32 7q16 0 17 15 13 3 10 15-4 12-20 8-9 10-19 1-18 1-18-11 0-9 11-13 0-15 19-15z\" fill=\"#148d51\"/><path d=\"M30 4q16 0 17 15 13 3 10 15-4 12-20 8-9 10-19 1-18 1-18-11 0-9 11-13 0-15 19-15z\" fill=\"#48be70\"/>"],"transport":["Транспорт","<rect x=\"10\" y=\"9\" width=\"45\" height=\"43\" rx=\"9\" fill=\"#1b4fa7\"/><rect x=\"6\" y=\"6\" width=\"45\" height=\"43\" rx=\"9\" fill=\"#367de5\"/><rect x=\"11\" y=\"12\" width=\"35\" height=\"20\" rx=\"4\" fill=\"#e2f2ff\"/><path d=\"M28 12v20\" stroke=\"#8ab6e1\" stroke-width=\"2\"/><circle cx=\"15\" cy=\"43\" r=\"4\" fill=\"#ffcf63\"/><circle cx=\"42\" cy=\"43\" r=\"4\" fill=\"#ffcf63\"/><rect x=\"12\" y=\"48\" width=\"8\" height=\"8\" rx=\"3\" fill=\"#253240\"/><rect x=\"39\" y=\"48\" width=\"8\" height=\"8\" rx=\"3\" fill=\"#253240\"/>"],"history":["История","<path d=\"M6 20L32 5l27 15z\" fill=\"#936c4c\"/><path d=\"M5 17L30 2l27 15z\" fill=\"#e1c49b\"/><path d=\"M10 23h43v27H10z\" fill=\"#b48b65\"/><path d=\"M12 20h8v28h-8zm15 0h8v28h-8zm15 0h8v28h-8z\" fill=\"#f1d8b5\"/><path d=\"M6 47h50v9H6z\" fill=\"#c7a27a\"/><path d=\"M6 47h50v5H6z\" fill=\"#f0d7b3\"/>"],"other":["Другое",""],"nightclub":["Ночной клуб",""],"confectionery":["Кондитерская",""]};
// Approved PullUp! reference (14 Dec 2026), artwork sampled directly, not redrawn.
