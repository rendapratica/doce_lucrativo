/* Service worker: deixa o app instalável e abrir sem internet. Rede primeiro (sempre pega a versão nova), cache como reserva.
   Nunca intercepta chamadas a outros domínios (servidor de licenças). Aumente VERSION ao publicar mudanças grandes. */
const VERSION = 'rp-v1';
const CORE = ['./', 'index.html', 'css/style.css', 'js/config.js', 'js/license.js', 'js/calc.js', 'js/database.js', 'js/art.js', 'js/app.js', 'js/home.js', 'img/brand/logo-completo.jpg', 'img/brand/brand-mark-48.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(fetch(r).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(r, copy)); } return res; }).catch(() => caches.match(r).then((m) => m || caches.match('index.html'))));
});
