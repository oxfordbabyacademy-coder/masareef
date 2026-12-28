/* ADSBC — its own shell, kept apart from the تغفيلة cache on the same site */
const CACHE = 'adsbc-shell-v10';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon.png', './favicon.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  /* a fresh install must take the bytes that are live now, icons included: the version in the query
     makes every asset a url no older response can answer for, and it is stored under the plain path */
  const V = CACHE.replace(/[^0-9a-z]/gi, '');
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(ASSETS.map((u) =>
    fetch(new Request(u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + V, {cache: 'reload'}))
      .then((r) => (r && r.ok ? c.put(u, r) : null)).catch(() => null)
  ))).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      /* only this app's own shells are ever removed: the تغفيلة caches are left alone */
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('adsbc-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, {cache: 'no-store'})
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => hit))
  );
});
