const cacheName = 'hemmapengen-prod-4.0.5';
const shell = [
  './index.html', './i18n.js?v=4.0.5', './app.js?v=4.0.5', './config.js?v=4.0.5', './style.css?v=4.0.5',
  './manifest.json?v=4.0.5', './icon-192.png', './icon-512.png',
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    shell.map(url => new Request(url, { cache: 'reload' }))
  )).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('hemmapengen-prod-') && key !== cacheName)
    .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const scope = self.registration.scope;
  const url = event.request.url;
  if (event.request.mode === 'navigate' && (url.split(/[?#]/)[0] === scope || url.split(/[?#]/)[0] === shell[0])) {
    event.respondWith(fetch(event.request, { cache: 'no-cache' })
      .catch(() => caches.open(cacheName).then(cache => cache.match(shell[0]))));
  } else if (shell.slice(1).includes(url)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(event.request))
      .then(cached => cached || fetch(event.request)));
  }
});
