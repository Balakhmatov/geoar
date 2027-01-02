/* Place profile: subscriber discount and full-screen QR. */
let placeCouponEpoch=0,placeCouponTimer=null;
function closePlaceCoupon(){placeCouponEpoch++;clearTimeout(placeCouponTimer);placeCouponTimer=null;$('urbanCouponOverlay').hidden=true;$('urbanCouponQR').replaceChildren();}
let placeCouponKind='regular';
function placeDiscount(kind='regular'){const p=Number((kind==='student'?communityObject?.studentDiscountPercent:communityObject?.communityDiscountPercent)||0);return communityObject?.type==='business'&&Number.isInteger(p)&&p>=1&&p<=100?p:0;}
function renderPlaceBonus(){const p=placeDiscount(),s=placeDiscount('student');$('urbanPlaceCoupon').hidden=!p;$('urbanPlaceCouponTitle').textContent='Скидка −'+p+'%';$('urbanStudentCoupon').hidden=!s;$('urbanStudentCouponTitle').textContent='Скидка −'+s+'%';$('urbanPlaceBonusLabel').textContent=p||s?'AR · Бонус':'AR';}
async function requestPlaceCoupon(){
 const o=communityObject,kind=placeCouponKind,p=placeDiscount(kind);if(!o||!p)return;
 const epoch=++placeCouponEpoch;clearTimeout(placeCouponTimer);const box=$('urbanCouponQR'),status=$('urbanCouponStatus');box.replaceChildren();$('urbanCouponRefresh').hidden=true;status.textContent='Получаем QR…';
 try{
  const result=await profileRequest('/api/communities/'+encodeURIComponent(o.id)+'/coupon','POST',{kind});
  if(epoch!==placeCouponEpoch||$('urbanCouponOverlay').hidden||communityObject?.id!==o.id)return;
  const qr=qrcode(0,'M');qr.addData(location.origin+'/api/coupons/verify/'+result.token);qr.make();
  const n=qr.getModuleCount(),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 '+(n+8)+' '+(n+8));svg.setAttribute('role','img');svg.setAttribute('aria-label','QR-код скидки');svg.setAttribute('shape-rendering','crispEdges');
  const bg=document.createElementNS(ns,'rect');bg.setAttribute('width',String(n+8));bg.setAttribute('height',String(n+8));bg.setAttribute('fill','#fff');svg.append(bg);
  let d='';for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))d+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';const path=document.createElementNS(ns,'path');path.setAttribute('d',d);path.setAttribute('fill','#000');svg.append(path);box.append(svg);
  status.textContent='Покажи QR сотруднику. Действует 5 минут.';
  placeCouponTimer=setTimeout(()=>{if(epoch!==placeCouponEpoch)return;box.replaceChildren();status.textContent='Срок действия QR истёк.';$('urbanCouponRefresh').hidden=false;},Math.max(0,Date.parse(result.expiresAt)-Date.now()));
 }catch(e){if(epoch===placeCouponEpoch){status.textContent=e.message;$('urbanCouponRefresh').hidden=false;}}
}
function openPlaceCoupon(kind='regular'){
 const o=communityObject;if(!o)return;if(!placeDiscount(kind)){$('communityAR').click();return;}
 closePlaceCoupon();placeCouponKind=kind;$('urbanCouponHeading').textContent='Скидка −'+placeDiscount(kind)+'%';$('urbanCouponPlace').textContent=o.title;$('urbanCouponOverlay').hidden=false;
 if(!myUser||myUser.guest){$('urbanCouponStatus').textContent=kind==='student'?'Войди и подтверди студенческую привилегию в профиле.':'Войди и подпишись на место, чтобы получить скидку.';return;}
 if(kind==='regular'&&!communityData?.mine?.following){$('urbanCouponStatus').textContent='Подпишись на место, чтобы получить скидку.';return;}
 requestPlaceCoupon();
}
$('urbanPlacePools').onclick=()=>{if(!myUser){openProfile();return;}$('communityCircleBlock').scrollIntoView({behavior:'smooth',block:'start'});};
$('urbanPlaceBonus').onclick=()=>openPlaceCoupon(placeDiscount()?'regular':placeDiscount('student')?'student':'regular');$('urbanPlaceCoupon').onclick=()=>openPlaceCoupon('regular');$('urbanStudentCoupon').onclick=()=>openPlaceCoupon('student');$('urbanCouponClose').onclick=closePlaceCoupon;$('urbanCouponRefresh').onclick=requestPlaceCoupon;$('urbanCouponAR').onclick=()=>{closePlaceCoupon();$('communityAR').click();};


