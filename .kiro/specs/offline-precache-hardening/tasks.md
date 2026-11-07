# Implementation Plan: Offline precache and deploy hardening (B1, B3, B4, B5, B9, B17)

## Overview

Each task is one audit finding, done in the file that owns the behaviour. The precache plugin
comes first because the worker, the offline guard and the browser checks all depend on the list
it writes. The project rule for this change was no new test files, so verification uses the
existing suites, the standard gates and throwaway browser checks.

## Tasks

- [x] 1. Write the build's asset list into the service worker (B1)
  - [x] 1.1 Add `swPrecacheManifest()` (`apply: 'build'`, `writeBundle`) to `vite.config.ts`
    - Module-graph walk from the entries that stops at `pdfjs-dist`, `pptxgenjs`, `jszip` and
      `mammoth`; drop `.map` and KaTeX `.ttf`/`.woff`; sorted list; SHA-256 build id; log count
      and size; `this.error` on a missing marker or an empty list
    - _Requirements: 1.1, 1.2, 1.3_
  - [x] 1.2 Add the `BUILD_ID` and `PRECACHE_URLS` marker lines to `public/sw.js`
    - _Requirements: 1.1_

- [x] 2. Precache, prune and serve offline in `public/sw.js` (B1, B5)
  - [x] 2.1 Replace `SHELL_URLS` with `/`, `/logo.svg`, `/manifest.webmanifest`,
    `/fonts/fonts.css`, `/katex/katex.min.css`, `/icons/icon-192.png`
    - _Requirements: 3.3, 4.2_
  - [x] 2.2 Install with `Promise.allSettled` per URL through `precache()`: shell URLs with
    `cache: 'no-cache'`, list URLs only when missing from the asset cache; reject non-OK,
    misplaced HTML and a redirected `/`
    - _Requirements: 1.4, 1.5, 1.6_
  - [x] 2.3 Add `pruneStaleAssets()` to activate, skipped for an empty list; keep
    `CACHE_VERSION`, `skipWaiting()` and `clients.claim()`
    - _Requirements: 2.1, 2.2, 2.3_
  - [x] 2.4 Serve `/katex/` cache-first next to `/assets/` and `/fonts/`, and the shell files
    other than `/` cache-first
    - _Requirements: 1.7, 4.1_
  - [x] 2.5 Store successful navigations under `/` and fall back to `caches.match('/')`
    - _Requirements: 3.1, 3.2_

- [x] 3. Extend the offline guard (B1, B5)
  - [x] 3.1 Check `dist/sw.js` in `scripts/check-offline-assets.sh`: present, non-empty list,
    every file `dist/index.html` loads, both exam chunks, and the `/katex/` rule
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

- [x] 4. Stop the stale-build reload loop (B3)
  - [x] 4.1 Remove the boot-time `sessionStorage.removeItem` and wrap the guard's read and write
    in one `try` that skips the reload on failure
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [x] 5. Make the Report-Only CSP match the app (B4)
  - [x] 5.1 Add the GIS, OpenRouter, Google API and pe:embed origins and `worker-src 'self' blob:`
    to `public/_headers`; keep the header Report-Only
    - _Requirements: 7.1, 7.2, 7.3_
  - [x] 5.2 Rewrite the comment: origins by directive with their source files, and the steps
    left before enforcing (report endpoint; pe:html and jsSandbox inherit the policy)
    - _Requirements: 7.4_

- [x] 6. Keep the dev server local and streaming (B9)
  - [x] 6.1 `server.host`: `true` only with `VITE_LAN=1`, otherwise `'localhost'`
    - _Requirements: 8.1_
  - [x] 6.2 Forward the Worker body chunk by chunk, cancel it when the browser closes, destroy
    the connection on a mid-stream failure, keep the 500 JSON before headers
    - _Requirements: 8.2, 8.3, 8.4, 8.5_

- [x] 7. Fix the scripts and CI (B17)
  - [x] 7.1 Plain quotes in the `check-bundle-size.sh` error message
    - _Requirements: 9.1_
  - [x] 7.2 Add `permissions` and `concurrency` to `.github/workflows/ci.yml`, build with
    `npx vite build`, and add the `wrangler deploy --dry-run` step (verified without
    credentials or network)
    - _Requirements: 9.2, 9.3, 9.4_

- [x] 8. Crawling files and the decision log
  - [x] 8.1 Add `public/robots.txt` and `public/sitemap.xml`
    - _Requirements: 10.1, 10.2_
  - [x] 8.2 Say in `plans/README.md` that the round-7 and round-8 reports were not committed
    - _Requirements: 10.3_

- [x] 9. Checkpoint: run the gates and the browser checks
  - `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`, `npx vite build`,
    `npm run check:tokens`, `npm run check:size`, `npm run check:offline`,
    `npx wrangler deploy --dry-run --outdir .wrangler/dry`
  - Headless Chrome against a Pages-like server: install, offline exam, deploy update with
    prune, upgrade from the old worker

- [ ] 10. Follow-up work outside this change
  - [ ] 10.1 Update the README CI and dev-server lines (README.md was outside this change)
    - _Requirements: 8.1, 9.4_
  - [ ] 10.2 Decide whether to precache the web fonts (862 kB) and the print export's KaTeX
    fonts (260 kB)
    - _Requirements: 1.2, 4.1_
  - [ ] 10.3 Before enforcing the CSP: add a report endpoint, and move pe:html artifacts and the
    jsSandbox worker to a URL with its own header
    - _Requirements: 7.4_
  - [ ] 10.4* Add property tests for Properties 1–6 in design.md once new test files are allowed
    - _Requirements: 1.1, 1.2, 2.1, 6.2, 8.2_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "4.1", "5.1", "5.2", "6.1", "6.2", "7.1", "8.1", "8.2"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "3.1", "7.2"] },
    { "id": 2, "tasks": ["9"] },
    { "id": 3, "tasks": ["10.1", "10.2", "10.3", "10.4"] }
  ]
}
```

Tasks 2.x read the list that 1.1 writes, and 3.1 checks it. Task 7.2 runs the guards from 3.1 in
CI. The checkpoint (9) runs after everything else in this change.

## Notes

- Tasks marked with `*` are optional.
- No commits were made; the change is left in the working tree of
  `fix/ui-ux-audit-2026-11-07` for review.
