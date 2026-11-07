# Implementation Plan: Myanmar scanned and legacy-encoded PDF ingestion

## Overview

Text correctness comes first because every later step depends on it: the normalizer, digits and
Zawgyi handling. Then page analysis and rendering, the worker contract, caching, and finally the
Studio UI. On-device OCR is last and only ships if it passes the harness.

## Tasks

- [x] 0. Default OCR to a vision model
  - `DEFAULT_VISION_SUB_AGENT_MODEL_ID` (`src/lib/aiPricing.ts`) is used for `visionModel` in
    `GeneratorStudioView.tsx` and for the vision estimate. A test pins it to the first entry of
    `SUB_AGENT_VISION_MODELS`.
  - _Requirements: 6.7_

- [ ] 1. Myanmar text utilities
  - [ ] 1.1 Add `myanmar-tools` and create `src/lib/myanmarText.ts`: detect, convert, normalize,
    map digits, script stats, legacy-Latin check
    - _Requirements: 2.1, 2.2, 10.1, 10.2_
  - [ ]* 1.2 Property tests for Properties 2, 3 and 4
    - _Requirements: 2.1, 10.1, 10.2_
  - [ ] 1.3 Use the normalizer in `answerMatching.ts`, `safeMath` input, `examScoring.ts` short
    answers, `semanticRubric.ts`, the compile duplicate check, bank search and `lookup_bank`
    - _Requirements: 10.1, 10.2, 10.3_
  - [ ] 1.4 Add the `wrong_script` issue to `translationQuality.ts`, plus a client re-check before
    saving
    - _Requirements: 10.4_

- [ ] 2. Page analysis
  - [ ] 2.1 Create `src/lib/pdf/pageAnalysis.ts` with the statuses and named thresholds
    - _Requirements: 1.1, 1.2, 3.1_
  - [ ] 2.2 Replace the per-file `isScannedPdf` in `documentParser.ts` with page statuses, and keep
    real page numbers when a page fails
    - _Requirements: 1.1, 1.4_
  - [ ] 2.3 Convert Zawgyi in text pages, DOCX, TXT/MD and pasted notes, with a before/after
    preview and "Keep original"
    - _Requirements: 2.2, 2.3, 2.4_

- [ ] 3. Rendering
  - [ ] 3.1 Create `src/lib/pdf/pageRender.ts`: DPI, long-edge cap, grayscale, size budget, blank
    detection
    - _Requirements: 4.1, 4.4_
  - [ ] 3.2 Rotation per page, EXIF orientation for photos, and grouping photos into one document
    - _Requirements: 4.3, 4.5_
  - [ ] 3.3 Render in chunks and release images; remove the 30-page up-front render
    - _Requirements: 4.6, 5.1_

- [ ] 4. Worker OCR contract
  - [ ] 4.1 Versioned OCR prompt `ocr@2` in the prompt registry; per-page request and response with
    real page numbers
    - _Requirements: 6.1, 6.2, 6.3_
  - [ ] 4.2 Throw instead of returning `''`; no image-stripping retry on OCR; 400 for text-only
    models, with an allowlist for vision models such as Mistral Small 3.2; in the compile path,
    swap a missing or text-only vision model for the default vision model
    - _Requirements: 6.5, 6.6, 6.8_
  - [ ] 4.3 Per-key rate limit that applies with the student's own key, MIME and size caps, 4 pages
    per request, 90 s timeout
    - _Requirements: 9.1, 9.2, 9.3_
  - [ ] 4.4 Route tests with mocked OpenRouter for the contract, error statuses and caps
    - _Requirements: 6.3, 6.5, 6.6, 9.1, 9.2_

- [ ] 5. Cache and runner
  - [ ] 5.1 Dexie version 6 with the `ocrPages` table, plus SHA-256 file hashing
    - _Requirements: 7.1_
  - [ ] 5.2 `src/lib/ocr/ocrRunner.ts`: resume, write each page as it arrives, cost per page, abort
    - _Requirements: 7.2, 7.3, 7.4_
  - [ ] 5.3 Show the cache size in Settings and add "Clear stored OCR results"
    - _Requirements: 7.5_
  - [ ]* 5.4 Property tests for Properties 5 and 6
    - _Requirements: 7.1, 7.2_

- [ ] 6. Studio UI
  - [ ] 6.1 `ScannedPagesPanel`: page strip, selection, "Text looks wrong", cost and upload
    preview, Run / Resume
    - _Requirements: 1.3, 1.5, 3.2, 5.1, 5.2, 5.3, 5.4, 12.1_
  - [ ] 6.2 `PageReviewDialog`: image beside editable text, flagged pages first, high-detail retry
    - _Requirements: 4.2, 8.1, 8.2, 8.3, 8.4_
  - [ ] 6.3 Validate results: convert Zawgyi or mark `wrong_script`
    - _Requirements: 6.4_

- [ ] 7. Checkpoint
  - Run all gates
  - Browser check with real scanned Myanmar PDFs (mixed file, phone photos, Win Innwa, reload
    mid-run, resume)
  - Record the harness OCR baseline (spec 3, task 4)

- [ ] 8. On-device OCR (decision gate)
  - [ ] 8.1 Measure Tesseract.js `mya+eng` against the default cloud model on the harness OCR suite
    - _Requirements: 11.1_
  - [ ] 8.2 Only if 8.1 passes: lazy engine, size notice, "Please review" labels, Privacy Policy
    line
    - _Requirements: 11.1, 11.2, 11.3, 12.2_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "4.1", "5.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "2.2", "3.2", "3.3", "4.2", "4.3", "5.2"] },
    { "id": 2, "tasks": ["2.3", "4.4", "5.3", "5.4", "6.1"] },
    { "id": 3, "tasks": ["6.2", "6.3"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8.1"] },
    { "id": 6, "tasks": ["8.2"] }
  ]
}
```

- 1.3, 1.4 and 2.3 need the normalizer from 1.1.
- 2.2 uses the analyzer from 2.1.
- 3.3 and 5.2 need the renderer (3.1) and the cache (5.1).
- 6.1 needs the analyzer, runner and new worker contract.
- 8.2 waits for the measurement in 8.1.

## Notes

- Tasks marked with `*` are optional.
- Fixtures and the OCR suite come from `ai-quality-harness` tasks 1–4.
