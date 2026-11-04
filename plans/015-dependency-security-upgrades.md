# Plan 015 — Dependency security upgrades: KaTeX 0.19.x, pptxgenjs 4.0.0 pin

Written by improve audit 2026-11-03 against commit `52b012f`. Status: DONE (katex 0.19.1 + pptxgenjs 4.0.0 pinned; @types/katex removed; CDN CSS bumped; tests green; rendering verified in browser)

## Why this matters

`npm audit` (verified 2026-11-03):
- **katex 0.16.47 (installed; `package.json` pins `^0.16.21`) is HIGH (GHSA-238p-pmpm-9mq7,
  affected 0.11.0–0.18.1, fixed 0.19.1)**: existing prototype pollution can bypass KaTeX trust
  restrictions. Output is rendered via `dangerouslySetInnerHTML` (`src/components/MathText.tsx:31,61,83,98`)
  with attacker-controllable input (imported/room-shared bank content, tutor replies), and written
  into a print window (`src/lib/paperExport.ts:30,212`). Fix: upgrade to katex 0.19.x.
- **pptxgenjs 4.0.1** pulls `image-size` 0.6.3–2.0.2 with HIGH infinite-loop DoS advisories
  (JXL/HEIF/ICNS parsers). Fix per audit: pin pptxgenjs **4.0.0** (same major line; 4.0.1-beta
  introduced the vulnerable image-size range).

## Steps

1. `npm install katex@^0.19.0` and `npm install pptxgenjs@4.0.0 --save-exact`. Update
   `@types/katex` if the installed major requires it (check `npm ls @types/katex`; 0.19 ships its
   own types — if so, remove the `@types/katex` devDependency).
2. **Regression-check math rendering**: `npm test` (MathText has the plan-005 LRU cache tests;
   bareLatex/safeMath tests cover the input pipeline). Then run `npm run dev` and visually verify
   in the browser: exam question stems with inline + display math (`/app` → sample bank → take
   exam), a step-by-step derivation in Exam Review, and the landing SampleSheet parametric math.
   KaTeX 0.19 is a major bump — watch for markup/class changes (`.katex-html` etc. are referenced
   in `src/index.css` katex rules ~line 350 and MathText).
3. **Check the CSS source**: `index.html` loads `katex.min.css` from cdn.jsdelivr.net (see
   PERF-05/next-tier for self-hosting). Confirm 0.19's CSS URL/version is still valid on the CDN;
   update the href version if it pins 0.16.x.
4. **Slides export**: run `npx tsx`-less check — `npm test` includes `src/lib/slideExport.test.ts`;
   plus `npm ls image-size` to confirm the advisory range is gone.
5. **Verify**: `npm audit --omit=dev` shows no katex/image-size advisories; `npx tsc -b` clean;
   full `npm test` green; build clean.

## Done criteria

- `npm ls katex` ≥ 0.19.1; `npm ls pptxgenjs` = 4.0.0; `npm audit --omit=dev` clean of these two.
- All tests pass; math renders identically in the browser on the three checked surfaces.

## Escape hatch

If KaTeX 0.19 breaks rendering in ways tests+eyeballs cannot reconcile quickly (output HTML
structure changed enough to break `MathText`/`index.css` assumptions), STOP, revert to 0.16.47,
and report — a targeted upgrade needs its own session rather than a rushed fix.
