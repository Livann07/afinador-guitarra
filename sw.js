// Guarda la app para que funcione sin conexión. Al cambiar cualquier archivo, sube VERSION.
const VERSION = 'v1';
const FILES = [
  './', 'style.css', 'app.js', 'dsp.js', 'mic.js', 'mic-worklet.js', 'analyze-worker.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];
const NAME = `mi-guitarra-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(NAME)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mi-guitarra-') && k !== NAME).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(NAME).then((c) => c.match(key)).then((hit) => hit ?? fetch(e.request)));
});
