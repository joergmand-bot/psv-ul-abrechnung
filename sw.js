// Offline-Cache für die App. Es werden keine Daten an einen Server gesendet.
const CACHE = 'ul-stunden-version-2';
const FILES = [
  './', './index.html', './app.js', './manifest.webmanifest', './saetze.json',
  './jspdf.umd.min.js',
  './overpass-400.woff2', './overpass-800.woff2',
  './logo.png', './icon-180.png', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Erst Netz (damit Updates ankommen), sonst Cache (offline).
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(r => {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
