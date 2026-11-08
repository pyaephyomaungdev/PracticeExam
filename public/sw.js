/*
 * Offline app shell for PracticeExam.
 *
 * The product promise is that a compiled question bank can be practised with no network at all.
 * All exam data already lives in IndexedDB; this worker makes the *app itself* loadable offline.
 *
 * Install precaches SHELL_URLS plus PRECACHE_URLS, the list of build files that the
 * sw-precache-manifest plugin (vite.config.ts) writes into dist/sw.js. That list leaves out
 * source maps, KaTeX .ttf/.woff copies and the heavy Studio-parsing and export libraries an
 * exam never loads (PDF.js, Mammoth, JSZip, PptxGenJS); those are cached on first use instead.
 *
 * Caching policy:
 *  - `/assets/*`  → cache-first. Vite emits content-hashed filenames, so these are immutable.
 *                   Activate prunes the entries the current build no longer lists.
 *  - `/fonts/*`, `/katex/*` → cache-first. Self-hosted web fonts and the print export's KaTeX
 *                   files. Bump CACHE_VERSION when files under public/fonts or public/katex
 *                   change in place.
 *  - shell files  → cache-first; every install revalidates them.
 *  - navigations  → network-first, falling back to the cached shell so a reload works offline.
 *  - `/api/*`     → never cached. AI responses are not reproducible and must not be replayed.
 *
 * Updates: only the very first install takes over at once (so the app works offline from that
 * visit on). A later build installs and then waits: activating mid-session would prune the open
 * page's unloaded lazy chunks, and offline that strands the student. The app shows "A new
 * version is ready" and its Reload button posts {type: 'SKIP_WAITING'} (applyUpdate in
 * src/lib/serviceWorker.ts); otherwise the new build starts once every tab of the old one closes.
 *
 * Bump CACHE_VERSION whenever cached entries become invalid; old caches are dropped on activate.
 * A bump makes every returning student download the whole precache again, so only bump when a
 * cached entry is really wrong (shell URLs are revalidated on every install anyway).
 */

const CACHE_VERSION = 'practiceexam-v3';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;

// The build rewrites both lines; BUILD_ID (a hash of the list) names the build this worker
// precaches. Unbuilt copies keep the defaults and precache and prune nothing.
const BUILD_ID = 'dev'; // __BUILD_ID__
const PRECACHE_URLS = []; // __PRECACHE_MANIFEST__

// No '/index.html': Pages 308-redirects it to '/', and navigations refuse redirected responses.
const SHELL_URLS = [
  '/',
  '/logo.svg',
  '/manifest.webmanifest',
  '/fonts/fonts.css',
  // Noto Sans Myanmar, Myanmar subset (every weight in fonts.css uses this one file). Without it
  // a Myanmar bank first opened offline fell back to a system font, or to boxes on phones that
  // have none. Padauk is not precached: its faces cover the same characters and sit after Noto
  // in every font stack, so they never render while Noto is available (cached on use instead).
  '/fonts/AlZZ_y1ZtY3ymOryg38hOCSdOnFq0FP9_gnYM_ME0QeqLzzW6GJXTxJ5K2vF.woff2',
  '/katex/katex.min.css',
  '/icons/icon-192.png'
];

const isHtml = (response) => (response.headers.get('content-type') ?? '').includes('text/html');

// Pages answers a missing file with the SPA shell (200, text/html), so only '/' may be HTML,
// and '/' must not be a redirect, or the navigation fallback could not use it.
function precache(cache, url, init) {
  return fetch(new Request(url, init)).then((response) => {
    const usable = url === '/' ? isHtml(response) && !response.redirected : !isHtml(response);
    if (!response.ok || !usable) {
      throw new Error(`Not precached: ${url} (HTTP ${response.status})`);
    }
    return cache.put(url, response);
  });
}

self.addEventListener('install', (event) => {
  // No active worker means this is the first install: take over straight away. An update
  // waits for SKIP_WAITING (see the header comment).
  const firstInstall = !self.registration.active;
  // allSettled per URL: one missing file must not fail the whole install.
  event.waitUntil(
    Promise.all([
      // Shell files keep their names across deploys, so revalidate them on every install.
      caches
        .open(SHELL_CACHE)
        .then((cache) =>
          Promise.allSettled(SHELL_URLS.map((url) => precache(cache, url, { cache: 'no-cache' })))
        ),
      // Hashed files never change: download only the ones an earlier build did not cache.
      caches
        .open(ASSET_CACHE)
        .then((cache) =>
          Promise.allSettled(
            PRECACHE_URLS.map((url) => cache.match(url).then((hit) => hit || precache(cache, url)))
          )
        )
    ]).then(() => (firstInstall ? self.skipWaiting() : undefined))
  );
});

// The page's "Reload" for a waiting update (applyUpdate in src/lib/serviceWorker.ts).
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// Drops /assets/ entries the current build does not list. A tab still running the previous
// build loses its unloaded lazy chunks; online, staleBuildRecovery reloads it into this one.
function pruneStaleAssets() {
  if (PRECACHE_URLS.length === 0) return undefined;
  const current = new Set(PRECACHE_URLS);
  return caches.open(ASSET_CACHE).then((cache) =>
    cache.keys().then((requests) =>
      Promise.all(
        requests
          .filter((request) => {
            const { pathname } = new URL(request.url);
            return pathname.startsWith('/assets/') && !current.has(pathname);
          })
          .map((request) => cache.delete(request))
      )
    )
  );
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => !key.startsWith(CACHE_VERSION)).map((key) => caches.delete(key))
        )
      )
      .then(pruneStaleAssets)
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

  // Immutable build output and self-hosted fonts/KaTeX: serve from cache, fill on first miss.
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/katex/')
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            // A stale deploy makes Pages answer a missing chunk with the SPA shell
            // (200, text/html). Caching that would poison the asset cache with HTML;
            // the client-side stale-build recovery reloads into the fresh build instead.
            if (response.ok && !isHtml(response)) {
              const copy = response.clone();
              // waitUntil keeps the cache write alive if the worker terminates early.
              event.waitUntil(caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)));
            }
            return response;
          })
      )
    );
    return;
  }

  // Precached shell files (logo, manifest, icon); '/' is only served to navigations below.
  if (request.mode !== 'navigate' && url.pathname !== '/' && SHELL_URLS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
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
          // (round 7 P3 in plans/README.md; the /assets branch already had this check).
          if (response.ok && isHtml(response)) {
            const copy = response.clone();
            event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)));
          }
          return response;
        })
        .catch(() =>
          caches
            .match('/')
            .then(
              (cached) =>
                cached ||
                new Response(
                  '<!doctype html><html lang="en"><meta charset="utf-8">' +
                    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
                    '<title>Practice Exam is offline</title>' +
                    '<body style="font-family:system-ui;padding:2rem;line-height:1.5">' +
                    '<h1>Practice Exam is offline</h1>' +
                    '<p>Connect to the internet and reload. The app has to open once online ' +
                    'before it works offline.</p>',
                  { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 }
                )
            )
        )
    );
  }
});
