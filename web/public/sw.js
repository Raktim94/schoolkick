// App-shell cache only. API responses are never cached (they contain learner data).
const CACHE = 'schoolkick-shell-v2';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add('/app/')).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/app/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/app/')));
  } else if (u.pathname.startsWith('/app/assets/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })));
  }
});

// Web push: the text is generic by design (no names, marks or amounts); details stay behind sign-in.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { /* ignore malformed payload */ }
  e.waitUntil(self.registration.showNotification(String(d.title || 'SchoolKick'), { body: String(d.body || 'You have a new notice.'), icon: '/app/icon-192.png', badge: '/app/icon-192.png', data: { url: typeof d.url === 'string' && d.url.startsWith('/app/') ? d.url : '/app/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/app/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { const w = cs.find((c) => c.url.includes('/app/')); return w ? w.focus() : self.clients.openWindow(url); }));
});
