 window.urbanHomeLayout=layout;window.urbanHomeRefreshWorld=()=>{renderKey='';layout();};
 document.addEventListener('visibilitychange',layout);window.addEventListener('resize',layout);window.visualViewport?.addEventListener('resize',layout);if(window.ResizeObserver)new ResizeObserver(layout).observe($('urbanDock'));setInterval(layout,5000);layout();
})();


