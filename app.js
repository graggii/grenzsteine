'use strict';
const $ = s => document.querySelector(s);
const KZ = {0:'keine nähere Angabe',9:'Grenzstein, behauen oder geformt',10:'Grenzstein, unbehauen',131:'Kreuz im Fels, Randstein o. Ä.',132:'Marke',133:'Marke aus Kunststoff',134:'Marke aus Metall',135:'Eisenrohr',136:'Nagel',137:'Bolzen',138:'Hausecke',139:'Mauerecke',140:'Zaunsäule',141:'Bordsteinkante'};
const IND = {E:'Grundsteuerkataster (Grenze nicht verbindlich)',G:'Grenzkataster (Grenze verbindlich)',R:'Grenzkataster, Berichtigung läuft',T:'aus lokalem Plan umgerechnet',V:'verhandelter Punkt'};
const STATUS = {found:'Gefunden',unsure:'Unsicher',missing:'Nicht gefunden'};
const MARKED = [24,124,224], INDIRECT = [25,225];
const SAMPLE_SECONDS = 20, MAX_ACC = 100; // schlechter als 100 m: nur ungefährer Standort, Aufnahme sinnlos
const LAENDER = {1:'Burgenland',2:'Kärnten',3:'Niederösterreich',4:'Oberösterreich',5:'Salzburg',6:'Steiermark',7:'Tirol',8:'Vorarlberg',9:'Wien'}; // erste Ziffer der Gemeindekennziffer
const KIND = {firma:'Firma',privat:'Privat'};
const nf = (n,d=0) => n.toLocaleString('de-AT',{minimumFractionDigits:d,maximumFractionDigits:d});
const meters = m => m < 10 ? nf(m,1)+' m' : m < 1000 ? nf(m)+' m' : nf(m/1000,1)+' km';

// DOM-Helfer: Text wird nie als HTML eingefügt.
function el(tag, props={}, ...kids){
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(props)) k.startsWith('on') ? e.addEventListener(k.slice(2),v) : k in e ? e[k]=v : e.setAttribute(k,v);
  e.append(...kids.flat().filter(k => k!=null && k!==false)); return e;
}
let toastTimer;
function toast(t){ $('#toast').textContent=t; clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('#toast').textContent='',5000); }

/* ---------- Speicher (nur auf diesem Gerät) ---------- */
const dbReady = new Promise((ok,no)=>{ const r=indexedDB.open('grenzsteine',2);
  r.onupgradeneeded=()=>{ for(const n of ['points','projects']) if(!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n,{keyPath:'id'}); };
  r.onblocked=()=>toast('Bitte die App in anderen Tabs schließen.');
  r.onsuccess=()=>{ r.result.onversionchange=()=>r.result.close(); ok(r.result); }; r.onerror=()=>no(r.error); });
async function store(mode, fn, name='points'){ const db=await dbReady; return new Promise((ok,no)=>{ const t=db.transaction(name,mode), r=fn(t.objectStore(name));
  t.oncomplete=()=>ok(r?.result); t.onerror=t.onabort=()=>no(t.error); }); }
let points = [], projects = [];
async function reload(){
  points=(await store('readonly',s=>s.getAll())).sort((a,b)=>b.time.localeCompare(a.time));
  projects=(await store('readonly',s=>s.getAll(),'projects')).sort((a,b)=>a.name.localeCompare(b.name,'de'));
  drawSaved(); drawParcels(); }
const active = () => projects.find(p=>p.id===localStorage.project);
const anz = n => `${n} ${n===1?'Aufnahme':'Aufnahmen'}`;
const uid = () => Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const pkey = o => o.kg+'/'+o.gnr;
const pointsOf = pr => pr ? points.filter(p=>p.projectId===pr.id) : points;
const kindOf = p => projects.find(x=>x.id===p.projectId)?.parcels.find(x=>p.parcel&&pkey(x)===pkey(p.parcel))?.kind;
async function saveProject(pr){ await store('readwrite',s=>s.put(pr),'projects'); await reload(); }

/* ---------- Karte ---------- */
const bm = (layer,ext) => [`https://mapsneu.wien.gv.at/basemap/${layer}/normal/google3857/{z}/{y}/{x}.${ext}`];
let start = {center:[13.05,47.6],zoom:8.5};
try { start = JSON.parse(localStorage.view) || start; } catch {}
const font = ['Roboto Regular'], empty = {type:'FeatureCollection',features:[]};
const isMarked = ['in',['get','typ'],['literal',MARKED]], isIndirect = ['in',['get','typ'],['literal',INDIRECT]];
const map = new maplibregl.Map({ container:'map', ...start, maxZoom:21, attributionControl:{compact:true}, dragRotate:false, pitchWithRotate:false,
  style:{ version:8, glyphs:'https://kataster.bev.gv.at/styles/fonts/{fontstack}/{range}.pbf',
    sources:{
      ortho:{type:'raster',tiles:bm('bmaporthofoto30cm','jpeg'),tileSize:256,maxzoom:19,attribution:'Grundkarte: <a href="https://basemap.at">basemap.at</a>'},
      plan:{type:'raster',tiles:bm('geolandbasemap','png'),tileSize:256,maxzoom:19,attribution:'Grundkarte: <a href="https://basemap.at">basemap.at</a>'},
      kataster:{type:'vector',tiles:['https://kataster.bev.gv.at/tiles/kataster/{z}/{x}/{y}.pbf'],maxzoom:16,attribution:'Kataster: © <a href="https://www.bev.gv.at">BEV</a>, <a href="https://creativecommons.org/licenses/by/4.0/deed.de">CC BY 4.0</a>'},
      symbole:{type:'vector',tiles:['https://kataster.bev.gv.at/tiles/symbole/{z}/{x}/{y}.pbf'],minzoom:13,maxzoom:16},
      acc:{type:'geojson',data:empty}, line:{type:'geojson',data:empty}, saved:{type:'geojson',data:empty} },
    layers:[
      {id:'ortho',type:'raster',source:'ortho'},
      {id:'plan',type:'raster',source:'plan',layout:{visibility:'none'}},
      {id:'gst-hit',type:'fill',source:'kataster','source-layer':'gst',minzoom:14,paint:{'fill-color':'#000','fill-opacity':0}},
      {id:'firma',type:'fill',source:'kataster','source-layer':'gst',minzoom:13,filter:['boolean',false],paint:{'fill-color':'#00c2e0','fill-opacity':.38}},
      {id:'privat',type:'fill',source:'kataster','source-layer':'gst',minzoom:13,filter:['boolean',false],paint:{'fill-color':'#f0439c','fill-opacity':.38}},
      {id:'gst-case',type:'line',source:'kataster','source-layer':'gst',minzoom:14,paint:{'line-color':'#000','line-opacity':.55,'line-width':['interpolate',['linear'],['zoom'],14,1.5,19,5]}},
      {id:'gst',type:'line',source:'kataster','source-layer':'gst',minzoom:14,paint:{'line-color':'#ffe34d','line-width':['interpolate',['linear'],['zoom'],14,.6,19,2.2]}},
      {id:'sel',type:'line',source:'kataster','source-layer':'gst',minzoom:13,filter:['boolean',false],paint:{'line-color':'#fff','line-width':5}},
      {id:'gnr',type:'symbol',source:'kataster','source-layer':'gnr',minzoom:16,layout:{'text-field':['get','gnr'],'text-size':14,'text-font':font},paint:{'text-color':'#fff','text-halo-color':'#000','text-halo-width':1.5}},
      {id:'kg',type:'symbol',source:'kataster','source-layer':'kgp',minzoom:11,maxzoom:15,layout:{'text-field':['concat',['get','kg'],'\n',['get','kg_nr']],'text-size':13,'text-font':font},paint:{'text-color':'#fff','text-halo-color':'#000','text-halo-width':1.5}},
      {id:'acc',type:'fill',source:'acc',paint:{'fill-color':'#1769e0','fill-opacity':.18,'fill-outline-color':'#1769e0'}},
      {id:'line',type:'line',source:'line',paint:{'line-color':'#1769e0','line-width':4,'line-dasharray':[2,1.5]}},
      {id:'gp',type:'circle',source:'symbole','source-layer':'gp',minzoom:16,paint:{
        'circle-radius':['interpolate',['linear'],['zoom'],16,['case',isMarked,3,2],19,['case',isMarked,8,6]],
        'circle-color':['case',isMarked,'#ff8a1f','#fff'],'circle-stroke-width':['interpolate',['linear'],['zoom'],16,1,19,2.5],
        'circle-stroke-color':['case',isMarked,'#000',isIndirect,'#ff8a1f','#444']}},
      {id:'saved',type:'circle',source:'saved',paint:{'circle-radius':9,'circle-color':['match',['get','status'],'found','#12805c','missing','#c22f2f','#7a4fd0'],'circle-stroke-color':'#fff','circle-stroke-width':3}}
    ] } });
window.map = map;
const mapReady = new Promise(r=>map.on('load',r));
function setSrc(id,features){ mapReady.then(()=>map.getSource(id).setData({type:'FeatureCollection',features})); }
const pt = (c,properties={}) => ({type:'Feature',properties,geometry:{type:'Point',coordinates:c}});
function drawSaved(){ setSrc('saved',points.filter(p=>p.pos||p.target).map(p=>pt(p.pos?[p.pos.lng,p.pos.lat]:p.target.at,{id:p.id,status:p.status}))); }
const inParcels = keys => ['in',['concat',['get','kg'],'/',['get','gnr']],['literal',keys]];
function drawParcels(){ const ps=active()?.parcels||[]; mapReady.then(()=>{ for(const k in KIND) map.setFilter(k,inParcels(ps.filter(p=>p.kind===k).map(pkey))); }); }
function kgInfo(kg){ const f=map.querySourceFeatures('kataster',{sourceLayer:'kg',filter:['==',['get','kg_nr'],kg]})[0]; return {kgName:f?.properties.kg||'',land:LAENDER[String(f?.properties.gkz||'')[0]]||''}; }
function hint(){ $('#hint').textContent = me&&me.acc>MAX_ACC ? `Standort nur ungefähr (±${nf(me.acc)} m). In den Handy-Einstellungen für den Browser „Genauer Standort“ einschalten.` : map.getZoom()<16 ? 'Näher zoomen, um Grenzpunkte zu sehen' : ''; }
map.on('zoom',hint);
map.on('moveend',()=>{ const c=map.getCenter(); localStorage.view=JSON.stringify({center:[c.lng,c.lat],zoom:map.getZoom()}); if(view==='home') tick(); });
map.on('idle',()=>{ if(view==='home') tick(); });
map.on('dragstart',()=>{ follow=false; gpsLabel(); });
let errShown=0;
map.on('error',e=>{ console.warn(e.error); if(Date.now()-errShown>30000){ errShown=Date.now(); toast(navigator.onLine?'Einige Kartendaten konnten nicht geladen werden.':'Offline: Es sind nur bereits angesehene Kartenteile sichtbar.'); } });
map.on('click',e=>{
  if(view==='record') return;
  const box=[[e.point.x-18,e.point.y-18],[e.point.x+18,e.point.y+18]];
  const near=f=>{ const q=map.project(f.geometry.coordinates); return (q.x-e.point.x)**2+(q.y-e.point.y)**2; };
  const hit=l=>map.queryRenderedFeatures(box,{layers:[l]}).sort((a,b)=>near(a)-near(b))[0];
  const s=hit('saved'); if(s) return showSaved(points.find(p=>p.id===s.properties.id));
  const g=hit('gp'); if(g) return showTarget(toTarget(g));
  const f=map.queryRenderedFeatures(e.point,{layers:['gst-hit']})[0]; if(f) return showParcel({kg:f.properties.kg,gnr:f.properties.gnr,rstatus:f.properties.rstatus,at:[e.lngLat.lng,e.lngLat.lat]});
  if(view!=='home') showHome();
});
function toTarget(f){ const p=f.properties; return {at:f.geometry.coordinates.slice(0,2),pnr:p.pnr||'',kg:p.kg||'',typ:+p.typ,kz:p.kznatur==null?'':String(p.kznatur),ind:p.ind||'',rw:p.rw,hw:p.hw}; }
const markText = t => MARKED.includes(t.typ) ? (KZ[t.kz]&&t.kz!=='0'?KZ[t.kz]:'gekennzeichnet, Art nicht angegeben') : INDIRECT.includes(t.typ) ? 'nur indirekt gekennzeichnet' : 'keine Kennzeichnung eingetragen';
const title = t => t ? 'Grenzpunkt '+(t.pnr||'ohne Nummer') : 'Freier Punkt';

$('#base').onclick=()=>{ const plan=map.getLayoutProperty('plan','visibility')==='none';
  map.setLayoutProperty('plan','visibility',plan?'visible':'none'); map.setLayoutProperty('ortho','visibility',plan?'none':'visible'); $('#base').textContent=plan?'Luftbild':'Karte'; };

/* ---------- Standort und Kompass ---------- */
let me=null, watch=null, follow=false, heading=null, sampling=null;
const dot=new maplibregl.Marker({element:el('div',{className:'me'})});
function gpsLabel(){ $('#gps').textContent = watch==null ? 'Standort einschalten' : !me ? 'Suche GPS …' : `±${nf(me.acc)} m`+(follow?'':' · zentrieren'); }
$('#gps').onclick=()=>{
  startCompass();
  if(!navigator.geolocation) return toast('Dieser Browser liefert keinen Standort.');
  follow=true;
  if(watch==null) watch=navigator.geolocation.watchPosition(onPos,onPosError,{enableHighAccuracy:true,maximumAge:0,timeout:30000});
  else if(me) center();
  gpsLabel();
};
function center(){ map.easeTo({center:[me.lng,me.lat],zoom:Math.max(map.getZoom(),18)}); }
function onPos(p){
  const first=!me, c=p.coords; me={lng:c.longitude,lat:c.latitude,acc:c.accuracy,time:Date.now()};
  if(sampling) sampling.push(me);
  dot.setLngLat([me.lng,me.lat]); if(first) dot.addTo(map);
  setSrc('acc',[circle(me)]);
  if(follow) first ? center() : map.easeTo({center:[me.lng,me.lat]});
  gpsLabel(); hint(); tick();
}
function onPosError(e){
  if(e.code===1){ navigator.geolocation.clearWatch(watch); watch=null; me=null; dot.remove(); setSrc('acc',[]); toast('Standort ist gesperrt. Bitte in den Browser-Einstellungen für diese Seite erlauben.'); }
  else toast('Kein GPS-Signal. Im Freien kurz warten.');
  gpsLabel(); hint(); tick();
}
function circle({lng,lat,acc}){ const ring=[]; for(let i=0;i<=48;i++){ const a=i/48*2*Math.PI; ring.push([lng+acc*Math.cos(a)/(111320*Math.cos(lat*Math.PI/180)),lat+acc*Math.sin(a)/111320]); } return {type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[ring]}}; }
const dist=(a,b)=>new maplibregl.LngLat(...a).distanceTo(new maplibregl.LngLat(...b));
function bearing(a,b){ const r=Math.PI/180,d=(b[0]-a[0])*r; return (Math.atan2(Math.sin(d)*Math.cos(b[1]*r),Math.cos(a[1]*r)*Math.sin(b[1]*r)-Math.sin(a[1]*r)*Math.cos(b[1]*r)*Math.cos(d))/r+360)%360; }
let compassOn=false;
async function startCompass(){
  if(compassOn||typeof DeviceOrientationEvent==='undefined') return;
  try{ if(DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission()!=='granted') return; }catch{ return; }
  compassOn=true;
  const f=e=>{ const h=e.webkitCompassHeading ?? (e.absolute&&e.alpha!=null?360-e.alpha:null); if(h==null) return;
    heading=(h+(screen.orientation?.angle||0))%360; if(view==='target') guide(); };
  addEventListener('ondeviceorientationabsolute' in window?'deviceorientationabsolute':'deviceorientation',f);
}

/* ---------- Ansichten ---------- */
let view='home', target=null, leave=null;
function show(v,...kids){ leave?.(); leave=null; view=v; const s=$('#sheet'); s.replaceChildren(...kids.flat().filter(Boolean)); s.scrollTop=0; if(v!=='target') setSrc('line',[]); if(v!=='parcel') mapReady.then(()=>map.setFilter('sel',['boolean',false])); requestAnimationFrame(()=>map.resize()); tick(); }
const btn=(text,onclick,cls='')=>el('button',{type:'button',className:cls,onclick},text);
const facts=o=>el('dl',{},Object.entries(o).filter(([,v])=>v).flatMap(([k,v])=>[el('dt',{},k),el('dd',{},v)]));
function tick(){ if(view==='home') homeText(); if(view==='target') guide(); }

let nearest=null;
const key=c=>c[0].toFixed(5)+'/'+c[1].toFixed(5); // rund 1 m, auch für Punkte ohne Nummer eindeutig genug
function showHome(){ target=null; const pr=active(); show('home', el('h1',{id:'h'}), el('p',{id:'sub'}),
  btn(pr?`Projekt: ${pr.name}`:'Projekte',()=>pr?showProject(pr):showProjects(),'wide'),
  el('div',{className:'row'}, btn('Freier Punkt',()=>showRecord(null)), btn(`Aufnahmen (${pointsOf(pr).length})`,()=>showList())),
  el('div',{className:'row',id:'go',hidden:true}, btn('Hinführen',()=>nearest&&showTarget(nearest),'primary'))); }
function homeText(){
  nearest=null;
  if(me && map.getZoom()>=16 && map.isStyleLoaded()){
    const done=new Set(points.filter(p=>p.target).map(p=>key(p.target.at)));
    let best=Infinity;
    for(const f of map.querySourceFeatures('symbole',{sourceLayer:'gp',filter:isMarked})){
      if(done.has(key(f.geometry.coordinates))) continue;
      const d=dist([me.lng,me.lat],f.geometry.coordinates); if(d<best){best=d;nearest=toTarget(f);} }
    if(nearest) nearest.d=best;
  }
  $('#go').hidden=!nearest;
  $('#h').textContent = nearest ? `Nächster gekennzeichneter Punkt: ${meters(nearest.d)}` : 'Grenzpunkt antippen';
  $('#sub').textContent = nearest ? markText(nearest) : 'Orange Punkte sind laut Kataster in der Natur gekennzeichnet, weiße nicht.';
}
const ARROW='<svg viewBox="0 0 60 60" aria-hidden="true"><path fill="currentColor" d="M30 4 50 54 30 43 10 54z"/></svg>';
function showTarget(t){ target=t;
  const g=el('div',{className:'guide',id:'guide'}); g.innerHTML=ARROW; g.append(el('div',{},el('div',{className:'dist',id:'dist'}),el('small',{id:'dir'})));
  show('target', el('div',{className:'head'},el('div',{},el('h1',{},title(t)),el('p',{},markText(t))),btn('Schließen',showHome)), g,
    btn('Punkt hier aufnehmen',()=>showRecord(t),'primary'),
    facts({Katastralgemeinde:t.kg,Rechtsstand:IND[t.ind]||t.ind,'Koordinaten (MGI)':t.rw!=null&&t.hw!=null?`y ${nf(+t.rw,2)} / x ${nf(+t.hw,2)}`:''})); }
function guide(){
  const arrow=$('#guide svg'); if(!arrow||!target) return;
  if(!me){ arrow.style.visibility='hidden'; $('#dist').textContent='–'; $('#dir').textContent='Standort einschalten, um hingeführt zu werden'; return; }
  const a=[me.lng,me.lat], d=dist(a,target.at), b=bearing(a,target.at), close=d<=me.acc;
  arrow.style.visibility=close?'hidden':'visible'; arrow.style.transform=`rotate(${b-(heading??0)}deg)`;
  $('#dist').textContent=meters(d);
  $('#dir').textContent = close ? `Im GPS-Bereich (±${nf(me.acc)} m). Jetzt im Umkreis suchen.` : `Richtung ${['Norden','Nordosten','Osten','Südosten','Süden','Südwesten','Westen','Nordwesten'][Math.round(b/45)%8]}, GPS ±${nf(me.acc)} m`+(heading==null?' (Pfeil: oben ist Norden)':'');
  setSrc('line',[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[a,target.at]}}]);
}

/* Mittelwert, nach Genauigkeit gewichtet. Als Genauigkeit gilt der Median der Einzelwerte:
   Mitteln beseitigt den gemeinsamen GPS-Fehler nicht, ein kleinerer Wert wäre irreführend. */
function average(s){ let w=0,x=0,y=0; for(const p of s){ const k=1/Math.max(p.acc,.01)**2; w+=k;x+=k*p.lng;y+=k*p.lat; }
  const a=s.map(p=>p.acc).sort((m,n)=>m-n); return {lng:x/w,lat:y/w,acc:a[Math.floor(a.length/2)],n:s.length}; }
function verdict(p){ if(!p.pos||!p.target) return '';
  const d=dist([p.pos.lng,p.pos.lat],p.target.at);
  return d<=p.pos.acc ? `${meters(d)}, liegt innerhalb der GPS-Genauigkeit` : `${meters(d)}, mehr als die GPS-Genauigkeit. Nochmals messen, kein Beweis für eine Abweichung`; }

function showRecord(t){
  if(!me) return toast('Bitte zuerst den Standort einschalten und auf GPS warten.');
  if(me.acc>MAX_ACC) return toast(`Der Standort ist mit ±${nf(me.acc)} m zu ungenau für eine Aufnahme.`);
  const pr=active(), parcel=pr&&parcelSelect(pr,guessParcel(pr,t));
  let pos=null, photo=null, url=null;
  const bar=el('progress',{max:SAMPLE_SECONDS,value:0}), info=el('p',{},'Handy ruhig direkt über den Punkt halten …');
  const save=btn('Speichern',async()=>{
    save.disabled=true;
    const p={id:uid(),projectId:pr?.id||null,parcel:parcel?parcelOf(pr,parcel.value):null,time:new Date().toISOString(),status:$('input[name=st]:checked').value,note:note.value.trim(),pos,target:t&&{...t,d:undefined},photo};
    try{ await store('readwrite',s=>s.put(p)); await reload(); if(parcel) localStorage.lastParcel=parcel.value; navigator.storage?.persist?.(); showSaved(p); toast('Gespeichert.'); }
    catch(e){ console.error(e); save.disabled=false; toast('Speichern fehlgeschlagen. Ist der Gerätespeicher voll?'); }
  },'primary'); save.disabled=true;
  const note=el('textarea',{id:'note',placeholder:'z. B. unter Laub, leicht schief'});
  const img=el('img',{className:'photo',alt:'Aufgenommenes Foto',hidden:true});
  const pick=el('input',{type:'file',accept:'image/*',capture:'environment',onchange:async()=>{ const f=pick.files[0]; if(!f) return;
    try{ photo=await shrink(f); if(url) URL.revokeObjectURL(url); img.src=url=URL.createObjectURL(photo); img.hidden=false; }catch{ toast('Foto konnte nicht gelesen werden.'); } }});
  show('record', el('h1',{},(t?title(t):'Freier Punkt')+' aufnehmen'), info, bar, parcel&&field(`Grundstück (${pr.name})`,parcel),
    el('fieldset',{},Object.entries(STATUS).map(([k,v],i)=>el('label',{},el('input',{type:'radio',name:'st',value:k,checked:i===0}),el('span',{},v)))),
    el('label',{className:'t',htmlFor:'note'},'Notiz'), note, el('div',{className:'row'},el('label',{className:'file'},'Foto aufnehmen',pick)), img,
    el('div',{className:'row'},btn('Abbrechen',()=>t?showTarget(t):showHome()),save));
  sampling=[]; const t0=Date.now();
  const timer=setInterval(()=>{ const s=(Date.now()-t0)/1000; bar.value=Math.min(s,SAMPLE_SECONDS);
    if(s<SAMPLE_SECONDS) return;
    if(!sampling.length){ if(me&&Date.now()-me.time<60000) sampling.push(me); else { info.textContent='Noch kein aktuelles GPS-Signal, bitte warten …'; return; } }
    clearInterval(timer); pos=average(sampling); sampling=null; bar.hidden=true; save.disabled=false;
    info.textContent=`Gemessen: ±${nf(pos.acc)} m aus ${pos.n} ${pos.n===1?'Wert':'Werten'}`;
  },250);
  leave=()=>{ clearInterval(timer); sampling=null; if(url) URL.revokeObjectURL(url); };
}
async function shrink(file){ const b=await createImageBitmap(file,{imageOrientation:'from-image'}), k=Math.min(1,1600/Math.max(b.width,b.height)), c=el('canvas',{width:Math.round(b.width*k),height:Math.round(b.height*k)});
  c.getContext('2d').drawImage(b,0,0,c.width,c.height); return new Promise((ok,no)=>c.toBlob(x=>x?ok(x):no(Error('Foto')),'image/jpeg',.8)); }

function showSaved(p){ if(!p) return; target=null; let sure=false;
  const url=p.photo&&URL.createObjectURL(p.photo);
  const del=btn('Löschen',async()=>{ if(!sure){ sure=true; del.textContent='Wirklich löschen?'; return; } await store('readwrite',s=>s.delete(p.id)); await reload(); showList(); },'danger');
  show('saved', el('div',{className:'head'},el('div',{},el('h1',{},`${title(p.target)}: ${STATUS[p.status]}`),el('p',{},new Date(p.time).toLocaleString('de-AT',{dateStyle:'medium',timeStyle:'short'}))),btn('Schließen',showHome)),
    facts({'Abstand zum Kataster':p.status==='missing'?'':verdict(p),GPS:p.pos?`${nf(p.pos.lat,6)} / ${nf(p.pos.lng,6)} (±${nf(p.pos.acc)} m)`:'','Laut Kataster':p.target?markText(p.target):'',Notiz:p.note}), assign(p),
    url&&el('img',{className:'photo',src:url,alt:'Foto des Punkts'}), el('div',{className:'row'},btn('Aufnahmen',()=>showList()),del));
  if(url) leave=()=>URL.revokeObjectURL(url);
}
function showList(all=!active()){ target=null; const pr=all?null:active(), list=pointsOf(pr);
  show('list', el('div',{className:'head'},el('div',{},el('h1',{},pr?`Aufnahmen: ${pr.name}`:'Alle Aufnahmen'),el('p',{},list.length?'Nur auf diesem Handy gespeichert. Regelmäßig sichern.':'Noch keine Aufnahmen. Tippe einen Grenzpunkt an und nimm ihn vor Ort auf.')),btn('Schließen',showHome)),
    list.length>0&&el('ul',{},list.map(p=>el('li',{},el('button',{type:'button',onclick:()=>{ const c=p.pos?[p.pos.lng,p.pos.lat]:p.target.at; fly(c,18); showSaved(p); }},
      el('b',{},`${title(p.target)}: ${STATUS[p.status]}`),el('small',{},[new Date(p.time).toLocaleString('de-AT',{dateStyle:'short',timeStyle:'short'}),p.parcel&&'Gst. '+p.parcel.gnr,p.note].filter(Boolean).join(', ')))))),
    pr&&points.length>list.length&&btn(`Alle Aufnahmen zeigen (${points.length})`,()=>showList(true),'wide'),
    btn('Übertragen und sichern',()=>showTransfer(pr),'wide'));
}
function fly(center,zoom){ follow=false; gpsLabel(); map.easeTo({center,zoom:Math.max(map.getZoom(),zoom)}); }
const field=(label,input)=>{ input.id ||= 'f'+uid(); return el('div',{className:'field'},el('label',{className:'t',htmlFor:input.id},label),input); };
const select=(opts,value,onchange)=>{ const e=el('select',onchange?{onchange}:{},opts.map(([v,t])=>el('option',{value:v},t))); e.value=value; if(e.selectedIndex<0) e.selectedIndex=0; return e; };

/* ---------- Projekte und Parzellen ---------- */
const parcelLabel=p=>`${p.gnr} (${KIND[p.kind]}), KG ${p.kgName||p.kg}`;
const parcelSelect=(pr,value,onchange)=>select([['','ohne Grundstück'],...pr.parcels.map(p=>[pkey(p),parcelLabel(p)])],value,onchange);
const parcelOf=(pr,k)=>{ const p=pr.parcels.find(x=>pkey(x)===k); return p?{kg:p.kg,gnr:p.gnr,kgName:p.kgName}:null; };
// Vorschlag: Projektparzelle, die diesen Grenzpunkt als Ecke hat, sonst die zuletzt verwendete.
function guessParcel(pr,t){
  const last=pr.parcels.some(p=>pkey(p)===localStorage.lastParcel)?localStorage.lastParcel:'';
  if(!t) return last;
  const hits=new Set();
  for(const f of map.querySourceFeatures('kataster',{sourceLayer:'gst',filter:inParcels(pr.parcels.map(pkey))}))
    if(f.geometry.coordinates.flat(f.geometry.type==='MultiPolygon'?2:1).some(c=>Math.abs(c[0]-t.at[0])<1e-5&&Math.abs(c[1]-t.at[1])<1e-5)) hits.add(pkey(f.properties));
  return hits.has(last)?last:[...hits][0]||'';
}
function assign(p){ if(!projects.length) return null; const pr=projects.find(x=>x.id===p.projectId);
  const upd=async ch=>{ Object.assign(p,ch); await store('readwrite',s=>s.put(p)); await reload(); showSaved(points.find(x=>x.id===p.id)); toast('Zuordnung gespeichert.'); };
  return [field('Projekt',select([['','ohne Projekt'],...projects.map(x=>[x.id,x.name])],pr?.id||'',e=>upd({projectId:e.target.value||null,parcel:null}))),
    pr&&field('Grundstück',parcelSelect(pr,p.parcel?pkey(p.parcel):'',e=>upd({parcel:parcelOf(pr,e.target.value)})))]; }
function setActive(pr){ if(pr) localStorage.project=pr.id; else localStorage.removeItem('project'); drawParcels(); }
function showProjects(){ target=null; const lands=[...new Set(projects.map(p=>p.land))].sort();
  show('projects', el('div',{className:'head'},el('div',{},el('h1',{},'Projekte'),el('p',{},projects.length?'Neue Aufnahmen landen im gewählten Projekt.':'Ein Projekt fasst Grundstücke und deine Aufnahmen dazu zusammen.')),btn('Schließen',showHome)),
    lands.map(l=>[el('h2',{},l),el('ul',{},projects.filter(p=>p.land===l).map(p=>el('li',{},el('button',{type:'button',onclick:()=>{ setActive(p); showProject(p); }},el('b',{},p.name+(p===active()?' (gewählt)':'')),el('small',{},`${p.parcels.length} ${p.parcels.length===1?'Grundstück':'Grundstücke'}, ${anz(pointsOf(p).length)}`)))))]).flat(),
    btn('Neues Projekt',()=>editProject(),'primary wide'),
    active()&&btn('Ohne Projekt arbeiten',()=>{ setActive(null); showHome(); },'wide'),
    btn('Übertragen und sichern',()=>showTransfer(null),'wide'));
}
function editProject(pr,then){
  const name=el('input',{type:'text',maxLength:80,value:pr?.name||'',autocomplete:'off'});
  const seen=map.queryRenderedFeatures({layers:['gst-hit']})[0], here=seen&&kgInfo(seen.properties.kg).land;
  const land=select(Object.values(LAENDER).map(l=>[l,l]),pr?.land||here||'Salzburg');
  const note=el('textarea',{value:pr?.note||''});
  show('edit', el('h1',{},pr?'Projekt bearbeiten':'Neues Projekt'), field('Name',name), field('Bundesland',land), field('Notiz',note),
    el('div',{className:'row'},btn('Abbrechen',()=>pr?showProject(pr):showProjects()),btn('Speichern',async()=>{
      if(!name.value.trim()){ name.focus(); return toast('Bitte einen Namen eingeben.'); }
      const p={id:pr?.id||uid(),created:pr?.created||new Date().toISOString(),parcels:pr?.parcels||[],name:name.value.trim(),land:land.value,note:note.value.trim()};
      try{ await saveProject(p); }catch(e){ console.error(e); return toast('Speichern fehlgeschlagen.'); }
      setActive(p); then?then():showProject(p);
    },'primary')));
}
function showProject(pr){ target=null; pr=projects.find(p=>p.id===pr.id); if(!pr) return showProjects(); let sure=false;
  const del=btn('Projekt löschen',async()=>{ if(!sure){ sure=true; del.textContent='Wirklich löschen?'; return toast('Die Aufnahmen bleiben erhalten, nur ohne Projekt.'); }
    const mine=pointsOf(pr).map(p=>({...p,projectId:null})); await store('readwrite',s=>{ mine.forEach(p=>s.put(p)); }); await store('readwrite',s=>s.delete(pr.id),'projects'); setActive(null); await reload(); showProjects(); },'danger');
  const count=p=>points.filter(x=>x.projectId===pr.id&&x.parcel&&pkey(x.parcel)===pkey(p)).length;
  show('project', el('div',{className:'head'},el('div',{},el('h1',{},pr.name),el('p',{},pr.land+(pr.note?', '+pr.note:''))),btn('Schließen',showHome)),
    Object.keys(KIND).map(k=>{ const ps=pr.parcels.filter(p=>p.kind===k); return [el('h2',{className:k},`${KIND[k]} (${ps.length})`),
      ps.length>0&&el('ul',{},ps.map(p=>el('li',{},el('button',{type:'button',onclick:()=>{ fly(p.at,17); showParcel(p); }},el('b',{},'Grundstück '+p.gnr),el('small',{},`KG ${p.kgName?p.kgName+' ':''}${p.kg}, ${anz(count(p))}`)))))]; }).flat(),
    el('p',{},'Grundstück hinzufügen: auf der Karte in die Fläche tippen.'),
    el('div',{className:'row'},btn('Aufnahmen',()=>showList(false)),btn('Übertragen',()=>showTransfer(pr),'primary')),
    el('div',{className:'row'},btn('Bearbeiten',()=>editProject(pr)),btn('Anderes Projekt',showProjects)), el('div',{className:'row'},del));
}
function showParcel(f){ target=null; const pr=active(), info=kgInfo(f.kg), mine=pr?.parcels.find(p=>pkey(p)===pkey(f)), kgName=info.kgName||f.kgName||'';
  const put=async kind=>{ const parcels=pr.parcels.filter(p=>pkey(p)!==pkey(f)); if(kind) parcels.push({kg:f.kg,gnr:f.gnr,rstatus:f.rstatus||'',kgName,at:f.at,kind});
    parcels.sort((a,b)=>a.kg.localeCompare(b.kg)||a.gnr.localeCompare(b.gnr,'de',{numeric:true}));
    try{ await saveProject({...pr,parcels}); }catch(e){ console.error(e); return toast('Speichern fehlgeschlagen.'); }
    toast(kind?`${f.gnr} ist als ${KIND[kind]} im Projekt.`:`${f.gnr} aus dem Projekt entfernt.`); showParcel(f); };
  show('parcel', el('div',{className:'head'},el('div',{},el('h1',{},'Grundstück '+f.gnr),el('p',{},`KG ${kgName} ${f.kg}`)),btn('Schließen',()=>mine?showProject(pr):showHome())),
    facts({Rechtsstand:f.rstatus==='G'?IND.G:f.rstatus==='E'?IND.E:'',Projekt:pr?.name}),
    pr&&info.land&&info.land!==pr.land&&el('p',{className:'warn'},`Liegt in ${info.land}, das Projekt ist für ${pr.land} angelegt.`),
    pr ? el('fieldset',{},el('legend',{},mine?'Zuordnung':'Zum Projekt hinzufügen als'),Object.entries(KIND).map(([k,v])=>el('label',{},el('input',{type:'radio',name:'kind',checked:mine?.kind===k,onchange:()=>put(k)}),el('span',{},v))))
       : btn(projects.length?'Projekt wählen':'Projekt anlegen',()=>projects.length?showProjects():editProject(null,()=>showParcel(f)),'primary wide'),
    mine&&btn('Aus Projekt entfernen',()=>put(null),'danger wide'));
  mapReady.then(()=>map.setFilter('sel',inParcels([pkey(f)])));
}

/* ---------- Übertragen und sichern ---------- */
function showTransfer(pr){ target=null; const n=pointsOf(pr).length, base=()=>`grenzsteine-${pr?pr.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w-]+/g,'-').replace(/^-+|-+$/g,'').toLowerCase()||'projekt':'alle'}-${day()}`;
  const row=(name,use,fn)=>el('li',{},el('button',{type:'button',onclick:async()=>{ try{ await fn(); }catch(e){ console.error(e); toast('Datei konnte nicht erstellt werden.'); } }},el('b',{},name),el('small',{},use)));
  const pick=el('input',{type:'file',accept:'.json,.geojson,application/json',onchange:async()=>{ const f=pick.files[0]; if(!f) return;
    try{ const r=await restore(await f.text()); await reload(); showProjects(); toast(`Eingelesen: ${r.projects} ${r.projects===1?'Projekt':'Projekte'}, ${anz(r.points)}. Vorhandenes blieb unverändert.`); }
    catch(e){ console.warn(e); pick.value=''; toast('Das ist keine Sicherung dieser App.'); } }});
  show('transfer', el('div',{className:'head'},el('div',{},el('h1',{},'Übertragen: '+(pr?pr.name:'alles')),el('p',{},`${anz(n)}, ${(pr?[pr]:projects).reduce((a,p)=>a+p.parcels.length,0)} Grundstücke`)),btn('Schließen',()=>pr?showProject(pr):showProjects())),
    el('ul',{}, row('GeoJSON','QGIS, ArcGIS und andere GIS-Programme',()=>give(base()+'.geojson','application/geo+json',geojson(pr))),
      row('KML','Google Earth, Google My Maps',()=>give(base()+'.kml','application/vnd.google-earth.kml+xml',kml(pr))),
      row('GPX','Wander- und Navi-Apps, Garmin',()=>give(base()+'.gpx','application/gpx+xml',gpx(pr))),
      row('CSV','Excel, Datenbanken',()=>give(base()+'.csv','text/csv',csv(pr))),
      row('Sicherung mit Fotos','Zum Einlesen in diese App, auch auf einem anderen Handy',async()=>give(base()+'-sicherung.json','application/json',await backup(pr)))),
    el('p',{},'Fotos sind nur in der Sicherung enthalten. Grundstücke werden als Punkt übertragen, nicht als Fläche.'),
    el('label',{className:'file'},'Sicherung einlesen',pick));
}
// Bei „Nicht gefunden“ zählt die Lage laut Kataster, nicht der Standplatz.
function record(p){ const kat=p.status==='missing'&&p.target||!p.pos, [lng,lat]=kat?p.target.at:[p.pos.lng,p.pos.lat], pr=projects.find(x=>x.id===p.projectId);
  return {lng,lat,name:title(p.target),v:{Typ:p.target?'Grenzpunkt':'Freier Punkt',Projekt:pr?.name||'',Bundesland:pr?.land||'','Grundstück':p.parcel?.gnr||'',KG:p.parcel?.kg||p.target?.kg||'',Zuordnung:KIND[kindOf(p)]||'',Status:STATUS[p.status],Punktnummer:p.target?.pnr||'',
    'Kennzeichnung laut Kataster':p.target?markText(p.target):'',Lagequelle:kat?'Kataster':'Handy-GPS','GPS-Genauigkeit m':kat?null:round(p.pos.acc,1),'Abstand m':p.target&&!kat?round(dist([p.pos.lng,p.pos.lat],p.target.at),1):null,
    'Kataster y (MGI)':p.target?.rw??null,'Kataster x (MGI)':p.target?.hw??null,Zeit:p.time,Notiz:p.note||''}}; }
const round=(n,d)=>+n.toFixed(d);
function rows(pr){ const parcels=(pr?[pr]:projects).flatMap(x=>x.parcels.map(p=>({lng:p.at[0],lat:p.at[1],name:'Grundstück '+p.gnr,v:{Typ:'Grundstück',Projekt:x.name,Bundesland:x.land,'Grundstück':p.gnr,KG:p.kg,Zuordnung:KIND[p.kind],Lagequelle:'Kataster'}})));
  return [...parcels,...pointsOf(pr).map(record)]; }
const geojson=pr=>JSON.stringify({type:'FeatureCollection',features:rows(pr).map(r=>pt([round(r.lng,7),round(r.lat,7)],{Name:r.name,...r.v}))},null,1);
const xml=t=>String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const filled=v=>Object.entries(v).filter(([,x])=>x!=null&&x!=='');
const kml=pr=>`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(pr?pr.name:'Grenzsteine')}</name>\n`+rows(pr).map(r=>`<Placemark><name>${xml(r.name)}</name><description>${xml(filled(r.v).map(([k,x])=>`${k}: ${x}`).join('\n'))}</description><ExtendedData>${filled(r.v).map(([k,x])=>`<Data name="${xml(k)}"><value>${xml(x)}</value></Data>`).join('')}</ExtendedData><Point><coordinates>${r.lng.toFixed(7)},${r.lat.toFixed(7)}</coordinates></Point></Placemark>`).join('\n')+'\n</Document></kml>\n';
const gpx=pr=>`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Grenzsteine" xmlns="http://www.topografix.com/GPX/1/1">\n`+rows(pr).map(r=>`<wpt lat="${r.lat.toFixed(7)}" lon="${r.lng.toFixed(7)}">${r.v.Zeit?`<time>${xml(r.v.Zeit)}</time>`:''}<name>${xml(r.name)}</name><desc>${xml(filled(r.v).map(([k,x])=>`${k}: ${x}`).join('; '))}</desc></wpt>`).join('\n')+'\n</gpx>\n';
const COLS=['Typ','Projekt','Bundesland','Grundstück','KG','Zuordnung','Status','Punktnummer','Kennzeichnung laut Kataster','Lagequelle','GPS-Genauigkeit m','Abstand m','Kataster y (MGI)','Kataster x (MGI)','Zeit','Notiz'];
function csv(pr){ const c=x=>typeof x==='number'?String(x).replace('.',','):`"${String(x??'').replace(/^[=+\-@]/,"'$&").replace(/"/g,'""')}"`; // Apostroph: Excel soll Notizen nie als Formel ausführen
  return '\ufeff'+[[...COLS,'Breite','Länge'],...rows(pr).map(r=>[...COLS.map(k=>r.v[k]),round(r.lat,7),round(r.lng,7)])].map(r=>r.map(c).join(';')).join('\r\n'); }
async function backup(pr){ return JSON.stringify({app:'grenzsteine',version:2,projects:pr?[pr]:projects,points:await Promise.all(pointsOf(pr).map(async p=>({...p,photo:p.photo?await dataUrl(p.photo):null})))}); }
async function restore(text){ const d=JSON.parse(text), num=Number.isFinite, coord=c=>Array.isArray(c)&&num(c[0])&&num(c[1]), str=x=>typeof x==='string';
  const inP=d.app==='grenzsteine'?d.points:d.type==='FeatureCollection'?d.features.map(f=>f.properties):null; // zweiter Fall: Sicherung der ersten Version
  if(!Array.isArray(inP)) throw Error('Format');
  const okP=p=>p&&str(p.id)&&str(p.time)&&STATUS[p.status]&&(p.pos?num(p.pos.lng)&&num(p.pos.lat)&&num(p.pos.acc):p.target)&&(!p.target||coord(p.target.at))&&(!p.parcel||str(p.parcel.kg)&&str(p.parcel.gnr));
  const okJ=j=>j&&str(j.id)&&str(j.name)&&str(j.land)&&Array.isArray(j.parcels)&&j.parcels.every(x=>str(x.kg)&&str(x.gnr)&&KIND[x.kind]&&coord(x.at));
  const inJ=d.projects||[]; if(!inP.every(okP)||!inJ.every(okJ)) throw Error('Inhalt');
  const newJ=inJ.filter(j=>!projects.some(x=>x.id===j.id)), newP=[];
  for(const p of inP) if(!points.some(x=>x.id===p.id)) newP.push({...p,note:String(p.note||''),photo:str(p.photo)&&p.photo.startsWith('data:image/')?await (await fetch(p.photo)).blob():null});
  await store('readwrite',s=>{ newJ.forEach(j=>s.put(j)); },'projects'); await store('readwrite',s=>{ newP.forEach(p=>s.put(p)); });
  return {projects:newJ.length,points:newP.length}; }
async function give(name,type,text){ const f=new File([text],name,{type});
  if(matchMedia('(pointer:coarse)').matches&&navigator.canShare?.({files:[f]})){ try{ return await navigator.share({files:[f]}); }catch(e){ if(e.name==='AbortError') return; } }
  const u=URL.createObjectURL(f); el('a',{href:u,download:name}).click(); setTimeout(()=>URL.revokeObjectURL(u),10000); }
const day=()=>new Date().toISOString().slice(0,10);
const dataUrl=b=>new Promise(ok=>{ const r=new FileReader(); r.onload=()=>ok(r.result); r.readAsDataURL(b); });

hint(); showHome();
reload().then(()=>{ if(view==='home') showHome(); }).catch(e=>{ console.error(e); toast('Speicher nicht verfügbar. Privater Modus aktiv?'); });
if('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(console.warn);
