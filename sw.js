const cacheName='showtime-shell-8'
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(['./','./app.js','./plus.js','./plus.css','./app.css','./icon192.png','./app.webmanifest'])).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(Promise.all([self.clients.claim(),caches.keys().then(keys=>Promise.all(keys.filter(k=>k==='showtime-shell-2'||k==='showtime-shell-3'||k==='showtime-shell-4'||k==='showtime-shell-5'||k==='showtime-shell-6'||k==='showtime-shell-7').map(k=>caches.delete(k))))])))
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return
 e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))
})