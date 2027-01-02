 // Local-only fixtures: never inserted into serverObjects, friendsRows, database or API.
 const demoParam=new URL(location.href).searchParams.get('demo');let demoPreference=demoParam==='1'?true:demoParam==='0'?false:null;try{if(demoPreference===null){const saved=localStorage.getItem('pullup.homeDemo');if(saved!==null)demoPreference=saved==='1';}}catch{}let demoOn=demoPreference===true,demoMap=null,demoPins=[],demoCentered=false,demoPrevious=null,demoDetailRows=[],demoDetailIndex=0;
 const demoCenter=[31.276,58.520];
 const demoPeople=[
  {id:'demo-nika',name:'Ника',username:'nika_demo',coords:[31.2738,58.5221],color:'#f47771',hair:'#503146',skin:'#e9b38d',status:'Гуляю в центре'},
  {id:'demo-artem',name:'Артём',username:'artem_demo',coords:[31.2800,58.5216],color:'#535ccb',hair:'#46362b',skin:'#d9a77d',status:'На связи'},
  {id:'demo-liza',name:'Лиза',username:'liza_demo',coords:[31.2753,58.5184],color:'#49aa9f',hair:'#8b5037',skin:'#f3c6a5',status:'Кофе перед парами'},
  {id:'demo-sasha',name:'Саша',username:'sasha_demo',coords:[31.2837,58.5195],color:'#edb845',hair:'#29283d',skin:'#c58f66',status:'В движении'},
  {id:'demo-max',name:'Макс',username:'max_demo',coords:[31.2708,58.5196],color:'#9170d5',hair:'#5e3d2c',skin:'#e0ae8e',status:'В городе'}];
 const demoPlaces=[
  {id:'demo-square',title:'Софийская площадь',coords:[31.2724,58.5204],match:/софийск.*площад/i,scene:'city'},
  {id:'demo-kremlin',title:'Кремль',coords:[31.2769,58.5210],match:/детинец|кремль|тысячелетие/i,scene:'city'},
  {id:'demo-coffee',title:'Кофейня · пример',coords:[31.2700,58.5233],match:/кофе|подворье/i,scene:'coffee'},
  {id:'demo-campus',title:'Студенческое место · пример',coords:[31.2693,58.5175],match:/новгу|университет/i,scene:'campus'},
  {id:'demo-market',title:'Зимний маркет · пример',coords:[31.2799,58.5238],scene:'market'},
  {id:'demo-river',title:'Набережная',coords:[31.2840,58.5223],match:/набережная/i,scene:'city'},
  {id:'demo-gift',title:'AR-подарок · пример',coords:[31.2783,58.5179],scene:'gift'},
  {id:'demo-artifact',title:'AR-находка · пример',coords:[31.2827,58.5179],scene:'activity'}];
 const demoSince=Date.now();
 const stamp=m=>new Date(demoSince-m*60000).toISOString();
 function demoAvatar(p){return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="'+p.color+'"/><circle cx="40" cy="35" r="22" fill="'+p.hair+'"/><path d="M8 80Q10 51 40 51T72 80" fill="#29283d"/><ellipse cx="40" cy="35" rx="16" ry="20" fill="'+p.skin+'"/><path d="M22 30Q19 8 40 12Q58 9 59 32L49 22 38 26 29 22Z" fill="'+p.hair+'"/><circle cx="34" cy="35" r="1.6" fill="#29283d"/><circle cx="46" cy="35" r="1.6" fill="#29283d"/><path d="M35 44q5 4 10 0" fill="none" stroke="#8c4a4b" stroke-width="1.7" stroke-linecap="round"/></svg>');}
 function demoScene(kind){const color={city:'#8c88c7',coffee:'#dca269',campus:'#7976c6',market:'#f47771',gift:'#f2b74a',activity:'#48b6aa'}[kind]||'#535ccb';const inner=kind==='coffee'?'<ellipse cx="88" cy="126" rx="68" ry="18" fill="#633f42" opacity=".22"/><rect x="45" y="46" width="79" height="67" rx="19" fill="#fff3df"/><path d="M123 62h11a18 18 0 0 1 0 36h-11" fill="none" stroke="#fff3df" stroke-width="10"/><ellipse cx="84" cy="49" rx="38" ry="12" fill="#774831"/><path d="M73 49q11-17 22 0q-10 14-22 0" fill="#f3c398"/>':kind==='gift'?'<rect x="35" y="63" width="110" height="72" rx="12" fill="#f47771"/><rect x="26" y="49" width="128" height="20" rx="7" fill="#ffdf81"/><path d="M90 49v86M90 49Q32 0 48 30Q57 48 90 49Q147 0 132 30Q124 48 90 49" stroke="#fff0bc" stroke-width="10" fill="none"/>':kind==='activity'?'<path d="M90 14 140 70 90 144 40 70Z" fill="#fff0bc"/><path d="M90 14 90 144 140 70Z" fill="#535ccb" opacity=".7"/><path d="M40 70h100" stroke="#fff" stroke-width="3"/>':'<circle cx="135" cy="35" r="19" fill="#ffdf81"/><path d="M0 114Q50 93 100 112T180 104V160H0Z" fill="#a4c9d5"/><path d="M0 132Q70 115 180 133V160H0Z" fill="#f4f0e7"/><path d="M13 105V65h18V45h14V65h18v40M67 105V73h20V48l14-17 14 17v25h19v32M137 105V62h23V43h10v62Z" fill="#47436f"/><path d="M21 77h8m12 0h8m29 7h8m20-23h8m30 17h8" stroke="#ffdf81" stroke-width="5"/>';
 return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 160"><rect width="180" height="160" fill="'+color+'"/><circle cx="22" cy="25" r="40" fill="#fff" opacity=".13"/>'+inner+'</svg>');}
 const dplace=id=>demoPlaces.find(p=>p.id===id);
 function demoPhoto(id){const p=dplace(id);if(!p)return '';try{const match=p.match&&serverObjects.find(o=>!o.demo&&p.match.test(o.title)&&activePlacePhoto(o));const photo=match&&activePlacePhoto(match);if(photo)return photo.thumbUrl||photo.url||demoScene(p.scene);}catch{}return demoScene(p.scene);}
 const demoAuthor=i=>({...demoPeople[i],avatarPhoto:demoAvatar(demoPeople[i])});
 const demoStory=(id,minutes,authors,texts)=>({kind:'story',id:'story-'+id,placeId:id,title:dplace(id).title,createdAt:stamp(minutes),demo:true,rows:authors.map((a,i)=>({id:id+'-clip-'+i,placeId:id,author:demoAuthor(a),createdAt:stamp(minutes+i*2),text:texts[i]}))});
 const demoCards=[
  demoStory('demo-square',3,[0,1,3],['В центре уже гуляют','Встретились на площади','Вечерний город']),
  demoStory('demo-kremlin',6,[2,4,0],['Прогулка у Кремля','Зимний вид','Снег в центре']),
  {kind:'post',id:'demo-post1',placeId:'demo-campus',text:'После пар — кофе?',author:demoAuthor(2),createdAt:stamp(9),demo:true},
  {kind:'gift',id:'demo-prize1',placeId:'demo-gift',title:'Найди виртуальный подарок',text:'Пример AR-активности. Реальный приз не выдаётся.',demo:true},
  demoStory('demo-coffee',12,[3,2],['Кофе и разговоры','Перерыв между делами']),
  {kind:'event',id:'demo-event1',placeId:'demo-market',title:'Зимний маркет',text:'Пример городского события, не реальный анонс.',demo:true},
  {kind:'offer',id:'demo-offer1',placeId:'demo-coffee',title:'Кофе со скидкой',student:15,text:'Тестовая студенческая привилегия, не действует.',demo:true},
  {kind:'activity',id:'demo-find1',placeId:'demo-artifact',title:'Секретный артефакт',text:'Пример интерактивной AR-находки.',demo:true},
  {kind:'post',id:'demo-post2',placeId:'demo-river',text:'Вечерняя прогулка у Волхова',author:demoAuthor(4),createdAt:stamp(18),demo:true},
  {kind:'event',id:'demo-event2',placeId:'demo-campus',title:'Студенческий вечер',text:'Демонстрационный анонс.',demo:true},
  {kind:'offer',id:'demo-offer2',placeId:'demo-market',title:'Бонус участникам',regular:10,text:'Тестовое предложение, не действует.',demo:true},
  {kind:'gift',id:'demo-prize2',placeId:'demo-river',title:'Подарок у набережной',text:'Демонстрационный подарок.',demo:true},{kind:'achievement',id:'demo-achievement1',placeId:'demo-artifact',activityTitle:'Ника нашла артефакт',text:'Пример городского достижения',author:demoAuthor(0),createdAt:stamp(22),demo:true}];
