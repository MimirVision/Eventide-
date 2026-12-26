const V='eventide-d7fdcf372b07';const FILES=["/","/assets/anybody-latin-wdth-normal-CHqbGEEr.woff2","/assets/familjen-grotesk-latin-ext-wght-normal-Cvgdx4cy.woff2","/assets/familjen-grotesk-latin-wght-normal-CfZa4wxB.woff2","/assets/index-B49Uv6od.js","/assets/index-C2-fySVO.css","/assets/newsreader-latin-wght-normal-CCVVNp6i.woff2","/manifest.webmanifest","/manifest.nb.webmanifest","/icon.svg","/icon-192.png","/icon-512.png","/apple-touch-icon.png","/first.js"];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('eventide-')&&n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
const page=e.request.mode==='navigate';
if(page&&u.pathname!=='/'){e.respondWith(fetch(e.request).catch(()=>caches.match('/')));return}
e.respondWith(caches.match(page?'/':e.request).then(h=>h||fetch(e.request)))});
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch{}const n=m.notification||{};
e.waitUntil(Promise.all([self.registration.showNotification(n.title||'Eventide',{body:n.body||'',lang:n.lang,tag:n.tag,icon:'/icon-192.png',data:n.navigate||'/',...(m.call&&{actions:[{action:m.call.to,title:m.call.say}]})}),
m.app_badge===undefined||!navigator.setAppBadge?0:navigator.setAppBadge(Number(m.app_badge)).catch(()=>0)]))});
self.addEventListener('notificationclick',e=>{e.notification.close();if(e.action){e.waitUntil(self.clients.openWindow(e.action));return}const to=new URL(e.notification.data||'/',location.origin);
e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(w=>{const c=w.find(x=>x.visibilityState==='visible')||w[0];
if(!c)return self.clients.openWindow(to.href);c.postMessage({open:to.search});return c.focus()}))});
