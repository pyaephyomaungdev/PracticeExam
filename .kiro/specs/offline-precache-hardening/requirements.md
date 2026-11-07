# Requirements Document

## Introduction

This spec covers six open findings from `reports/issue-audit-2026-11-07.md`, section 2, about
offline use, deploy configuration and tooling: B1 (offline precache and pruning, P1 item 3), B5
(KaTeX for the offline print export, item 16), B3 (stale-build reload loop, item 14), B4 (a CSP
whose documented flip would break the app, item 15), B9 (dev server on the LAN and buffered
streams, item 20) and B17 (bundle-size script and CI, P3). It also adds `robots.txt` and
`sitemap.xml` (section 3, Legal/SEO) and fixes the `plans/README.md` links to round reports that
were never committed (P3).

The product promises that exams run 100% offline (README.md, PRODUCT.md). The main goal is that
every chunk an exam can load is cached when the service worker installs, not only the chunks the
student happened to fetch since the last deploy.

## Glossary

- **Service_Worker**: `public/sw.js`, which the build copies to `dist/sw.js`.
- **Precache_List**: `PRECACHE_URLS` in `dist/sw.js`, the build's `/assets/` URLs.
- **Precache_Plugin**: `swPrecacheManifest()` in `vite.config.ts`.
- **Shell_URLs**: `SHELL_URLS` in `public/sw.js`: `/`, `/logo.svg`, `/manifest.webmanifest`,
  `/fonts/fonts.css`, `/katex/katex.min.css` and `/icons/icon-192.png`.
- **Optional_Packages**: `pdfjs-dist`, `pptxgenjs`, `jszip` and `mammoth`, heavy libraries that
  only Studio file parsing and the PPTX/QTI exports load, never an exam.
- **Stale_Build_Recovery**: `src/lib/staleBuildRecovery.ts`.
- **Report_Only_CSP**: the `Content-Security-Policy-Report-Only` header in `public/_headers`.
- **Dev_Server**: `vite dev` with `honoDevMiddleware()` from `vite.config.ts`, which runs the
  Worker app for `/api/*`.
- **Offline_Guard**: `scripts/check-offline-assets.sh` (`npm run check:offline`).
- **CI_Workflow**: `.github/workflows/ci.yml`.

## Requirements

### Requirement 1: Precache every chunk an offline exam can load (B1)

**User Story:** As a student, I want the whole app cached when the service worker installs, so
that an exam opens offline even if I never opened that screen online since the last deploy.

#### Acceptance Criteria

1. WHEN a production build writes its output, THE Precache_Plugin SHALL replace the
   `PRECACHE_URLS` and `BUILD_ID` marker lines in `dist/sw.js` with the sorted JSON list of
   emitted `/assets/` URLs and the first 12 hex characters of the SHA-256 of that list.
2. THE Precache_Plugin SHALL leave out source maps, KaTeX `.ttf` and `.woff` files, assets that
   come from an Optional_Package, and chunks that hold no module reachable from the entry
   without passing through an Optional_Package.
3. IF `dist/sw.js` lacks either marker line, or no file qualifies, THEN THE Precache_Plugin SHALL
   fail the build.
4. WHEN the Service_Worker installs, THE Service_Worker SHALL fetch each Shell_URL and each
   Precache_List URL separately, so that one failed URL does not fail the install.
5. WHEN the Service_Worker installs, THE Service_Worker SHALL revalidate every Shell_URL with the
   server and SHALL skip Precache_List URLs that its asset cache already holds.
6. IF a precache response is not OK, is HTML for a URL other than `/`, or is a redirect for `/`,
   THEN THE Service_Worker SHALL NOT cache it.
7. THE Service_Worker SHALL serve every Shell_URL except `/` cache-first.

### Requirement 2: Prune the assets of earlier builds (B1)

**User Story:** As a student on a phone with little storage, I want files from old builds
removed, so that the cache does not grow with every deploy.

#### Acceptance Criteria

1. WHEN the Service_Worker activates with a non-empty Precache_List, THE Service_Worker SHALL
   delete every `/assets/` entry of its asset cache that is not in the Precache_List.
2. WHILE the Precache_List is empty, THE Service_Worker SHALL NOT delete any `/assets/` entry.
3. THE Service_Worker SHALL keep `CACHE_VERSION = 'practiceexam-v3'`, `skipWaiting()` and
   `clients.claim()`.

### Requirement 3: Offline navigations get the cached shell (B1)

**User Story:** As a student, I want a reload to work offline, so that I can reopen the app with
no network.

#### Acceptance Criteria

1. WHEN a navigation request fails, THE Service_Worker SHALL answer with the cached `/` shell,
   and with the offline page only when no shell is cached.
2. WHEN a navigation succeeds with an OK HTML response, THE Service_Worker SHALL store that
   response as the `/` shell.
3. THE Service_Worker SHALL NOT precache `/index.html`, which Cloudflare Pages redirects to `/`.

### Requirement 4: KaTeX files for the print export (B5)

**User Story:** As a student, I want a printed mock paper to keep its math styling offline, so
that I can print practice papers without a network.

#### Acceptance Criteria

1. WHEN a same-origin GET request for a path under `/katex/` arrives, THE Service_Worker SHALL
   answer from the cache and, on a miss, fetch the file and cache an OK non-HTML response.
2. THE Service_Worker SHALL precache `/katex/katex.min.css` as a Shell_URL.

### Requirement 5: The offline guard checks the built worker

**User Story:** As a maintainer, I want CI to fail when the built worker would not work offline,
so that a broken precache list never ships.

#### Acceptance Criteria

1. IF `dist/sw.js` or `dist/index.html` is missing, THEN THE Offline_Guard SHALL fail.
2. IF the Precache_List in `dist/sw.js` is empty, THEN THE Offline_Guard SHALL fail.
3. IF a JS or CSS file that `dist/index.html` loads, or the `ExamSessionView` or
   `ExamReviewView` chunk, is not in the Precache_List, THEN THE Offline_Guard SHALL fail.
4. IF `dist/sw.js` does not cache `/katex/`, THEN THE Offline_Guard SHALL fail.

### Requirement 6: Stale-build reloads cannot loop (B3)

**User Story:** As a student, I want a deploy whose chunks keep failing to stop reloading my tab,
so that I see an error instead of a page that reloads forever.

#### Acceptance Criteria

1. WHEN the app boots, THE Stale_Build_Recovery SHALL keep the stored reload timestamp.
2. WHEN a chunk fails to load less than 10 seconds after the last recovery reload, THE
   Stale_Build_Recovery SHALL NOT reload.
3. IF reading or writing `sessionStorage` throws, THEN THE Stale_Build_Recovery SHALL NOT reload
   and SHALL NOT throw.
4. WHILE the browser reports that it is offline, THE Stale_Build_Recovery SHALL NOT reload.

### Requirement 7: The Report-Only CSP matches what the app loads (B4)

**User Story:** As an operator, I want the CSP to list what the app really loads, so that
enforcing it later does not break the key check, Drive backup or embeds.

#### Acceptance Criteria

1. THE Report_Only_CSP SHALL stay Report-Only.
2. THE Report_Only_CSP SHALL allow `connect-src` to `https://openrouter.ai`,
   `https://www.googleapis.com`, `https://oauth2.googleapis.com` and
   `https://accounts.google.com/gsi/`.
3. THE Report_Only_CSP SHALL allow `script-src` `https://accounts.google.com/gsi/client`,
   `frame-src` `https://accounts.google.com/gsi/` plus each pe:embed host with its subdomains,
   and `worker-src 'self' blob:`.
4. THE `public/_headers` comment SHALL name what remains before enforcing: a report endpoint
   (`report-to`), and the pe:html artifacts and the jsSandbox worker, which inherit the page
   policy.

### Requirement 8: The dev server stays local and streams (B9)

**User Story:** As a developer, I want the dev server to stay on my machine and to stream chat,
so that my key is not offered to the LAN and streaming behaves as in production.

#### Acceptance Criteria

1. THE Dev_Server SHALL listen on `localhost` unless `VITE_LAN=1` is set.
2. WHEN the Worker app returns a response body, THE Dev_Server SHALL write each chunk to the
   browser as it arrives.
3. IF the browser closes the connection, THEN THE Dev_Server SHALL cancel the Worker response
   stream.
4. IF the Worker app fails before the response headers are sent, THEN THE Dev_Server SHALL answer
   500 with `{ "error": "Internal proxy error" }`.
5. IF the response body fails after the headers are sent, THEN THE Dev_Server SHALL close the
   connection.

### Requirement 9: Scripts and CI (B17)

**User Story:** As a maintainer, I want the guards and CI to fail cleanly and cheaply, so that a
missing build or a superseded push does not waste a run.

#### Acceptance Criteria

1. THE bundle-size guard SHALL print its missing-build message without running a command.
2. THE CI_Workflow SHALL declare `permissions: contents: read` and a concurrency group per
   workflow and ref that cancels superseded runs.
3. THE CI_Workflow SHALL build with `npx vite build` after `npm run typecheck`.
4. THE CI_Workflow SHALL run `npx wrangler deploy --dry-run --outdir .wrangler/dry`.

### Requirement 10: Crawling and the decision log

**User Story:** As the operator, I want crawlers to index only the public pages, and the decision
log to point only at files that exist.

#### Acceptance Criteria

1. THE site SHALL serve `/robots.txt` that disallows `/app`, `/banks/`, `/exams/`, `/settings`,
   `/create`, `/progress` and `/api/`, and names `https://practiceexam.pages.dev/sitemap.xml`.
2. THE site SHALL serve `/sitemap.xml` listing `https://practiceexam.pages.dev/`, `/features`,
   `/privacy` and `/terms`.
3. THE `plans/README.md` SHALL say that the round-7 and round-8 reports were not committed,
   without changing the round records.
