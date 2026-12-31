'use strict';
const $ = s => document.querySelector(s);
const KZ = {0:'keine nähere Angabe',9:'Grenzstein, behauen oder geformt',10:'Grenzstein, unbehauen',131:'Kreuz im Fels, Randstein o. Ä.',132:'Marke',133:'Marke aus Kunststoff',134:'Marke aus Metall',135:'Eisenrohr',136:'Nagel',137:'Bolzen',138:'Hausecke',139:'Mauerecke',140:'Zaunsäule',141:'Bordsteinkante'};
const IND = {E:'Grundsteuerkataster (Grenze nicht verbindlich)',G:'Grenzkataster (Grenze verbindlich)',R:'Grenzkataster, Berichtigung läuft',T:'aus lokalem Plan umgerechnet',V:'verhandelter Punkt'};
const STATUS = {found:'Gefunden',unsure:'Unsicher',missing:'Nicht gefunden'};
const MARKED = [24,124,224], INDIRECT = [25,225];
const SAMPLE_SECONDS = 20;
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
const dbReady = new Promise((ok,no)=>{ const r=indexedDB.open('grenzsteine',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('points',{keyPath:'id'}); r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error); });
async function store(mode, fn){ const db=await dbReady; return new Promise((ok,no)=>{ const t=db.transaction('points',mode), r=fn(t.objectStore('points'));
  t.oncomplete=()=>ok(r.result); t.onerror=t.onabort=()=>no(t.error); }); }
let points = [];
async function reload(){ points=(await store('readonly',s=>s.getAll())).sort((a,b)=>b.time.localeCompare(a.time)); drawSaved(); }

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
      {id:'gst-case',type:'line',source:'kataster','source-layer':'gst',minzoom:14,paint:{'line-color':'#000','line-opacity':.55,'line-width':['interpolate',['linear'],['zoom'],14,1.5,19,5]}},
      {id:'gst',type:'line',source:'kataster','source-layer':'gst',minzoom:14,paint:{'line-color':'#ffe34d','line-width':['interpolate',['linear'],['zoom'],14,.6,19,2.2]}},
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
function hint(){ $('#hint').textContent = map.getZoom()<16 ? 'Näher zoomen, um Grenzpunkte zu sehen' : ''; }
map.on('zoom',hint); hint();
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
  gpsLabel(); tick();
}
function onPosError(e){
  if(e.code===1){ navigator.geolocation.clearWatch(watch); watch=null; me=null; dot.remove(); setSrc('acc',[]); toast('Standort ist gesperrt. Bitte in den Browser-Einstellungen für diese Seite erlauben.'); }
  else toast('Kein GPS-Signal. Im Freien kurz warten.');
  gpsLabel(); tick();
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
function show(v,...kids){ leave?.(); leave=null; view=v; const s=$('#sheet'); s.replaceChildren(...kids.flat().filter(Boolean)); s.scrollTop=0; if(v!=='target') setSrc('line',[]); requestAnimationFrame(()=>map.resize()); tick(); }
const btn=(text,onclick,cls='')=>el('button',{type:'button',className:cls,onclick},text);
const facts=o=>el('dl',{},Object.entries(o).filter(([,v])=>v).flatMap(([k,v])=>[el('dt',{},k),el('dd',{},v)]));
function tick(){ if(view==='home') homeText(); if(view==='target') guide(); }

let nearest=null;
const key=c=>c[0].toFixed(5)+'/'+c[1].toFixed(5); // rund 1 m, auch für Punkte ohne Nummer eindeutig genug
function showHome(){ target=null; show('home', el('h1',{id:'h'}), el('p',{id:'sub'}),
  el('div',{className:'row'}, btn('Freier Punkt',()=>showRecord(null)), btn(`Aufnahmen (${points.length})`,showList)),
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
  let pos=null, photo=null, url=null;
  const bar=el('progress',{max:SAMPLE_SECONDS,value:0}), info=el('p',{},'Handy ruhig direkt über den Punkt halten …');
  const save=btn('Speichern',async()=>{
    save.disabled=true;
    const p={id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),time:new Date().toISOString(),status:$('input[name=st]:checked').value,note:note.value.trim(),pos,target:t&&{...t,d:undefined},photo};
    try{ await store('readwrite',s=>s.put(p)); await reload(); navigator.storage?.persist?.(); showSaved(p); toast('Gespeichert.'); }
    catch(e){ console.error(e); save.disabled=false; toast('Speichern fehlgeschlagen. Ist der Gerätespeicher voll?'); }
  },'primary'); save.disabled=true;
  const note=el('textarea',{id:'note',placeholder:'z. B. unter Laub, leicht schief'});
  const img=el('img',{className:'photo',alt:'Aufgenommenes Foto',hidden:true});
  const pick=el('input',{type:'file',accept:'image/*',capture:'environment',onchange:async()=>{ const f=pick.files[0]; if(!f) return;
    try{ photo=await shrink(f); if(url) URL.revokeObjectURL(url); img.src=url=URL.createObjectURL(photo); img.hidden=false; }catch{ toast('Foto konnte nicht gelesen werden.'); } }});
  show('record', el('h1',{},(t?title(t):'Freier Punkt')+' aufnehmen'), info, bar,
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
    facts({'Abstand zum Kataster':p.status==='missing'?'':verdict(p),GPS:p.pos?`${nf(p.pos.lat,6)} / ${nf(p.pos.lng,6)} (±${nf(p.pos.acc)} m)`:'','Laut Kataster':p.target?markText(p.target):'',Notiz:p.note}),
    url&&el('img',{className:'photo',src:url,alt:'Foto des Punkts'}), el('div',{className:'row'},btn('Alle Aufnahmen',showList),del));
  if(url) leave=()=>URL.revokeObjectURL(url);
}
function showList(){ target=null;
  show('list', el('div',{className:'head'},el('div',{},el('h1',{},'Aufnahmen'),el('p',{},points.length?'Nur auf diesem Handy gespeichert. Regelmäßig sichern.':'Noch keine Aufnahmen. Tippe einen Grenzpunkt an und nimm ihn vor Ort auf.')),btn('Schließen',showHome)),
    points.length>0&&el('ul',{},points.map(p=>el('li',{},btn('',()=>{ const c=p.pos?[p.pos.lng,p.pos.lat]:p.target.at; follow=false; gpsLabel(); map.easeTo({center:c,zoom:Math.max(map.getZoom(),18)}); showSaved(p); })))),
    points.length>0&&el('div',{className:'row'},btn('Für Excel (CSV)',exportCsv),btn('Sicherung mit Fotos',exportJson)));
  document.querySelectorAll('#sheet li button').forEach((b,i)=>b.append(el('b',{},`${title(points[i].target)}: ${STATUS[points[i].status]}`),el('small',{},new Date(points[i].time).toLocaleString('de-AT',{dateStyle:'short',timeStyle:'short'})+(points[i].note?', '+points[i].note:''))));
}

/* ---------- Export ---------- */
async function give(name,type,text){ const f=new File([text],name,{type});
  if(matchMedia('(pointer:coarse)').matches&&navigator.canShare?.({files:[f]})){ try{ return await navigator.share({files:[f]}); }catch(e){ if(e.name==='AbortError') return; } }
  const u=URL.createObjectURL(f); el('a',{href:u,download:name}).click(); setTimeout(()=>URL.revokeObjectURL(u),10000); }
const day=()=>new Date().toISOString().slice(0,10);
function csv(){ const num=(n,d)=>n==null||n===''?'':(+n).toFixed(d).replace('.',','), q=s=>`"${String(s??'').replace(/"/g,'""')}"`;
  return '\ufeff'+[['Zeit','Status','Punktnummer','KG','Kennzeichnung laut Kataster','Breite','Länge','GPS-Genauigkeit m','Abstand m','Kataster y (MGI)','Kataster x (MGI)','Notiz'],
    ...points.map(p=>[p.time,STATUS[p.status],p.target?.pnr,p.target?.kg,p.target&&markText(p.target),num(p.pos?.lat,7),num(p.pos?.lng,7),num(p.pos?.acc,1),p.pos&&p.target&&p.status!=='missing'?num(dist([p.pos.lng,p.pos.lat],p.target.at),1):'',num(p.target?.rw,2),num(p.target?.hw,2),p.note])].map(r=>r.map(q).join(';')).join('\r\n'); }
const exportCsv=()=>give(`grenzsteine-${day()}.csv`,'text/csv',csv());
const dataUrl=b=>new Promise(ok=>{ const r=new FileReader(); r.onload=()=>ok(r.result); r.readAsDataURL(b); });
async function geojson(){ return JSON.stringify({type:'FeatureCollection',features:await Promise.all(points.map(async p=>pt(p.pos?[p.pos.lng,p.pos.lat]:p.target.at,{...p,photo:p.photo?await dataUrl(p.photo):null})))}); }
const exportJson=async()=>give(`grenzsteine-${day()}.json`,'application/json',await geojson());

showHome();
reload().then(()=>{ if(view==='home') showHome(); }).catch(e=>{ console.error(e); toast('Speicher nicht verfügbar. Privater Modus aktiv?'); });
if('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(console.warn);
