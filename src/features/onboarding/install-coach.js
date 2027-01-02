
(function(){
 'use strict';
 var $=function(id){return document.getElementById(id);};
 var coach=$('installCoach'),steps=$('installSteps'),primary=$('installPrimary'),desc=$('installDescription'),foot=$('installFoot');
 var ua=navigator.userAgent||'',ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1),android=/Android/i.test(ua),embedded=!!window.geoarEmbedded;
 var dismissKey='geoar.installCoach.dismissed.v1',installKey='geoar.installCoach.installed.v1',closed=false,prompting=false,mode='',timer=null,preview='';
 var icons={
  share:'<path d="M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3"/>',
  menu:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  vertical:'<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  external:'<path d="M14 4h6v6m0-6-9 9m7 0v7H4V6h7"/>',
  plus:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>'
 };
 function read(key){try{return localStorage.getItem(key);}catch(e){return null;}}
 function write(key,val){try{localStorage.setItem(key,val);}catch(e){}}
 function standalone(){return navigator.standalone===true||window.geoarWasInstalled===true||read(installKey)==='1'||(window.matchMedia&&(matchMedia('(display-mode: standalone)').matches||matchMedia('(display-mode: fullscreen)').matches||matchMedia('(display-mode: minimal-ui)').matches));}
 function step(icon,title,detail){
  var el=document.createElement('div');el.className='installStep';
  var glyph=document.createElement('span');glyph.className='installGlyph';glyph.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[icon]+'</svg>';
  var copy=document.createElement('span');var b=document.createElement('b'),small=document.createElement('small');b.textContent=title;small.textContent=detail;copy.appendChild(b);copy.appendChild(small);
  var arrow=document.createElement('span');arrow.className='installArrow';arrow.setAttribute('aria-hidden','true');arrow.textContent='›';
  el.appendChild(glyph);el.appendChild(copy);el.appendChild(arrow);steps.appendChild(el);
 }
 function render(){
  var platform=preview||(embedded?'embedded':window.geoarInstallEvent?'native':ios?'ios':'manual');
  steps.textContent='';foot.textContent='Без App Store и Google Play';
  desc.textContent='Открывай карту, находи друзей и места одним касанием — как обычное приложение.';
  if(platform==='embedded'){
   mode='embedded';$('installTitle').textContent='PullUp! всегда под рукой';
   desc.textContent='Сначала открой PullUp! в обычном браузере, затем добавь его на главный экран.';
   step('menu','1. Открой меню ⋯ браузера','Обычно в верхнем или нижнем углу.');
   step('external','2. Открой во внешнем браузере','Если такого пункта нет, скопируй ссылку.');
   step('plus','3. Добавь на главный экран','В новом браузере появится подсказка установки.');
   primary.textContent='Скопировать ссылку';foot.textContent='Встроенный браузер может не поддерживать установку.';
  }else if(platform==='native'){
   mode='native';$('installTitle').textContent='Добавь PullUp! на экран';
   step('download','Установи PullUp!','Иконка появится рядом с другими приложениями.');
   primary.textContent='Установить приложение';
  }else if(platform==='ios'){
   mode='ios';$('installTitle').textContent='Добавь PullUp! на экран';
   step('share','1. Нажми «Поделиться»','Если кнопки не видно, открой меню страницы.');
   step('plus','2. Выбери «На экран Домой»','Иногда пункт находится в разделе «Ещё».');
   step('check','3. Нажми «Добавить»','Включи «Открывать как веб-приложение», если предложено.');
   primary.textContent='Понятно';
  }else{
   mode='manual';$('installTitle').textContent='Добавь PullUp! на экран';
   step('vertical','1. Открой меню браузера','Три точки или значок установки в адресной строке.');
   step('plus','2. Выбери «Установить»','Или «Добавить на главный экран», если доступно.');
   step('check','3. Подтверди установку','PullUp! будет открываться с отдельной иконки.');
   primary.textContent='Понятно';
  }
 }
 function close(remember){coach.hidden=true;if(preview){preview='';clearTimeout(timer);timer=null;return;}closed=true;clearTimeout(timer);if(remember)write(dismissKey,String(Date.now()));}
 function eligible(){if(closed||standalone())return false;var last=Number(read(dismissKey)||0);return !last||Date.now()-last>=3*86400000;}
 function mapAvailable(){
  if(!window.geoarBootComplete||document.hidden||$('mapHome').hidden)return false;
  return ['geoIntro','profilePanel','socialProfile','communityPage','adminPanel','mapCard','routePanel','directPanel','friendsScreen','authPopup','urbanDirectory','urbanSettings'].every(function(id){var el=$(id);return !el||el.hidden;});
 }
 function check(){
  if(preview||!eligible())return;
  if(!mapAvailable()){timer=setTimeout(check,4000);return;}
  if(!ios&&!android&&!embedded&&!window.geoarInstallEvent)return;
  render();coach.hidden=false;
 }
 function sync(){
  if(preview){if(!adminToken||!mapAvailable())close(false);return;}
  if(standalone()){close(false);return;}
  if(!coach.hidden&&!mapAvailable()){coach.hidden=true;clearTimeout(timer);timer=setTimeout(check,4000);}
 }
 $('installClose').onclick=$('installLater').onclick=function(){close(true);};
 primary.onclick=async function(){
  if(preview){close(false);return;}
  if(mode==='embedded'){window.geoarCopyLink(primary);return;}
  if(mode==='native'&&window.geoarInstallEvent&&!prompting){
   var event=window.geoarInstallEvent;prompting=true;primary.disabled=true;
   try{await event.prompt();var choice=await event.userChoice;if(choice&&choice.outcome==='accepted'){write(installKey,'1');close(false);}else close(true);}
   catch(e){window.geoarInstallEvent=null;render();}
   finally{window.geoarInstallEvent=null;prompting=false;primary.disabled=false;}
   return;
  }
  close(true);
 };
 window.addEventListener('geoarinstallready',function(){if(preview)return;if(!coach.hidden)render();else if(eligible()){clearTimeout(timer);timer=setTimeout(check,12000);}});
 window.addEventListener('appinstalled',function(){write(installKey,'1');close(false);});
 document.addEventListener('visibilitychange',sync);
 if(window.MutationObserver){var observer=new MutationObserver(sync);['geoIntro','mapHome','profilePanel','socialProfile','communityPage','adminPanel','mapCard','routePanel','friendsScreen','authPopup','urbanDirectory','urbanSettings'].forEach(function(id){var el=$(id);if(el)observer.observe(el,{attributes:true,attributeFilter:['hidden']});});}
 function previewCoach(platform){
  if(!adminToken||adminBusy||$('mapHome').hidden)return;
  closeAdminFx();closeCityCard();closeAdmin();clearTimeout(timer);timer=null;
  preview=platform;render();coach.hidden=false;
 }
 [['adminInstallIOS','ios'],['adminInstallAndroid','manual'],['adminInstallEmbedded','embedded'],['adminInstallNative','native']].forEach(function(pair){$(pair[0]).onclick=function(){previewCoach(pair[1]);};});
 if(eligible())timer=setTimeout(check,12000);
})();
