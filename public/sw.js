// Service worker do GSHARE: abre o app instantaneamente e funciona como app instalado.
// Sempre rede primeiro; o cache só serve quando está offline.
// Nunca intercepta WebSocket, API ou configuração.
const CACHE = 'gshare-v3';
const SHELL = ['/', '/styles.css', '/favicon.svg', '/manifest.webmanifest',
  '/js/app.js', '/js/icons.js', '/js/field.js', '/js/overlay.js', '/js/qr.js', '/js/i18n.js',
  '/js/features.js', '/js/voice.js', '/js/viewport.js', '/js/privacy.js', '/js/replay.js', '/js/ui.js', '/js/extras.js',
  '/fonts/inter-tight-latin-wght-normal.woff2', '/fonts/jetbrains-mono-latin-wght-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/vendor/') || url.pathname.startsWith('/ws') || url.pathname.startsWith('/api/') || url.pathname === '/config.json' || url.pathname === '/health') return;

  if (e.request.mode === 'navigate') {
    // rede primeiro (sempre a versão mais nova); offline cai no app em cache
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  // rede primeiro (deploys frequentes: evita misturar versões); cache só para offline
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
