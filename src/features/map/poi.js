// Normal city places are vector symbols, not thousands of HTML markers.
let poiReady=false,poiRows=[],poiById=new Map(),poiBbox=null,poiRetryTimer=null,poiRetry=0,basePoiLayers=[],poiSelectedId='';
const poiLayerIds=['geoar-poi-main','geoar-poi-near','geoar-poi-detail'];
const poiCategories={transport:['Транспорт','🚌','#5079d0'],food:['Общепит','☕','#a86a46'],shop:['Магазины','🛍','#579ace'],health:['Здоровье','✚','#bd6472'],education:['Образование','🎓','#627ca3'],tourism:['Туризм','📷','#8a7355'],history:['История','🏛','#8a7355'],leisure:['Досуг','🌳','#76a544'],finance:['Финансы','₽','#668f83'],service:['Услуги','•','#829086']};
function poiTier(p){
 if(['mall','station','bus_station','university','hospital','museum','stadium'].includes(p.subtype))return 0;
 if(['supermarket','bus_stop','platform','pharmacy','park','hotel','attraction'].includes(p.subtype)||['history','tourism'].includes(p.category))return 1;
 return 2;
}
const poiMinZoom=[14.2,15.2,16.3];
function poiRank(p){return ({mall:1,station:2,bus_station:3,university:4,hospital:5,museum:6,stadium:7,supermarket:10,bus_stop:11,platform:12,pharmacy:13,park:14,hotel:15,attraction:16,restaurant:20,cafe:21,fast_food:22,convenience:25})[p.subtype]||30;}
function nativePoiMinZoom(l){
 if(/transit|transport/.test(l.id))return 15.2;
 if(/r20|minor/.test(l.id))return 16.3;
 if(/r7/.test(l.id))return 15.2;
 return 14.2;
}
function tuneCityBasemap(){
 const style=cityMap.getStyle(),layers=style.layers||[];
 // A quieter conventional street map: soft roads, neutral buildings, readable street labels.
 for(const l of layers){
  try{
   const source=l['source-layer'],id=l.id;
   if(source==='building'&&l.type==='fill'){
    cityMap.setPaintProperty(id,'fill-color','#dedbd7');
    cityMap.setPaintProperty(id,'fill-outline-color','#d2cfcb');
   }
   if(source==='water'&&l.type==='fill')cityMap.setPaintProperty(id,'fill-color','#92cbdc');
   if(l.type==='background')cityMap.setPaintProperty(id,'background-color','#eeebe4');
   if(l.type==='fill'&&(source==='park'||/^(park|landuse_park)/.test(id)))cityMap.setPaintProperty(id,'fill-color','#c6dfbd');
   if(source==='transportation'&&l.type==='line'&&/^(road|bridge|tunnel)_/.test(id)&&!/rail|transit|path|pedestrian|track|ferry|motorway|trunk/.test(id)){
    const major=/primary|secondary|tertiary/.test(id);
    cityMap.setPaintProperty(id,'line-color',/casing/.test(id)?(major?'#d9c9ae':'#dedad3'):(major?'#fff0cc':'#fffdf9'));
   }
   if(l.type==='symbol'&&source==='transportation_name'&&(/shield|road.*ref|highway.*ref/.test(id)||JSON.stringify(l.layout?.['icon-image']||'').includes('ref_length'))){
    cityMap.setLayoutProperty(id,'text-field',['to-string',['coalesce',['get','ref'],'']]);
    cityMap.setPaintProperty(id,'icon-opacity',0);
    cityMap.setLayoutProperty(id,'icon-optional',true);
    cityMap.setLayoutProperty(id,'text-size',12);
    cityMap.setPaintProperty(id,'text-color','#75634b');
    cityMap.setPaintProperty(id,'text-halo-color','#fff7e6');
    cityMap.setPaintProperty(id,'text-halo-width',.9);
   }else if(l.type==='symbol'&&['transportation_name','place','water_name','poi'].includes(source)&&l.layout?.['text-field']){
    cityMap.setLayoutProperty(id,'text-field',['coalesce',['get','name:ru'],['get','name'],['get','name:nonlatin'],['get','name:latin'],['get','name_en'],'']);
    if(source==='poi'){cityMap.setPaintProperty(id,'icon-opacity',['interpolate',['linear'],['zoom'],13,0,15,.22,17,.65]);cityMap.setPaintProperty(id,'text-opacity',['interpolate',['linear'],['zoom'],13,0,15,.24,17,.7]);}
    if(source==='transportation_name'){cityMap.setPaintProperty(id,'text-color','#817c79');cityMap.setPaintProperty(id,'text-opacity',['interpolate',['linear'],['zoom'],12,.45,15,.75,17,.95]);}
   }
  }catch(e){console.warn('Map style layer '+l.id,e.message);}
 }
 // Use the tile provider's housenumber source-layer, not guessed addresses.
 const addressLayers=layers.filter(l=>l.type==='symbol'&&l['source-layer']==='housenumber');
 if(addressLayers.length){
  for(const l of addressLayers){
   cityMap.setLayoutProperty(l.id,'visibility','visible');
   cityMap.setLayerZoomRange(l.id,16.5,24);
   cityMap.setLayoutProperty(l.id,'text-field',['to-string',['get','housenumber']]);
   cityMap.setLayoutProperty(l.id,'text-size',['interpolate',['linear'],['zoom'],16.5,10,19,12]);
   cityMap.setLayoutProperty(l.id,'text-allow-overlap',false);
   cityMap.setPaintProperty(l.id,'text-color','#73736e');
   cityMap.setPaintProperty(l.id,'text-halo-color','#f8f8f4');
   cityMap.setPaintProperty(l.id,'text-halo-width',.7);
  }
 }else{
  const vector=layers.find(l=>l['source-layer']==='building'&&style.sources?.[l.source]?.type==='vector')?.source;
  if(vector)cityMap.addLayer({id:'geoar-house-numbers',type:'symbol',source:vector,'source-layer':'housenumber',minzoom:16.5,filter:['has','housenumber'],layout:{
   'text-field':['to-string',['get','housenumber']],'text-font':['Noto Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],16.5,10,19,12],
   'text-allow-overlap':false,'text-padding':2
  },paint:{'text-color':'#73736e','text-halo-color':'#f8f8f4','text-halo-width':.7}});
 }
}
function poiMatches(p,layer=mapLayer){
 if(layer==='all'||layer==='places')return true;
 if(layer==='business')return ['food','shop','finance','service','health'].includes(p.category);
 return layer===p.category;
}
function poiObject(p){
 const label=poiCategories[p.category]?.[0]||'Место';
 return {id:'osm:'+p._id,osmRef:p._id,kind:'poi',title:p.title,tag:label+' · OSM',category:p.category,subtype:p.subtype,coords:[p.lon,p.lat],description:'Обычное место города · OpenStreetMap',address:p.address||'',hours:p.hours||'',phone:p.phone||'',website:p.website||'',sourceUrl:'https://www.openstreetmap.org/'+p._id,ar:false};
}
function tileCategory(props){
 const c=String(props.class||''),sub=String(props.subclass||'');
 if(/bus|railway|rail|station|tram|transport/.test(c+' '+sub))return 'transport';
 if(/restaurant|cafe|fast_food|bar|pub|food/.test(c+' '+sub))return 'food';
 if(/shop|mall|supermarket|convenience|clothes/.test(c+' '+sub))return 'shop';
 if(/pharmacy|hospital|clinic|doctor|dentist/.test(c+' '+sub))return 'health';
 if(/school|college|university|library|kindergarten/.test(c+' '+sub))return 'education';
 if(/museum|hotel|attraction|tourism|zoo/.test(c+' '+sub))return 'tourism';
 if(/monument|historic|memorial|castle/.test(c+' '+sub))return 'history';
 if(/park|sport|leisure|playground/.test(c+' '+sub))return 'leisure';
 if(/bank|atm/.test(c+' '+sub))return 'finance';
 return 'service';
}
function tilePoiObject(f){
 const p=f.properties||{},category=tileCategory(p),q=f.geometry?.coordinates;
 if(f.geometry?.type!=='Point'||!Number.isFinite(q?.[0])||!Number.isFinite(q?.[1]))return null;
 const title=String(p['name:ru']||p.name||p.name_en||poiCategories[category]?.[0]||'Место');
 const nearby=poiRows.find(o=>o.title===title&&Math.abs(o.lat-q[1])<.0005&&Math.abs(o.lon-q[0])<.0008);
 if(nearby)return poiObject(nearby);
 return {id:'tile:'+title+':'+q.join(','),kind:'poi',title,tag:(poiCategories[category]?.[0]||'Место')+' · OSM',category,coords:q,description:'Обычное место города · OpenStreetMap',sourceUrl:'https://www.openstreetmap.org/?mlat='+q[1]+'&mlon='+q[0]+'#map=18/'+q[1]+'/'+q[0],ar:false};
}
function installPoiLayers(){
 basePoiLayers=(cityMap.getStyle().layers||[]).filter(l=>l.type==='symbol'&&(l['source-layer']==='poi'||/poi|shop|amenity/.test(l.id))).map(l=>({id:l.id,filter:cityMap.getFilter(l.id),visible:l.layout?.visibility!=='none'}));
 for(const l of basePoiLayers){
  const original=cityMap.getLayer(l.id);
  cityMap.setLayerZoomRange(l.id,Math.max(original.minzoom||0,nativePoiMinZoom(l)),original.maxzoom||24);
  cityMap.setLayoutProperty(l.id,'icon-allow-overlap',false);
  cityMap.setLayoutProperty(l.id,'text-allow-overlap',false);
  cityMap.setLayoutProperty(l.id,'icon-padding',7);
  cityMap.setLayoutProperty(l.id,'text-padding',3);
  cityMap.setLayoutProperty(l.id,'icon-size',.76);
  if(original.layout?.['text-field']){
   cityMap.setLayoutProperty(l.id,'text-field',['coalesce',['get','name:ru'],['get','name'],['get','name:nonlatin'],['get','name:latin'],['get','name_en'],'']);
   cityMap.setLayoutProperty(l.id,'text-optional',false);
   cityMap.setLayoutProperty(l.id,'icon-optional',false);
   cityMap.setLayoutProperty(l.id,'text-size',10);
  }
  cityMap.setPaintProperty(l.id,'icon-opacity',.76);
  cityMap.setPaintProperty(l.id,'text-opacity',.8);
 }
 for(const [category,info] of Object.entries(poiCategories)){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=44;const ctx=canvas.getContext('2d');
  ctx.beginPath();ctx.arc(22,22,19,0,Math.PI*2);ctx.fillStyle=info[2];ctx.fill();
  ctx.strokeStyle='#fff';ctx.fillStyle='#fff';ctx.lineWidth=2.8;ctx.lineCap='round';ctx.lineJoin='round';
  const line=(points)=>{ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();};
  const dot=(x,y,r)=>{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
  if(category==='shop'){line([[10,14],[14,14],[18,26],[29,26],[33,17],[16,17]]);dot(19,31,2);dot(28,31,2);}
  else if(category==='transport'){ctx.strokeRect(12,13,20,16);line([[12,21],[32,21],[22,21],[22,13]]);dot(16,31,2);dot(28,31,2);}
  else if(category==='food'){ctx.strokeRect(13,15,14,13);ctx.beginPath();ctx.arc(28,20,4,-Math.PI/2,Math.PI/2);ctx.stroke();line([[12,31],[30,31]]);}
  else if(category==='health'){line([[22,12],[22,32]]);line([[12,22],[32,22]]);}
  else if(category==='leisure'){line([[22,29],[22,34]]);ctx.beginPath();ctx.arc(22,20,9,0,Math.PI*2);ctx.fill();}
  else if(category==='education'){line([[10,18],[22,12],[34,18],[22,24],[10,18]]);line([[15,22],[15,28],[22,32],[29,28],[29,22]]);}
  else if(category==='finance'){ctx.font='bold 22px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('₽',22,23);}
  else if(category==='history'){line([[10,17],[22,10],[34,17],[10,17]]);line([[14,21],[14,30],[30,30],[30,21]]);line([[22,21],[22,30]]);}
  else if(category==='tourism'){ctx.strokeRect(12,15,20,15);ctx.beginPath();ctx.arc(22,22,4,0,Math.PI*2);ctx.stroke();}
  else {dot(22,17,3);line([[22,23],[22,31]]);}
  cityMap.addImage('city-poi-'+category,ctx.getImageData(0,0,44,44),{pixelRatio:2});
 }
 cityMap.addSource('geoar-pois',{type:'geojson',data:{type:'FeatureCollection',features:[]},attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL'});
 const symbolLayer=(id,tier,minzoom)=>({id,type:'symbol',source:'geoar-pois',minzoom,filter:['==',['get','tier'],tier],layout:{
  'icon-image':['concat','city-poi-',['get','category']],
  'icon-size':['interpolate',['linear'],['zoom'],14.2,.62,17,.77,19,.9],
  'symbol-sort-key':['get','rank'],'icon-allow-overlap':false,'text-allow-overlap':false,'text-optional':false,'icon-optional':false,'icon-padding':7,
  'text-field':['get','title'],
  'text-font':['Noto Sans Regular'],'text-size':10,'text-anchor':'top','text-offset':[0,.95],'text-max-width':11,'text-padding':3
 },paint:{'icon-opacity':.88,'text-color':['match',['get','category'],'shop','#4489b8','transport','#5079b6','leisure','#60883d','food','#9c6846','#68776c'],'text-halo-color':'#fff','text-halo-width':1.2}});
 for(const [i,z] of poiMinZoom.entries())cityMap.addLayer(symbolLayer(poiLayerIds[i],i,z));
 updatePoiLayers();loadPoiCatalog();
}
function updatePoiSelection(){poiSelectedId=mapSelected?.kind==='poi'?mapSelected.osmRef||'':'';updatePoiLayers();}
function updatePoiLayers(){
 if(!cityMap||mapLeaving||!cityMap.getSource('geoar-pois'))return;
 const ordinary=['all','places','business','transport','history','tourism'].includes(mapLayer);
 const center=cityMap.getCenter(),inside=poiBbox&&center.lat>=poiBbox[0]&&center.lat<=poiBbox[2]&&center.lng>=poiBbox[1]&&center.lng<=poiBbox[3];
 const custom=poiReady&&inside&&cityMap.getZoom()>=12;
 for(const layer of basePoiLayers){
  const show=ordinary&&!custom&&layer.visible;
  cityMap.setLayoutProperty(layer.id,'visibility',show?'visible':'none');
  if(show&&['business','transport','history','tourism'].includes(mapLayer)){
   const values=mapLayer==='transport'?['bus','rail','railway','bus_stop','station','bus_station','tram_stop','transport']:mapLayer==='business'?['shop','food','cafe','restaurant','fast_food','bar','bank','atm','pharmacy','supermarket']:mapLayer==='history'?['historic','monument','memorial','castle']:['tourism','museum','hotel','attraction'];
   const expr=['any',['in',['get','class'],['literal',values]],['in',['get','subclass'],['literal',values]]];
   cityMap.setFilter(layer.id,layer.filter?['all',layer.filter,expr]:expr);
  }else if(show)cityMap.setFilter(layer.id,layer.filter||null);
 }
 const cats=Object.keys(poiCategories).filter(category=>poiMatches({category}));
 poiLayerIds.forEach((id,i)=>{
  cityMap.setLayoutProperty(id,'visibility',ordinary&&custom?'visible':'none');
  cityMap.setFilter(id,['all',['==',['get','tier'],i],['in',['get','category'],['literal',cats]],['!=',['get','id'],poiSelectedId]]);
 });
}
function syncPoiSource(){
 const source=cityMap?.getSource('geoar-pois');if(!source)return;
 const active=new Set(serverObjects.map(o=>o.osmRef).filter(Boolean));
 const churchill=serverObjects.find(o=>o.type==='business'&&/^(?:черчилль?|churchill|cherchill)(?:[\s-]+(?:бар|гастробар|bar))?$/i.test(o.title));
 const arcade=serverObjects.find(o=>o.id==='68000000000000000000001a');const duplicateArcade=p=>!!arcade&&['history','tourism'].includes(p.category)&&/^(?:ярославово\s+дворище|аркада\s+гостиного\s+двора)$/iu.test(p.title)&&mapGpsDistance(arcade.coords,[p.lon,p.lat])<450;
 const duplicatesChurchill=p=>!!churchill&&p.category==='food'&&/^(?:черчилль?|churchill|cherchill)(?:[\s-]+(?:бар|гастробар|bar))?$/i.test(p.title)&&mapGpsDistance(churchill.coords,[p.lon,p.lat])<150;
 source.setData({type:'FeatureCollection',features:poiRows.filter(p=>!active.has(p._id)&&!duplicatesChurchill(p)&&!duplicateArcade(p)).map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{id:p._id,title:p.title,category:p.category,tier:poiTier(p),rank:poiRank(p)}}))});
 updatePoiLayers();
}
async function loadPoiCatalog(){
 if(mapLeaving)return;
 try{
 const res=await fetch('./api/places',{cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(15000):undefined});if(!res.ok)throw Error('POI '+res.status);
 const data=await res.json();if(!data.ready||!Array.isArray(data.places)||!data.places.length)throw Error('Import pending');
 poiRows=data.places.filter(p=>typeof p._id==='string'&&typeof p.title==='string'&&poiCategories[p.category]&&Number.isFinite(p.lat)&&Number.isFinite(p.lon));
 poiById=new Map(poiRows.map(p=>[p._id,p]));poiBbox=data.bbox;poiReady=poiRows.length>0;
 if(!mapLeaving&&cityMap){syncPoiSource();if(!mapSelected&&!mapGps.fix)mapNotice(mapDefaultNotice());}
 }catch(e){if(!mapLeaving&&poiRetry++<10)poiRetryTimer=setTimeout(loadPoiCatalog,30000);}
}
function pickCityPoi(e){
 const layers=[...poiLayerIds,...basePoiLayers.map(l=>l.id)].filter(id=>cityMap.getLayer(id)&&cityMap.getLayoutProperty(id,'visibility')!=='none');
 if(!layers.length)return null;
 const p=e.point,features=cityMap.queryRenderedFeatures([[p.x-8,p.y-8],[p.x+8,p.y+8]],{layers});
 for(const f of features){
  const o=f.source==='geoar-pois'?(poiById.has(f.properties.id)?poiObject(poiById.get(f.properties.id)):null):tilePoiObject(f);
  if(o&&poiMatches(o))return o;
 }
 return null;
}
