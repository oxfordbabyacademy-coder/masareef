/* كل تفصيلة فيها تغفيلة — app shell cache */
const CACHE = 'tghfila-shell-v45';
/* the report fonts live beside the page so the PDF can carry real text, and they are
   part of the shell so the report still comes out with no network */
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon.png', './favicon.ico', './favicon-32.png', './logo-96.png',
  './fonts/report-ar.ttf', './fonts/report-ar-sb.ttf', './fonts/report-ar-b.ttf', './fonts/report-lat.ttf', './fonts/report-lat-b.ttf'];

/* a new build has to take over on its own: the worker below skips the waiting phase, claims the
   open page, and drops every older shell so nothing can be answered from the build before it */
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      /* the ADSBC app on this site keeps a shell of its own: it is not this app's cache to delete */
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.indexOf('adsbc-') !== 0).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  /* answers that must never be served from a stored copy: the rate reading,
     the sheet reading, the session. They are not part of the app shell. */
  if (url.origin !== self.location.origin || url.pathname.indexOf('/.netlify/functions/') === 0) return;
  /* the bank rates file is kept fresh by a scheduled job: always ask the network,
     never answer it from a stored copy */
  if (/\/rates\.json$/.test(url.pathname)) return;

  if (req.method !== 'GET') return;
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

/* a tap on a notification opens the app instead of doing nothing */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((list) => {
    for (let i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
    if (self.clients.openWindow) return self.clients.openWindow('./');
  }));
});
