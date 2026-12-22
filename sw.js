const CACHE_NAME = 'mad-v15';
const SHELL_FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './passkey.js',
  './bronimo-settings.js',
  './bronimo-sheet.js',
  './mad-maal.js',
  './iaften.js',
  './retter.js',
  './vendor/supabase-2.121.0.js',
  './fonts/inter.woff2',
  './fonts/source-serif-4.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Netværk først (nyeste udgave), cache som fallback — så appen kan åbnes i butikken uden dækning.
// Supabase-kald røres ikke; kun appens egne filer.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const isShell = url.origin === self.location.origin;
  if (!isShell) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)); }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then(cached => cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
