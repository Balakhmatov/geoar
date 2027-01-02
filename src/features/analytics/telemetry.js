/* First-party analytics: browser ID, session ID, and allowlisted events only. */
const geoarTelemetry=(()=>{
 const localKey='geoar.analytics.visitor',optKey='geoar.analytics.off',sessionKey='geoar.analytics.session';
 const read=(store,key)=>{try{return store.getItem(key);}catch{return null;}};
 const write=(store,key,value)=>{try{store.setItem(key,value);}catch{}};
 const id=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
 const token=(v,f='')=>typeof v==='string'&&/^[a-zA-Zа-яА-ЯёЁ0-9._-]{1,60}$/.test(v)&&!/[0-9]{7,}/.test(v)?v.toLowerCase():f;
 let visitor='',session=null,queue=[],sending=false,lastTick=Date.now(),wasVisible=!document.hidden,once=new Set();const exposures=new Map();
 const disabled=()=>adminMode||!!adminToken||read(localStorage,optKey)==='1'||!window.crypto?.getRandomValues;
 function acquisition(){
  const p=new URLSearchParams(location.search);
  let host='';try{const u=new URL(document.referrer);if(u.origin!==location.origin)host=u.hostname.toLowerCase();}catch{}
  const match=(...names)=>names.some(n=>host===n||host.endsWith('.'+n));
  const source=token(p.get('utm_source'))||(match('vk.com','vk.ru')?'vk':match('t.me','telegram.org')?'telegram':match('yandex.ru','ya.ru','yandex.com')?'yandex':match('google.com','google.ru')?'google':match('2gis.ru')?'2gis':host?'referral':'direct');
  const medium=token(p.get('utm_medium'),source==='direct'?'none':source==='google'||source==='yandex'?'organic':'referral');
  return {source,medium,campaign:token(p.get('utm_campaign'))};
 }
 function context(){
  const ua=navigator.userAgent||'';
  return {platform:/iPhone|iPad|iPod/.test(ua)||/Mac/.test(ua)&&navigator.maxTouchPoints>1?'ios':/Android/.test(ua)?'android':/Windows/.test(ua)?'windows':/Mac/.test(ua)?'mac':'other',display:matchMedia('(display-mode: standalone)').matches||navigator.standalone?'pwa':window.geoarEmbedded?'embedded':'browser'};
 }
 function ensure(){
  if(disabled())return false;
  if(!visitor){visitor=read(localStorage,localKey)||id();if(!/^[a-f0-9]{32}$/.test(visitor))visitor=id();write(localStorage,localKey,visitor);}
  if(!session){try{session=JSON.parse(read(sessionStorage,sessionKey)||'null');}catch{}const p=new URLSearchParams(location.search),a=acquisition();if(session&&p.has('utm_source')&&(session.source!==a.source||session.medium!==a.medium||session.campaign!==a.campaign))session=null;if(session&&Array.isArray(session.once))once=new Set(session.once.filter(x=>typeof x==='string').slice(0,2000));}
  const now=Date.now();
  if(!session||!session.id||!Number.isFinite(session.last)||now-session.last>1800000){session={id:id(),last:now,...acquisition()};once.clear();exposures.clear();}
  session.last=now;write(sessionStorage,sessionKey,JSON.stringify(session));return true;
 }
 function track(event,object='',value='',seconds=0,unique=false){
  if(!ensure())return;
  const key=event+':'+object;if(unique&&once.has(key))return;if(unique){once.add(key);session.once=[...once].slice(-2000);write(sessionStorage,sessionKey,JSON.stringify(session));}
  queue.push({session:session.id,source:session.source,medium:session.medium,campaign:session.campaign,...context(),id:id(),event,object:String(object||''),value:token(value),seconds});
  if(queue.length>100)queue.shift();if(queue.length>=8)flush();
 }
 async function flush(keepalive=false){
  if(disabled()){queue=[];return;}if(sending||!queue.length||navigator.onLine===false)return;
  const first=queue[0],items=queue.filter(x=>x.session===first.session).slice(0,20);
  const payload={visitor,session:first.session,source:first.source,medium:first.medium,campaign:first.campaign,platform:first.platform,display:first.display,events:items.map(({id,event,object,value,seconds})=>({id,event,object,value,seconds}))};
  sending=true;
  try{const res=await fetch('/api/analytics/events',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',keepalive,body:JSON.stringify(payload)});if(res.ok||res.status===400||res.status===403){const done=new Set(items.map(x=>x.id));queue=queue.filter(x=>!done.has(x.id));}}catch{}finally{sending=false;}
 }
 function exposure(event,ids){
  if(disabled()||document.hidden)return;
  const now=Date.now(),prev=exposures.get(event)||new Map(),next=new Map();
  for(const object of ids){const old=prev.get(object),first=old&&now-old.last<=2300?old.first:now;next.set(object,{first,last:now});if(now-first>=1000&&!once.has(event+':'+object))track(event,object,'',0,true);}
  exposures.set(event,next);
 }
 function mapExposure(){
  if(disabled()||document.hidden||$('mapHome').hidden||!cityMap||!mapMarkersReady){exposures.delete('map_impression');return;}
  const ids=[];for(const m of worldMarkers){if(m.el.hidden||m.o.kind==='people'||!m.o.server||m.o.demo)continue;const b=m.el.getBoundingClientRect(),cx=b.left+b.width/2,cy=b.top+b.height/2;if(cx<0||cy<0||cx>=innerWidth||cy>=innerHeight)continue;const hit=document.elementFromPoint(cx,cy);if(hit&&(hit===m.el||m.el.contains(hit)))ids.push(m.o.id);}
  exposure('map_impression',ids);
 }
 function tick(){
  const now=Date.now(),elapsed=Math.min(30,Math.floor((now-lastTick)/1000));lastTick=now;
  if(wasVisible&&elapsed>0)track('foreground','','',elapsed);wasVisible=!document.hidden;
 }
 const opt=$('analyticsOptOut');
 opt.checked=read(localStorage,optKey)==='1';
 opt.onchange=()=>{write(localStorage,optKey,opt.checked?'1':'0');queue=[];if(!opt.checked){lastTick=Date.now();track('open','','',0,true);flush();}};
 if(!disabled()){track('open','','',0,true);flush();}
 setInterval(()=>{tick();flush();},30000);
 setInterval(()=>flush(),5000);setInterval(mapExposure,1000);
 document.addEventListener('visibilitychange',()=>{tick();if(document.hidden){exposures.clear();flush(true);}else if(!disabled()){track('open','','',0,true);flush();}});
 addEventListener('online',()=>flush());addEventListener('pagehide',()=>flush(true));
 addEventListener('appinstalled',()=>track('install'));
 return {track,flush,exposure};
})();
function geoarTrack(event,object='',value='',unique=false){try{geoarTelemetry.track(event,object,value,0,unique);}catch{}}
function geoarExposure(event,ids){try{geoarTelemetry.exposure(event,ids);}catch{}}


let analyticsData=null,analyticsTab='product',analyticsEpoch=0;
const analyticsNames={open:'Открытие приложения',foreground:'Активное время',map_ready:'Карта загружена',map_error:'Ошибка карты',map_filter:'Фильтр карты',map_impression:'Показ метки на карте',ar_impression:'Показ объекта в AR',place_open:'Карточка места',community_open:'Сообщество места',route_catalog:'Каталог маршрутов',route_select:'Выбор маршрута',route_start:'Старт маршрута',route_hide:'Отключение маршрута',tour_visit:'GPS-посещение достопримечательности',route_complete:'Завершение маршрута',ar_open:'Открытие AR',ar_ready:'Камера запущена',ar_error:'Ошибка AR',gps_ready:'GPS получен',gps_error:'Ошибка GPS',register:'Регистрация',login:'Вход',follow:'Подписка',unfollow:'Отписка',checkin:'Отметка присутствия',going:'План визита',circle_post:'Публикация пулла',circle_view:'Просмотр пулла',friend_request:'Заявка в друзья',friend_accept:'Дружба',invite:'Приглашение',onboard_open:'Онбординг открыт',onboard_complete:'Онбординг завершён',onboard_skip:'Онбординг пропущен',install:'Событие установки PWA',website_click:'Переход по ссылке места'};
const analyticsRouteNames={heart:'Сердце Новгорода',trade:'Торговая сторона',evening:'Вечерний Новгород',origins:'К истокам Руси',family:'Новгород с детьми'};
const analyticsFmt=v=>v===null||v===undefined?'—':typeof v==='number'?v.toLocaleString('ru-RU'):String(v);
const analyticsPct=v=>v===null||v===undefined?'—':analyticsFmt(v)+'%';
const analyticsRatio=(n,d)=>d?Math.round(n/d*1000)/10:null;
const analyticsTime=s=>s===null||s===undefined?'—':Math.floor(s/60)+' мин '+s%60+' сек';
const analyticsDate=d=>new Date(d).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'});
const analyticsElement=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;};
function analyticsHeading(root,title,note){root.append(analyticsElement('h3',title));if(note)root.append(analyticsElement('p',note));}
function analyticsCards(root,rows){const grid=analyticsElement('div',undefined,'analyticsKpis');for(const [label,value,extra] of rows){const card=analyticsElement('div',undefined,'analyticsKpi');card.append(analyticsElement('b',analyticsFmt(value)),analyticsElement('span',label));if(extra)card.append(analyticsElement('span',extra));grid.append(card);}root.append(grid);}
function analyticsTable(root,headers,rows){const wrap=analyticsElement('div',undefined,'analyticsTable'),table=analyticsElement('table'),head=table.createTHead(),hr=head.insertRow();for(const h of headers)hr.append(analyticsElement('th',h));const body=table.createTBody();if(!rows.length){const cell=body.insertRow().insertCell();cell.colSpan=headers.length;cell.textContent='Данных пока нет';}for(const row of rows){const tr=body.insertRow();for(const c of row)tr.insertCell().textContent=analyticsFmt(c);}wrap.append(table);root.append(wrap);}
function analyticsBars(root,rows){const max=Math.max(1,...rows.map(x=>x[1]));for(const [label,n,extra] of rows){const box=analyticsElement('div',undefined,'analyticsRow'),row=analyticsElement('div');row.append(analyticsElement('span',label),analyticsElement('b',analyticsFmt(n)+(extra?' · '+extra:'')));const bar=analyticsElement('div',undefined,'analyticsBar'),fill=analyticsElement('i');fill.style.width=(100*n/max)+'%';bar.append(fill);box.append(row,bar);root.append(box);}}
function analyticsChart(root,rows){
 const box=analyticsElement('div',undefined,'analyticsChart'),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 340 142');svg.setAttribute('role','img');svg.setAttribute('aria-label','Уникальные браузеры по дням');
 const make=(tag,attrs,text)=>{const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;svg.append(el);return el;};
 const max=Math.max(1,...rows.map(x=>x.visitors)),x=i=>29+i*300/Math.max(1,rows.length-1),y=v=>112-v/max*95;
 for(let i=0;i<3;i++){const value=max*i/2;make('line',{x1:29,x2:329,y1:y(value),y2:y(value),stroke:'#dfe5eb','stroke-width':.8});make('text',{x:25,y:y(value)+3,'text-anchor':'end','font-size':9,fill:'#657184'},Math.round(value));}
 const points=rows.map((d,i)=>x(i)+','+y(d.visitors)).join(' ');
 if(rows.length){make('polygon',{points:'29,112 '+points+' 329,112',fill:'#f83d42','fill-opacity':.10});make('polyline',{points,fill:'none',stroke:'#f83d42','stroke-width':2.4,'stroke-linejoin':'round','stroke-linecap':'round'});}
 for(const i of [...new Set([0,Math.floor((rows.length-1)/2),rows.length-1])])if(rows[i])make('text',{x:x(i),y:133,'text-anchor':i===0?'start':i===rows.length-1?'end':'middle','font-size':10,fill:'#657184'},rows[i].day.slice(5).split('-').reverse().join('.'));
 box.append(svg);root.append(box);
}
function analyticsPlaceRows(d,city=false){const rows=city?d.objects.filter(o=>['history','tourism','business'].includes(o.type)):d.objects;return rows.map(o=>[o.title,o.visitors,o.events.map_impression||0,(o.events.place_open||0)+(o.events.community_open||0),o.verifiedVisits,o.events.checkin||0,o.followers,o.events.ar_impression||0,o.events.website_click||0]);}
function renderAnalytics(){
 const root=$('analyticsContent');root.replaceChildren();if(!analyticsData)return;
 const d=analyticsData,m=d.summary,p=d.previous,e=m.events,u=m.unique,ss=d.snapshot;
 const tracked=d.trackingSince?analyticsDate(d.trackingSince):'сбор ещё не начался';
 const range=analyticsDate(d.start)+' — '+analyticsDate(d.now);
 $('analyticsStatus').textContent=range+' · МСК · Сбор событий: '+tracked+'. Сегодня — неполный день.';
 const delta=(v,old)=>old?((v>=old?'+':'')+Math.round((v-old)/old*100)+'% к предыдущему периоду'):'Нет базы для сравнения';
 if(analyticsTab==='product'){
  analyticsHeading(root,'Аудитория и активность','Уникальные браузеры, не идентифицированные люди. Тесты в режиме администратора исключены.');
  analyticsCards(root,[['Уникальные браузеры',m.visitors,delta(m.visitors,p.visitors)],['Сессии',m.sessions,delta(m.sessions,p.sessions)],['Новые',m.newVisitors],['Вернувшиеся',m.returningVisitors],['DAU',m.dau],['WAU',m.wau],['MAU',m.mau],['DAU / MAU',analyticsPct(analyticsRatio(m.dau,m.mau))],['Время на переднем плане',analyticsTime(m.averageSeconds)],['Вовлечённые сессии',analyticsPct(m.engagementRate)],['Активация',analyticsPct(m.activationRate)],['Регистрации',e.register||0]]);
  analyticsHeading(root,'Динамика аудитории');analyticsChart(root,d.daily);
  analyticsHeading(root,'Удержание когорт','Возврат в точный день после первого визита. Для D1, D7 и D30 берутся соответствующие созревшие когорты за выбранное число дней; сегодняшний незавершённый день исключён.');
  analyticsCards(root,d.retention.map(x=>['D'+x.day,analyticsPct(x.rate),x.returned+' из '+x.eligible+' браузеров']));
  analyticsHeading(root,'Использование функций','Доля уникальных браузеров за период; этапы могут пересекаться, это не последовательная воронка.');
  analyticsBars(root,['map_ready','map_impression','place_open','community_open','route_catalog','route_select','route_start','ar_open','ar_ready','ar_impression','gps_ready','register','follow','checkin','circle_post','friend_accept','invite'].map(k=>[analyticsNames[k],u[k]||0,analyticsPct(analyticsRatio(u[k]||0,m.visitors))]));
  analyticsHeading(root,'Последовательные воронки','Количество сессий, прошедших этапы по порядку в пределах одной сессии. Этапы не обязательно относятся к одному месту; завершение в другой сессии здесь не учитывается.');
  const funnels={map:['Карта','Показ метки','Открытие места','Целевое действие'],ar:['Открытие AR','Камера запущена','Объект в кадре'],route:['Выбор маршрута','Старт','GPS-посещение','Завершение'],onboarding:['Онбординг открыт','Завершён']};for(const f of m.funnels||[]){const labels=funnels[f.id];if(!labels)continue;analyticsHeading(root,({map:'Карта → место',ar:'AR',route:'Маршруты',onboarding:'Онбординг'})[f.id]);analyticsBars(root,f.counts.map((n,i)=>[labels[i],n,analyticsPct(analyticsRatio(n,f.counts[0]))]));}
  analyticsHeading(root,'Активность по часам (МСК)','Уникальные браузеры за период по каждому часу суток.');analyticsBars(root,(m.hours||[]).map(x=>[String(x.hour).padStart(2,'0')+':00',x.visitors]));
  analyticsHeading(root,'Текущее состояние сообщества','Снимок базы, не сумма за выбранный период.');analyticsCards(root,[['Регистрации всего (профили)',ss.registered],['Гостевые профили сейчас',ss.guests],['Активные за 5 минут (профили)',ss.online],['Подтверждённые дружбы',ss.friends],['Активные пуллы',ss.circles]]);
  analyticsHeading(root,'Качество и технические события');
  analyticsCards(root,[['Уникальные с ошибкой карты',u.map_error||0],['Уникальные с ошибкой AR',u.ar_error||0],['Камера / открытие AR',analyticsPct(analyticsRatio(u.ar_ready||0,u.ar_open||0))],['GPS-посещения',ss.verifiedVisits],['Установки PWA (события)',e.install||0]]);
  analyticsHeading(root,'Все события');analyticsTable(root,['Событие','Количество','Браузеры'],Object.entries(analyticsNames).filter(([k])=>k!=='foreground').map(([k,v])=>[v,e[k]||0,u[k]||0]));
 }else if(analyticsTab==='marketing'){
  analyticsHeading(root,'Привлечение и конверсии');
  analyticsCards(root,[['Новые браузеры',m.newVisitors,delta(m.newVisitors,p.newVisitors)],['Повторные посетители',m.returningVisitors],['Регистрации',e.register||0],['Доля зарегистрировавшихся',analyticsPct(analyticsRatio(u.register||0,m.visitors))],['Приглашения',e.invite||0],['Переходы по ссылкам мест',e.website_click||0]]);
  analyticsHeading(root,'Каналы и кампании','Атрибуция по UTM и известным источникам перехода; direct включает неизвестные переходы. Регистрации — наблюдаемые в сессии.');
  analyticsTable(root,['Источник / канал / кампания','Сессии','Браузеры','Вовлечённые','Регистрации','Конверсия'],m.channels.map(x=>[[x.source,x.medium,x.campaign].filter(Boolean).join(' / '),x.sessions,x.visitors,x.engaged,x.registered,analyticsPct(analyticsRatio(x.registered,x.visitors))]));
  analyticsHeading(root,'Первый источник новых посетителей');analyticsTable(root,['Источник / канал / кампания','Новые браузеры'],d.firstSources.map(x=>[x.key.split('|').filter(Boolean).join(' / '),x.count]));
  analyticsHeading(root,'Платформы и форматы');analyticsTable(root,['Платформа','Сессии'],m.devices.map(x=>[x.key,x.count]));analyticsTable(root,['Формат','Сессии'],m.displays.map(x=>[x.key,x.count]));
  analyticsHeading(root,'Конструктор ссылок для рекламы и QR','Используй разные кампании для администрации, НовГУ, заведений, VK, Telegram и печатных QR.');
  const form=analyticsElement('div',undefined,'analyticsCampaign'),fields=[['Источник','vk'],['Канал','social'],['Кампания','launch_novgorod']].map(([label,value])=>{const el=analyticsElement('input');el.value=value;el.setAttribute('aria-label',label);form.append(analyticsElement('label',label),el);return el;});
  const output=analyticsElement('input');output.readOnly=true;output.setAttribute('aria-label','Ссылка для кампании');
  const build=()=>{const url=new URL('https://pullup.website/');['utm_source','utm_medium','utm_campaign'].forEach((k,i)=>{const v=fields[i].value.trim();if(/^[a-zA-Zа-яА-ЯёЁ0-9._-]{1,60}$/.test(v)&&!/[0-9]{7,}/.test(v))url.searchParams.set(k,v);});output.value=url.href;};
  fields.forEach(x=>x.oninput=build);build();const copy=analyticsElement('button','Копировать ссылку');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(output.value);copy.textContent='Скопировано';}catch{output.select();}};form.append(output,copy);root.append(form);
  analyticsHeading(root,'Расходы и экономика','CAC, CPL, ROAS и выручка пока не рассчитываются: рекламные кабинеты, расходы и платёжные данные не подключены.');
 }else if(analyticsTab==='places'){
  analyticsHeading(root,'Места и партнёры','Показы — не более одного показа объекта за сессию после примерно секунды видимости в интерфейсе. Открытия — события карточки или сообщества. GPS-посещения достопримечательностей — из сохранённого паспорта. Подписки — текущий остаток, не прирост за период.');
  analyticsCards(root,[['Активные объекты',ss.places],['Заведения',ss.businesses],['Достопримечательности',ss.landmarks],['Подписки сейчас',ss.followers],['GPS-посещения за период',ss.verifiedVisits]]);
  analyticsTable(root,['Место','Браузеры','Показы карты','Открытия','GPS-визиты','Отметки','Подписки','Показы AR','Ссылка'],analyticsPlaceRows(d));
  analyticsHeading(root,'Маршруты','Выбор и скрытие — наблюдаемые события; начатые и завершённые — по сохранённому прогрессу.');
  analyticsTable(root,['Маршрут','Выборы','Начато за период','Пройдено за период','Начато всего','Пройдено всего','Скрытий'],d.routes.map(x=>[analyticsRouteNames[x.id]||x.id,x.events.route_select||0,x.startedPeriod,x.completedPeriod,x.started,x.completed,x.events.route_hide||0]));
 }else{
  analyticsHeading(root,'PullUp! · Великий Новгород','Городская цифровая платформа · отчёт за '+range+'. Дата начала сбора событий: '+tracked+'.');
  analyticsCards(root,[['Уникальные браузеры за период',m.visitors],['Новые посетители платформы',m.newVisitors],['Сессии',m.sessions],['Активные достопримечательности',ss.landmarks],['Подключённые заведения',ss.businesses],['GPS-посещения достопримечательностей',ss.verifiedVisits],['Профили с посещениями',ss.verifiedVisitors],['Просмотры мест',(e.place_open||0)+(e.community_open||0)],['Выборы маршрутов',e.route_select||0],['Маршруты завершены за период',d.routes.reduce((a,x)=>a+x.completedPeriod,0)],['Запуски AR-камеры',e.ar_ready||0],['Показы AR-объектов',e.ar_impression||0],['Показы меток на карте',e.map_impression||0],['Подписки на места сейчас',ss.followers]]);
  analyticsHeading(root,'Динамика использования');analyticsChart(root,d.daily);
  analyticsHeading(root,'Туристические маршруты');analyticsTable(root,['Маршрут','Начато за период','Пройдено за период','Начато всего','Пройдено всего'],d.routes.map(x=>[analyticsRouteNames[x.id]||x.id,x.startedPeriod,x.completedPeriod,x.started,x.completed]));
  analyticsHeading(root,'Востребованность городских объектов');analyticsTable(root,['Объект','Показы карты','Открытия','GPS-визиты','Показы AR','Подписки'],d.objects.filter(x=>['history','tourism','business'].includes(x.type)).map(x=>[x.title,x.events.map_impression||0,(x.events.place_open||0)+(x.events.community_open||0),x.verifiedVisits,x.events.ar_impression||0,x.followers]));
  analyticsHeading(root,'Методика','Показатели относятся к использованию PullUp!, а не ко всему туристическому потоку города. Уникальность — по браузеру, GPS-визиты — подтверждённые приложением посещения в сохранённых профилях. Один объект засчитывается один раз на профиль; маршруты могут пересекаться. Сведения о прошлых гостевых профилях могут быть недоступны после их истечения. Подписки и количество объектов — снимок на дату отчёта. Показы — метки или AR-объекты, видимые в интерфейсе примерно секунду, не более одного показа на объект за сессию; это не подтверждение внимания человека. Периоды до начала сбора событий не измерялись. Точные координаты и профили не раскрываются.');
  const print=analyticsElement('button','Печать / сохранить PDF');print.className='primary';print.type='button';print.onclick=()=>{document.body.classList.add('geoarAnalyticsPrint');window.print();};root.append(print);
 }
}
addEventListener('afterprint',()=>document.body.classList.remove('geoarAnalyticsPrint'));
async function loadAnalytics(){
 if(!adminToken)return;const epoch=++analyticsEpoch;analyticsData=null;$('analyticsContent').replaceChildren();$('analyticsStatus').textContent='Загружаем статистику…';$('analyticsExport').disabled=true;
 try{const d=await adminRequest('/api/admin/analytics?days='+$('analyticsDays').value);if(epoch!==analyticsEpoch||!adminToken)return;analyticsData=d;renderAnalytics();$('analyticsExport').disabled=false;}
 catch(err){if(epoch===analyticsEpoch)$('analyticsStatus').textContent='Не удалось загрузить: '+err.message;}
}
$('adminAnalyticsOpen').onclick=()=>{if(!adminToken||adminBusy)return;adminView('analytics');loadAnalytics();};
$('analyticsBack').onclick=()=>adminView('catalog');$('analyticsDays').onchange=loadAnalytics;$('analyticsRefresh').onclick=loadAnalytics;
for(const btn of document.querySelectorAll('[data-analytics-tab]'))btn.onclick=()=>{analyticsTab=btn.dataset.analyticsTab;for(const b of document.querySelectorAll('[data-analytics-tab]'))b.setAttribute('aria-pressed',String(b===btn));renderAnalytics();};
$('analyticsExport').disabled=true;
$('analyticsExport').onclick=()=>{
 if(!analyticsData||!adminToken)return;const d=analyticsData,m=d.summary,city=analyticsTab==='city',rows=[['PullUp!',analyticsDate(d.start),analyticsDate(d.now)],['Показатель','Значение'],['Браузеры',m.visitors],['Сессии',m.sessions],['Новые',m.newVisitors],['Начало сбора событий',d.trackingSince?analyticsDate(d.trackingSince):'Нет данных'],['GPS-визиты',d.snapshot.verifiedVisits],['Заведения',d.snapshot.businesses],['Достопримечательности',d.snapshot.landmarks],[],['Дата','Браузеры','Сессии','Новые'],...d.daily.map(x=>[x.day,x.visitors,x.sessions,x.newVisitors]),[],['Место','Браузеры','Показы карты','Открытия','GPS-визиты','Отметки','Подписки','Показы AR','Ссылка'],...analyticsPlaceRows(d,city),[],['Маршрут','Начато за период','Пройдено за период'],...d.routes.map(x=>[analyticsRouteNames[x.id],x.startedPeriod,x.completedPeriod])];
 if(!city)rows.push([],['Событие','Количество','Браузеры'],...Object.entries(m.events).map(([k,v])=>[analyticsNames[k]||k,v,m.unique[k]||0]),[],['Источник','Канал','Кампания','Сессии','Браузеры','Регистрации'],...m.channels.map(x=>[x.source,x.medium,x.campaign,x.sessions,x.visitors,x.registered]),[],['Удержание','Доступные','Вернулись','Процент'],...d.retention.map(x=>['D'+x.day,x.eligible,x.returned,x.rate]));
 const cell=x=>{let v=String(x??'');if(/^[=+@\-\t\r]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';};
 const blob=new Blob(['\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='geoar-'+(city?'city':'analytics')+'-'+d.today+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

