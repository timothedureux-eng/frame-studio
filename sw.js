const CACHE = 'frame-studio-v6';
const ASSETS = ['./', './index.html', './style.css?v=6', './app.js?v=6', './finder.js?v=6', './manifest.json', './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Réseau d'abord, en revérifiant toujours auprès du serveur : le navigateur ne garde plus de vieux
// fichiers 10 min (sinon ancienne page + nouveau code = boutons qui ne répondent plus).
// Le cache ne sert que hors ligne.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  const net = sameOrigin ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req);
  e.respondWith(net.then(r => {
    if (r.redirected) return Response.redirect(r.url, 302); // Safari refuse une réponse « redirigée » pour une page
    if (r.ok && (r.type === 'basic' || r.type === 'cors')) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req).then(c => c || caches.match('./index.html'))));
});
