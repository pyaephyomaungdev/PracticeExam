/*
 * Offline app shell for PracticeExam.
 *
 * The product promise is that a compiled question bank can be practised with no network at all.
 * All exam data already lives in IndexedDB; this worker makes the *app itself* loadable offline.
 *
 * Caching policy, deliberately narrow:
 *  - `/assets/*`  → cache-first. Vite emits content-hashed filenames, so these are immutable.
 *  - `/fonts/*`   → cache-first. Self-hosted web fonts (same immutability discipline: bump
 *                   CACHE_VERSION whenever the files under public/fonts change).
 *  - navigations  → network-first, falling back to the cached shell so a reload works offline.
 *  - `/api/*`     → never cached. AI responses are not reproducible and must not be replayed.
 *
 * Bump CACHE_VERSION whenever the caching strategy changes; old caches are dropped on activate.
 */

const CACHE_VERSION = 'practiceexam-v3';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;

const SHELL_URLS = ['/', '/index.html', '/logo.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // A missing optional URL must not fail the whole install.
      .then((cache) => Promise.allSettled(SHELL_URLS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !key.startsWith(CACHE_VERSION))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache the AI proxy: a stale generation response would be worse than an error.
  if (url.pathname.startsWith('/api/')) return;

  // Immutable build output: serve from cache, fill the cache on first miss.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            // A stale deploy makes Pages answer a missing chunk with the SPA shell
            // (200, text/html). Caching that would poison the asset cache with HTML;
            // the client-side stale-build recovery reloads into the fresh build instead.
            const contentType = response.headers.get('content-type') ?? '';
            if (response.ok && !contentType.includes('text/html')) {
              const copy = response.clone();
              // waitUntil keeps the cache write alive if the worker terminates early.
              event.waitUntil(
                caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy))
              );
            }
            return response;
          })
      )
    );
    return;
  }

  // Page navigations: use the network when it works so deploys are picked up immediately,
  // and fall back to the cached shell when the student is offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only cache genuine HTML shells: an origin 5xx / captive-portal page cached here
          // would poison the offline shell until the next successful online navigation
          // (quality-round-7 P3 — the /assets branch already had this check).
          const contentType = response.headers.get('content-type') ?? '';
          if (response.ok && contentType.includes('text/html')) {
            const copy = response.clone();
            event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy)));
          }
          return response;
        })
        .catch(() =>
          caches
            .match('/index.html')
            .then((cached) => cached || caches.match('/'))
            .then(
              (cached) =>
                cached ||
                new Response(
                  '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
                    '<body style="font-family:system-ui;padding:2rem">' +
                    '<h1>Practice Exam is offline</h1>' +
                    '<p>Open this page once while online so it can be cached.</p>',
                  { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 }
                )
            )
        )
    );
  }
});
