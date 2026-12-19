/* Al Nas VitalPulse Pro — Hardened App-Shell Service Worker (Cache v7, network-first HTML + safe hashed assets). */
const CACHE_NAME = 'alnas-vp-cache-v7';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Cache-first for content-hashed Vite bundles (/assets/*) — strictly reject HTML error fallbacks
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (res.ok && !ct.includes('text/html')) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          });
        })
      )
    );
    return;
  }

  // Network-first with offline cache fallback for HTML navigation (prevents stale bundle mismatches!)
  if (req.mode === 'navigate') {
    const cacheKey = new Request(url.origin + url.pathname);
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(req)
          .then((res) => {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (res.ok && ct.includes('text/html')) {
              cache.put(cacheKey, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cache.match(cacheKey))
      )
    );
    return;
  }

  // Stale-while-revalidate for icons and manifest
  if (url.pathname.endsWith('.svg') || url.pathname.endsWith('.json')) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const net = fetch(req)
            .then((res) => {
              if (res.ok) {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cached);
          return cached || net;
        })
      )
    );
  }
});
