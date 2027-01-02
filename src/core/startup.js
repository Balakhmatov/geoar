
(function(){
 var panel=document.getElementById('startupRecovery'),message=document.getElementById('startupMessage');
 var ua=navigator.userAgent||'',ref=document.referrer||'';
 var embedded=/VKClient|VKAndroidApp|VKApp|VKontakte|\bVK\/|\bVK\s|\bVK\b/i.test(ua)||/https?:\/\/([a-z0-9-]+\.)?(vk\.com|vk\.ru|vkontakte\.ru)([:/]|$)/i.test(ref);
 var ios=/iPhone|iPad|iPod/i.test(ua);
 // A VK referrer alone does not mean the user is still in its WebView.
 var knownVK=/VKClient|VKAndroidApp|VKApp|VKontakte|\bVK\/|\bVK\s|\bVK\b/i.test(ua);
 var appleDevice=ios||(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1);
 var webView=/;\s*wv\b|\bWebView\b|FBAN|FBAV|Instagram|TelegramBot/i.test(ua)||(appleDevice&&/AppleWebKit/i.test(ua)&&!/Safari|CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua)&&!navigator.standalone);
 window.geoarEmbedded=knownVK||webView||(embedded&&!/Safari|Chrome|CriOS|Firefox|Edg|YaBrowser|OPR/i.test(ua));
 window.geoarInstallEvent=null;
 window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.geoarInstallEvent=e;window.dispatchEvent(new Event('geoarinstallready'));});
 window.addEventListener('appinstalled',function(){window.geoarInstallEvent=null;window.geoarWasInstalled=true;});
 window.geoarBootComplete=false;var launchStarted=performance.now(),launchFailed=false;
 function fail(){if(!window.geoarBootComplete){launchFailed=true;panel.classList.remove('startupLoading','startupFade');panel.hidden=false;message.textContent='Не удалось запустить PullUp! Проверь подключение и попробуй снова.'+(window.geoarEmbedded?' Если не получается, открой ссылку в обычном браузере через меню ⋯.':'');}}
 var timeout=setTimeout(fail,9000);
 window.addEventListener('error',function(e){if(!window.geoarBootComplete&&e.message)fail();});
 window.geoarFinishBoot=function(){if(window.geoarBootComplete)return;window.geoarBootComplete=true;clearTimeout(timeout);if(launchFailed){panel.hidden=true;return;}setTimeout(function(){panel.classList.add('startupFade');setTimeout(function(){panel.hidden=true;},350);},Math.max(0,1150-(performance.now()-launchStarted)));};
 window.geoarCopyLink=function(button){
  var url=location.href;
  function fallback(){window.prompt('Скопируй ссылку и открой её в браузере:',url);}
  try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(function(){button.textContent='Ссылка скопирована';},fallback);}else fallback();}catch(e){fallback();}
 };
 document.getElementById('startupCopy').onclick=function(){window.geoarCopyLink(this);};
 document.getElementById('startupRetry').href=location.href;
})();
