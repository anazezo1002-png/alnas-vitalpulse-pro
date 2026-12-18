/* Al Nas VitalPulse Pro — Fast App-Shell Service Worker (Instant repeat QR & mobile loads). */
const CACHE_NAME = 'alnas-vp-cache-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Cache-first for content-hashed Vite bundles (/assets/*) — instant 0ms mobile boot
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // Stale-while-revalidate for index.html, icon, manifest (instant open + background update)
  if (req.mode === 'navigate' || url.pathname.endsWith('.svg') || url.pathname.endsWith('.json')) {
    const cacheKey = req.mode === 'navigate' ? new Request(url.origin + url.pathname) : req;
    event.respondWith(
      caches.match(cacheKey).then((cached) => {
        const net = fetch(req)
          .then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(cacheKey, clone));
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
  }
});
