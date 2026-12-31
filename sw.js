// App-Dateien: Netz zuerst, nach 3 s aus dem Speicher. Kartendaten: sofort aus dem Speicher, im Hintergrund erneuern.
const SHELL='shell-2', TILES='tiles-1', MAX_TILES=6000;
const FILES=['./','index.html','style.css','app.js','manifest.webmanifest','icon-192.png','icon-512.png','vendor/maplibre-gl.js','vendor/maplibre-gl.css'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>![SHELL,TILES].includes(n)).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
let puts=0;
async function put(name,req,res){ if(!res.ok) return; const c=await caches.open(name); await c.put(req,res);
  if(name===TILES && ++puts%200===0){ const k=await c.keys(); await Promise.all(k.slice(0,Math.max(0,k.length-MAX_TILES)).map(r=>c.delete(r))); } }
async function shell(e){ const net=fetch(e.request).then(r=>{ e.waitUntil(put(SHELL,e.request,r.clone())); return r; });
  const late=new Promise(r=>setTimeout(r,3000)).then(()=>caches.match(e.request)).then(r=>r||net);
  try{ return await Promise.race([net,late]); }catch(x){ const r=await caches.match(e.request); if(r) return r; throw x; } }
async function tile(e){ const hit=await caches.match(e.request);
  const net=fetch(e.request).then(async r=>{ await put(TILES,e.request,r.clone()).catch(()=>{}); return r; });
  if(hit){ e.waitUntil(net.catch(()=>{})); return hit; } return net; }
self.addEventListener('fetch',e=>{ if(e.request.method!=='GET') return; const u=new URL(e.request.url);
  if(u.origin===location.origin) e.respondWith(shell(e));
  else if(['kataster.bev.gv.at','mapsneu.wien.gv.at'].includes(u.hostname)) e.respondWith(tile(e)); });
