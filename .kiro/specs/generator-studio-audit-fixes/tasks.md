# Implementation Plan: Generator Studio audit fixes (GS-03, GS-04, GS-09, GS-12, GS-20, draft)

## Overview

Each task is one Studio problem, done in the library that owns the rule first and then wired into
`GeneratorStudioView.tsx`. The worker is not changed. The rule for this change was no new test
files, so new cases went into the existing `compileRunner.test.ts`, `aiPricing.test.ts` and
`generatorStudioHelpers.test.ts`.

## Tasks

- [x] 1. Write append runs as field patches on the fresh bank record (GS-12, audit item 8)
  - [x] 1.1 Add `appendSerialOffset` and `buildExpandBankPatch` to `src/lib/compileRunner.ts`
    - Highest serial number after the type letter, never below the question count
    - Patch from the fresh record: cost and estimate added, lists merged without duplicates,
      no title, code, subject, description, exam date or creation time
    - _Requirements: 1.4, 1.6, 1.7_
  - [x] 1.2 Re-read the bank inside the save transaction in `GeneratorStudioView.tsx`
    - Throw the plain "bank was deleted" error when it is gone, so nothing is inserted
    - `bulkPut`, then count all and parametric questions, then `update` with the patch
    - Write the tutor-profile fields only when they changed in the wizard
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6_
  - [x] 1.3 Number appended questions from `appendSerialOffset` and keep the single cost write
    - _Requirements: 1.7, 1.8_

- [x] 2. Make the estimate and the rate-limit recovery honest (GS-09, audit item 9)
  - [x] 2.1 Add `languageCount`, `promptToolCount`, `PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION` to
    `estimateBankCompilationCost` (replacing `hasTranslations`)
    - _Requirements: 2.1, 2.2_
  - [x] 2.2 Add `translationTargets` and use it for the request body and the Studio's language
    count; pass the prompt-tool count from `effectiveTools`; memoize the estimate
    - _Requirements: 2.3, 6.3_
  - [x] 2.3 Add `CompileRateLimitError` and `rateLimitFallbackModelId`; drop the fixed prices
    from the 429 message and the recovery button; price the button with the live estimate
    - Status 429 counts as a rate limit even when the error text does not say so
    - _Requirements: 2.4, 2.5, 2.6_
  - [x] 2.4 Fall back to `/api/models` when the direct catalog fetch rejects
    - _Requirements: 2.7_

- [x] 3. Spread images across batches (GS-04, audit item 10)
  - [x] 3.1 Add `IMAGES_PER_COMPILE_BATCH` and `compileImageUsage` to `src/lib/aiPricing.ts`, and
    bill image tokens per copy sent
    - _Requirements: 3.4_
  - [x] 3.2 Add `imagesForBatch` (rotation with wrap-around, top-ups reuse planned batches) and
    send it from `runCompile`
    - _Requirements: 3.1, 3.2, 3.3, 3.6_
  - [x] 3.3 Replace the `totalImages > 3` notice with the "Up to 3 images go with each batch, so
    N of your M images will be used" notice, shown only when images exceed 3 × batches
    - _Requirements: 3.5_

- [x] 4. Chunk scanned-PDF OCR and record its cost (GS-03, audit item 9)
  - [x] 4.1 Render scanned pages as JPEG 0.8 and add `ocrCostUsd` to `ParsedSourceMaterial`
    - _Requirements: 4.1, 4.6_
  - [x] 4.2 Add `OCR_PAGES_PER_REQUEST`, `ocrPageChunks` and `offsetOcrPageLabels`
    - _Requirements: 4.2_
  - [x] 4.3 Rewrite `handleRunOcrOnScannedPdf`: sequential 4-page requests, progress string and
    live region, cost summed on every path, 401-only key hint, empty result keeps the file
    scanned, double-start guard
    - _Requirements: 4.2, 4.3, 4.6, 4.8, 4.9_
  - [x] 4.4 Show the page count, vision model and key billing before the run; disable the
    button when no page rendered; hide the page-range filter after OCR
    - _Requirements: 4.4, 4.5, 4.10_
  - [x] 4.5 Seed the run cost with the materials' `ocrCostUsd` and subtract what was recorded
    after the save
    - _Requirements: 4.7, 1.4_

- [x] 5. Keep a new-bank wizard draft in sessionStorage
  - [x] 5.1 Add `StudioDraft`, `sanitizeStudioDraft`, `readStudioDraft`, `writeStudioDraft` and
    `clearStudioDraft` with guarded storage access
    - _Requirements: 5.2, 5.3, 5.4, 5.7_
  - [x] 5.2 Restore the draft in the state initializers (new banks only) and keep the Settings
    default language unless the draft has a chosen one
    - _Requirements: 5.4, 5.6_
  - [x] 5.3 Save 400 ms after changes and on `pagehide`; clear and stop on Cancel and after a
    successful compile; show the note when the notes are over the cap
    - _Requirements: 5.1, 5.3, 5.5, 5.6_

- [x] 6. Keep typing in the notes box responsive (GS-20)
  - [x] 6.1 Derive the YouTube scan, character total, estimate input and model recommendation
    from `useDeferredValue(pastedText)`, with the scan memoized once
    - _Requirements: 6.1, 6.2, 6.3_
  - [x] 6.2 Remove `customSearchQuery` and `previewResearchCostUsd` and inline their constants
    - _Requirements: 6.4_

- [x] 7. Add the unit cases to the existing test files
  - `compileRunner.test.ts`, `aiPricing.test.ts`, `generatorStudioHelpers.test.ts`; no existing
    assertion changed
  - _Requirements: 1.4, 1.6, 1.7, 2.1, 2.2, 2.4, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 4.2, 5.1, 5.3, 5.4, 5.7_

- [x] 8. Checkpoint: run the gates
  - `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`, `npx vite build`,
    `npm run check:tokens`, plus a throwaway render smoke test outside the repository

- [ ] 9. Follow-up checks outside this change
  - [ ] 9.1 Check OCR on a real scanned PDF with a key: progress, page labels, recorded cost
    - _Requirements: 4.2, 4.3, 4.7_
  - [ ] 9.2 Check in a browser: draft restore after a reload, Cancel clearing it, and the
    rate-limit buttons
    - _Requirements: 2.5, 5.1, 5.5_
  - [ ] 9.3* Add property tests for Properties 1–7 in design.md once new test files are allowed
    - _Requirements: 1.7, 2.1, 2.2, 3.2, 4.2, 5.4_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.4", "3.1", "4.1", "4.2", "5.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.2", "2.3", "3.2", "4.3", "4.4", "5.2", "6.2"] },
    { "id": 2, "tasks": ["3.3", "4.5", "5.3", "6.1"] },
    { "id": 3, "tasks": ["7", "8"] },
    { "id": 4, "tasks": ["9.1", "9.2", "9.3"] }
  ]
}
```

The library helpers in wave 0 have no dependencies. The Studio wiring in waves 1 and 2 uses them:
3.3 needs `compileImageUsage` and the memoized estimate from 2.2, 4.5 needs the `ocrCostUsd`
written by 4.3, and 5.3 needs the restore from 5.2. Tests and gates run after all code tasks.

## Notes

- Tasks marked with `*` are optional.
- No commits were made; the change is left in the working tree of
  `fix/ui-ux-audit-2026-11-07` for review.
