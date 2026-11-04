# Plan 017 — Bundle diet: unbundle React Flow, JSZip, and Study-mode UI from the entry chunk

Written by improve audit 2026-11-03 against commit `52b012f`. Status: DONE (entry 703->452 kB, vendor-react 451->264 kB, vendor-flow lazy 185 kB, flashcardSchedule warning gone)

## Why this matters

First load is ~1.58 MB JS (534 kB gzip) + 95 kB CSS, all `modulepreload`ed. Three verified,
low-risk splits take roughly 300–400 kB raw (~100+ kB gzip) off it for features most visits never
touch:
- **@xyflow/react (~368 kB of the 451 kB vendor-react chunk!)** — `vite.config.ts:84`'s
  `id.includes('/react/')` accidentally matches `@xyflow/react/...` paths, forcing the canvas
  library into the eagerly-loaded vendor chunk although its only consumer is the lazy
  `stepFlowCanvas` route (and the tool is `defaultEnabled: false` in `src/tools/registry.ts`).
- **JSZip (~95-100 kB)** — statically imported by `src/tools/qtiExporter.ts`, which BankView
  statically imports (BankView.tsx:34-35), so it lands in the entry chunk for a rare LMS-export
  click. The repo already uses the right pattern elsewhere (`slideExport.ts:127` dynamic-imports
  pptxgenjs).
- **Study-mode UI** — `App.tsx:24` statically imports `StudyWorkspaceView` (1,580 lines), which
  pulls `StudyChatPanel` (2,797 lines), `StudyRoomPanel`, `ChatFlashcards`, `ChatAttachments` into
  the entry chunk. Every other route is already lazy (`App.tsx:47-53`).
- Companion cleanup: `src/lib/flashcards.ts:175` dynamically imports `./flashcardSchedule`, but
  static importers (FlashcardReview, StudyWorkspaceView, chatTools) defeat the split — build warns
  "dynamic import will not move module into another chunk".

## Steps

1. **vendor-flow chunk** (`vite.config.ts` manualChunks): BEFORE the react-router/react rule add
   `if (id.includes('@xyflow/react')) return 'vendor-flow';`. Rebuild and verify `vendor-react`
   shrinks by ~350-400 kB and a new `vendor-flow-*.js` appears, loaded only with the
   stepFlowCanvas lazy chunk (check `dist/index.html` modulepreloads no longer list vendor-flow).
2. **Lazy JSZip**: in `src/tools/qtiExporter.ts`, replace the top-level
   `import JSZip from 'jszip'` with an in-function `const JSZip = (await import('jszip')).default`
   at each use site (check giftExporter.ts's re-import path too — it imports from qtiExporter, so
   one lazy point may cover both; keep the exported function signatures async — callers already
   `await`). Verify: build no longer shows jszip markers in `index-*.js` (grep dist) and the QTI
   export still works (tests: `src/lib/paperExport.test.ts` neighborhood; run the QTI-related test
   if present — `grep -rn qti src/**/*.test.ts`).
3. **Lazy Study route** (App.tsx): convert the static `import { StudyWorkspaceView }` at :24 to
   `const StudyWorkspaceView = lazy(() => import('./components/StudyWorkspaceView').then(m => ({ default: m.StudyWorkspaceView })))`
   and wrap its `<Route>` in `<Suspense fallback={<RouteFallback />}>` exactly like the existing
   lazy routes (App.tsx:47-53 pattern; named export needs the `.then` mapping). Verify the wiring
   tests (`StudyWorkspaceView.wiring.test.ts`) still pass — they read source text, so confirm they
   don't assert on App.tsx's import style.
4. **flashcardSchedule** (`src/lib/flashcards.ts:175`): make it a plain static import (the split
   never worked) — removes the build warning. (If the dynamic import was protecting a cycle,
   STOP and report.)
5. **Verify**: `npx tsc -b`; `npm test`; `npm run build` with **no chunk-size warning about mixed
   dynamic/static flashcardSchedule**; record new sizes: entry chunk target ≤ ~550 kB raw, and
   list the before/after in the plan file (append an "Executed" note).

## Done criteria

- `vendor-flow` exists and is NOT modulepreloaded; jszip not in the entry chunk; Study route lazy
  with Suspense fallback; build warning gone; all tests green.
- Net: entry chunk measurably smaller (record numbers).

## Out of scope

Katex lazy-loading + CSS self-hosting (PERF-05, next-tier — MED risk); exam-timer extraction
(PERF-04); marketing-route lazy split (optional follow-up to step 3).

## Escape hatch

If the StudyWorkspaceView lazy conversion breaks the exam-session surface (it also imports
StudyChatPanel — both routes would then load their own copy unless Vite dedupes; verify only one
StudyChatPanel chunk is emitted), STOP and report instead of shipping duplicate chunks.
