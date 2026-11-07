# Design Document

## Overview

The service worker used to precache only `/`, `/index.html` and `/logo.svg`, and cached
`/assets/` and `/fonts/` files only when a page happened to request them. An exam chunk that was
never fetched since the last deploy therefore failed offline, and old hashed files were never
removed. The fix moves the knowledge of "which files exist" to build time: a small Vite plugin
writes the build's asset list into `dist/sw.js`, and the worker precaches that list on install
and prunes everything else on activate.

The other findings are contained edits in the file that owns the behaviour: the stale-build
guard, the Report-Only CSP, the dev server, the guards and CI, and two new public files.

Files changed:

| Finding | Files |
|---|---|
| B1 precache and prune | `vite.config.ts`, `public/sw.js`, `scripts/check-offline-assets.sh` |
| B5 KaTeX offline | `public/sw.js`, `scripts/check-offline-assets.sh` |
| B3 reload loop | `src/lib/staleBuildRecovery.ts` |
| B4 CSP | `public/_headers` |
| B9 dev server | `vite.config.ts` |
| B17 scripts and CI | `scripts/check-bundle-size.sh`, `.github/workflows/ci.yml` |
| Crawling, decision log | `public/robots.txt`, `public/sitemap.xml`, `plans/README.md` |

## Architecture

```mermaid
flowchart LR
  subgraph Build["vite build"]
    Bundle[Rollup bundle] --> Plugin["swPrecacheManifest (writeBundle)"]
    Public["public/sw.js copied to dist/sw.js"] --> Plugin
    Plugin -->|PRECACHE_URLS + BUILD_ID| DistSW[dist/sw.js]
  end
  subgraph Browser
    Install[install] -->|"Shell_URLs (no-cache) + missing Precache_List URLs"| Caches[(shell + asset caches)]
    Activate[activate] -->|"delete /assets/ entries not in the list"| Caches
    Fetch[fetch] -->|"/assets/, /fonts/, /katex/, shell files: cache-first"| Caches
    Fetch -->|"navigations: network-first, then cached '/'"| Caches
  end
  DistSW --> Install
```

Vite copies `public/` into `dist/` before Rollup writes the bundle, so `dist/sw.js` exists when
the plugin's `writeBundle` hook runs. Only the two marker lines change; the rest of the file is
byte-identical to `public/sw.js`.

## Components and Interfaces

### `vite.config.ts`: `swPrecacheManifest()` (build only)

- `offlineModuleIds(ctx)` walks the module graph from every entry module through static and
  dynamic imports, and does not enter modules whose id is under an Optional_Package
  (`OPTIONAL_PACKAGE`). Chunk names and facades are not reliable for this: Mammoth lands in an
  `index-*.js` chunk whose `facadeModuleId` is `null`, and the JSZip core is a shared chunk.
- `isPrecacheable(file, offline)` drops `.map` files and KaTeX `.ttf`/`.woff` files, drops assets
  whose `originalFileNames` are under an Optional_Package (the PDF.js worker), and keeps a
  chunk when any of its modules is in the offline set (or it has no modules).
- `writeBundle` filters the bundle to files under `build.assetsDir`, sorts the URLs, hashes them
  (SHA-256, first 12 hex characters), replaces the marker lines and logs
  `sw.js precache: <n> files, <kB> kB (build <id>)`. It calls `this.error` when a marker is
  missing or no file qualifies.

### `public/sw.js`

- Marker lines: `const BUILD_ID = 'dev'; // __BUILD_ID__` and
  `const PRECACHE_URLS = []; // __PRECACHE_MANIFEST__`. Unbuilt copies keep the defaults.
- `SHELL_URLS`: `/`, `/logo.svg`, `/manifest.webmanifest`, `/fonts/fonts.css`,
  `/katex/katex.min.css`, `/icons/icon-192.png`. `/index.html` is gone: Pages 308-redirects it
  and navigations refuse redirected responses.
- `precache(cache, url, init)` fetches one URL and caches it only when the response is OK and of
  the right kind: `/` must be HTML and not redirected; every other URL must not be HTML, because
  Pages answers a missing file with the SPA shell.
- `install`: `Promise.allSettled` per URL. Shell_URLs use `cache: 'no-cache'` (revalidation,
  usually a 304). Precache_List URLs are skipped when the asset cache already holds them, since
  hashed names never change. Then `skipWaiting()`.
- `activate`: delete caches whose name does not start with `CACHE_VERSION`, then
  `pruneStaleAssets()` (only when the list is non-empty), then `clients.claim()`.
- `fetch`: `/api/*` is never handled. `/assets/`, `/fonts/` and `/katex/` are cache-first with
  the existing non-OK and HTML guard and `event.waitUntil` for the cache write. Shell_URLs other
  than `/` are cache-first. Navigations are network-first; an OK HTML response is stored as `/`,
  and a failure is answered with the cached `/`, or the offline page.

### `src/lib/staleBuildRecovery.ts`

The boot-time `sessionStorage.removeItem` is removed, so the 10-second cooldown survives the
reload it caused. `reloadIntoFreshBuild` wraps the read and the write in one `try`; if either
throws, it returns without reloading, because a reload without a stored guard could loop.

### `public/_headers`

The Report-Only policy gains `script-src https://accounts.google.com/gsi/client`; `connect-src`
for `openrouter.ai`, `www.googleapis.com`, `oauth2.googleapis.com` (GIS `revoke`) and
`accounts.google.com/gsi/`; a `frame-src` with GIS and the pe:embed hosts (each host and
`*.host`, since a wildcard does not match the bare host); and `worker-src 'self' blob:`. The
comment lists each origin with the file that needs it, and the two steps left before enforcing.

### `vite.config.ts`: dev server

`server.host` is `true` only when `VITE_LAN === '1'`, otherwise `'localhost'`. The middleware
reads the Worker response with a `ReadableStream` reader and writes each chunk; a `close`
listener on the Node response cancels the reader. When the body fails after the headers went
out, the connection is destroyed instead of attempting a second status line.

### Scripts, CI and public files

- `check-bundle-size.sh`: plain quotes in the error message (the backticks ran `npm run build`).
- `check-offline-assets.sh`: after the CDN checks, it requires `dist/sw.js` and
  `dist/index.html`, a non-empty list, every JS/CSS file `index.html` loads, both exam chunks,
  and the `/katex/` rule.
- `ci.yml`: `permissions: contents: read`; `concurrency` on `${{ github.workflow }}-${{ github.ref }}`
  with `cancel-in-progress: true`; `npx vite build` instead of `npm run build`; a
  `wrangler deploy --dry-run` step.
- `public/robots.txt` and `public/sitemap.xml` use the origin the code already sends as
  `HTTP-Referer`, `https://practiceexam.pages.dev`.

## Data Models

- `PRECACHE_URLS`: a sorted JSON array of root-relative URLs such as `"/assets/index-xxxx.js"`.
  For `HEAD` plus this change: 40 files, 2,164,757 bytes (21 JS/CSS files and 19 KaTeX
  `.woff2`). With the other in-flight changes of the branch: 40 files, 2,178,771 bytes.
- `BUILD_ID`: 12 hex characters, the SHA-256 of the list joined by newlines.
- Caches: `practiceexam-v3-shell` holds the Shell_URLs and the last navigation shell under `/`;
  `practiceexam-v3-assets` holds the Precache_List plus files cached on first use (web fonts,
  KaTeX print files, Optional_Package chunks). `CACHE_VERSION` is unchanged, so existing users
  keep their cached fonts and the first activate prunes their old assets.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These were checked by example in this change (see Testing Strategy). They are candidates for
property-based tests once new test files are allowed.

### Property 1: The list depends only on the bundle

*For any* bundle, the Precache_List is sorted, has no duplicates, and `BUILD_ID` is a pure
function of the list, so two builds with the same output produce the same `dist/sw.js`.

**Validates: Requirements 1.1**

### Property 2: Exclusions are exact

*For any* bundle, no listed URL is a `.map` file, a KaTeX `.ttf` or `.woff` file, or a file that
only an Optional_Package reaches, and every chunk that holds a module reachable from the entry
without an Optional_Package is listed.

**Validates: Requirements 1.2**

### Property 3: One failure never fails the install

*For any* subset of Shell_URLs and Precache_List URLs that fail or return HTML, install still
completes, and every other URL is cached.

**Validates: Requirements 1.4, 1.6**

### Property 4: Prune keeps exactly the current build

*For any* asset cache contents and any non-empty list L, after activate the `/assets/` entries
are a subset of L and no entry outside `/assets/` was removed. For an empty list, nothing is
removed.

**Validates: Requirements 2.1, 2.2**

### Property 5: At most one recovery reload per cooldown

*For any* sequence of chunk failures in one tab session with storage available and the browser
online, two recovery reloads are at least 10 seconds apart; when storage throws, no reload
happens and nothing is thrown.

**Validates: Requirements 6.1, 6.2, 6.3**

### Property 6: The dev proxy forwards the body unchanged

*For any* sequence of body chunks from the Worker app, the bytes written to the browser equal
their concatenation in order, and each chunk is written before the next one is read.

**Validates: Requirements 8.2**

## Error Handling

- The plugin fails the build on a missing marker or an empty list rather than shipping a worker
  that precaches nothing.
- Install failures are per URL (`allSettled`); a non-OK or wrong-type response is not cached.
  Runtime cache fills keep the existing non-OK and HTML guards.
- The stale-build guard fails safe: no stored guard, no reload.
- The dev middleware answers 500 JSON before the headers are sent and destroys the connection
  after, so a failed stream is never presented as complete.

## Testing Strategy

The task did not allow new test files. Verification used the standard gates and throwaway
browser checks kept outside the repository.

- Gates, run on a copy of `HEAD` plus this change (other engineers were editing other files in
  the shared tree): `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`
  (98 files, 1,522 tests), `npx vite build`, `npm run check:tokens`, `npm run check:size`,
  `npm run check:offline`, and `npx wrangler deploy --dry-run --outdir .wrangler/dry` (also
  inside a network namespace with no network).
- Guard failure modes: no `dist/`, an emptied list, a missing `ExamReviewView` entry and a
  missing `/katex/` rule each fail `check:offline` with a specific message; the size guard
  without `dist/` prints its message and runs nothing.
- Browser checks (headless Chrome against a Pages-like server: SPA fallback for unknown paths and
  missing assets, 308 for `/index.html`, and a mode that drops every connection):
  - first online visit to `/app`: both caches hold exactly the 6 Shell_URLs and the 40 listed
    files;
  - server down: `/exams/<id>` loads from the cached shell; the never-fetched `ExamSessionView`
    and `ExamReviewView` chunks import from the cache; `/katex/katex.min.css`, `/fonts/fonts.css`,
    the logo, manifest and icon return 200; `/api/models` fails;
  - server down, full flow: Example bank, Take an exam, Start, Begin the paper renders item 1 of
    11 with KaTeX math;
  - deploy of a second build: only the 13 changed files are downloaded, and after activate the
    asset cache holds no `/assets/` entry outside the new list;
  - upgrade from the old worker: old assets are pruned and offline navigations still get the
    shell.

## Known limits

- The Optional_Packages are not precached, and activate prunes every `/assets/` entry outside the
  list, including their runtime copies. Studio file parsing and the PPTX and QTI exports
  therefore work offline only after one online use since the last deploy.
- Web fonts (`public/fonts`, 21 `.woff2`, 862 kB) and the print export's KaTeX fonts
  (`public/katex/fonts`, 20 `.woff2`, 260 kB) are cached on first use, not precached. A font
  subset the student has not displayed online since install falls back to a system font
  offline; `_headers` marks `/fonts/*` immutable, so the HTTP cache usually covers fonts fetched
  before the worker took control.
- With `skipWaiting`, a tab left open on the previous build loses that build's unloaded lazy
  chunks when the new worker activates. Online, stale-build recovery reloads it; offline, that
  route fails until the next online load.
- The CSP cannot be enforced as written until pe:html artifacts (`srcdoc` inline scripts) and the
  jsSandbox worker (`new Function`) stop inheriting the page policy, or script-src accepts
  `'unsafe-inline' 'unsafe-eval'`, and until a report endpoint exists.
- If a page boot takes longer than the 10-second cooldown, a chunk that always fails can still
  reload the tab once per boot.
