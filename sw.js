/* Offline cache: app shell is cached on first load and served cache-first. */
const CACHE = 'tt-umpire-v8';
const ASSETS = ['./', './index.html', './help.html', './tools.html', './icons/tools/table-tennis-tools.jpg', './icons/tools/tt-umpire-study.jpg', './icons/tools/snapscorecard.jpg', './icons/tools/rallytrack.jpg', './icons/tools/table-tennis-bench.jpg', './icons/tools/masa-tenisi-turkiye.jpg', './icons/tools/map-ttvenues.jpg', './icons/tools/table-tennis-camps.jpg', './css/styles.css', './js/engine.js', './js/app.js', './manifest.webmanifest', './icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // e.g. the feedback widget goes straight to the network
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => {
      const net = fetch(e.request).then((res) => {
        if (res && res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => hit || caches.match('./index.html'));
      return hit || net;
    })
  );
});
