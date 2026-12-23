const V='eventide-7a3fe860ab06';const FILES=["/","/assets/anybody-latin-wdth-normal-CHqbGEEr.woff2","/assets/familjen-grotesk-latin-ext-wght-normal-Cvgdx4cy.woff2","/assets/familjen-grotesk-latin-wght-normal-CfZa4wxB.woff2","/assets/icloud-MOHontk7.js","/assets/index-CoWSrPPI.css","/assets/index-DI1GOGHM.js","/assets/newsreader-latin-wght-normal-CCVVNp6i.woff2","/manifest.webmanifest","/icon.svg","/icon-192.png","/icon-512.png","/apple-touch-icon.png"];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('eventide-')&&n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
const page=e.request.mode==='navigate';
if(page&&u.pathname!=='/'){e.respondWith(fetch(e.request).catch(()=>caches.match('/')));return}
e.respondWith(caches.match(page?'/':e.request).then(h=>h||fetch(e.request)))});
