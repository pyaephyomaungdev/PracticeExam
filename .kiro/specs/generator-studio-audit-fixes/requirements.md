# Requirements Document

## Introduction

This spec covers the Generator Studio findings in `reports/issue-audit-2026-11-07.md`, section 2
(items 8, 9 and 10), with the Studio notes GS-03, GS-04, GS-09, GS-12 and GS-20, plus a wizard
draft that survives a page refresh. The Studio is the two-step wizard at `/create` (new bank) and
`/banks/:id/expand` (append to an existing bank). It compiles study material into a question bank
through the worker's `/api/generate-questions` and `/api/vision-ocr` routes.

Only client code changes. The worker (`worker/**`) is left as it is: it reads at most 3 images per
generate request, accepts at most 20 MB per OCR request, and translates every question into each
language listed in `body.languages`.

Constraints that apply to every requirement:

- The compiler surfaces keep their technical voice (PRODUCT.md "Intentional Voice");
  student-facing messages are plain.
- UI uses the token classes from `src/index.css`: no raw hex, no native select, alert or confirm.
- A compile writes the bank's cost once, at save time (plans/README.md decision D3: no
  per-batch `addBankCost`).

## Glossary

- **Studio**: `src/components/GeneratorStudioView.tsx` and the libraries it calls.
- **Runner**: `runCompile` in `src/lib/compileRunner.ts`, the paid batch loop.
- **Estimator**: `estimateBankCompilationCost` in `src/lib/aiPricing.ts`.
- **Catalog fetch**: `fetchOpenRouterModelCatalog` in `src/lib/aiPricing.ts`.
- **Parser**: `src/lib/documentParser.ts`.
- **Append run**: a compile started from `/banks/:id/expand`, where `appendToBank` is set.
- **Planned batches**: `ceil(questionCount / 10)`. Top-up batches may follow when questions are
  dropped.
- **Prompt tool**: a `TOOL_REGISTRY` entry with `kind: 'prompt'`, shown with the +TOKENS badge.
- **Translation targets**: the `{ code, name }` languages a compile sends in `body.languages`.
- **Draft**: the new-bank wizard inputs saved in `sessionStorage`.

## Requirements

### Requirement 1: Expand-bank write integrity (GS-12, audit item 8)

**User Story:** As a student adding questions to an existing bank, I want the save to build on the
bank as it is stored at that moment, so that spend and edits recorded meanwhile are kept and
question codes never repeat.

#### Acceptance Criteria

1. WHEN an append run reaches the save step, THE Studio SHALL re-read the bank record inside the
   same IndexedDB transaction that inserts the new questions.
2. IF the bank record no longer exists at save time, THEN THE Studio SHALL abort the transaction
   without inserting any question and SHALL show a plain error saying that the bank was deleted
   and the new questions were not saved.
3. WHEN an append save succeeds, THE Studio SHALL write field patches with
   `db.questionBanks.update` instead of a whole-record `put`.
4. WHEN an append save succeeds, THE Studio SHALL set `actualCostUsd` to the value read inside the
   transaction plus the run's total cost (scanned-PDF OCR, research pass and batches).
5. WHEN an append save succeeds, THE Studio SHALL count `questionCount` and `parametricCount` from
   the questions table after the insert, and SHALL set `updatedAt`.
6. WHEN an append save succeeds, THE Studio SHALL leave `title`, `code`, `subject`, `description`,
   `examDate` and `createdAt` out of the patch, and SHALL include `studentFamiliarity` or
   `studentHobby` only when the student changed that field in the wizard.
7. WHEN an append run numbers its questions, THE Runner SHALL start after the highest serial
   number already in the bank (the digits after the type letter) and never below the bank's
   question count.
8. WHEN any compile saves, THE Studio SHALL record the run's cost in that single save write and
   SHALL NOT call `addBankCost` per batch.

### Requirement 2: Honest cost estimate and rate-limit recovery (GS-09, audit item 9)

**User Story:** As a student choosing compile options, I want the estimate to grow with the
languages and tools I turn on, and recovery prices to be live, so that the number I see matches
what I will pay.

#### Acceptance Criteria

1. WHEN the Estimator receives `languageCount`, THE Estimator SHALL multiply the translation output
   tokens by that count, where 0 means English-only output.
2. WHEN the Estimator receives `promptToolCount`, THE Estimator SHALL add
   `PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION` (25, documented as an estimate) output tokens per
   question for each active prompt tool.
3. WHEN the Studio computes the estimate, THE Studio SHALL pass the prompt tools from the
   `effectiveTools` memo and the number of translation targets the compile will send.
4. WHEN a compile stops on an upstream rate limit (HTTP 429 or rate-limit error text), THE Runner
   SHALL throw a `CompileRateLimitError` whose message names one fallback model and contains no
   price.
5. WHEN the rate-limit recovery button is shown, THE Studio SHALL name the same model as the error
   message and, if that model's price is known, SHALL show the live estimate for it.
6. WHEN a fallback model is chosen, THE Studio SHALL pick a model other than the one that hit the
   limit.
7. IF the direct request to `https://openrouter.ai/api/v1/models` rejects or returns a non-OK
   response, THEN THE Catalog fetch SHALL retry through `/api/models`.

### Requirement 3: Images across batches (GS-04, audit item 10)

**User Story:** As a student uploading screenshots, I want my images spread across compile
batches, so that more than the first three reach the model.

#### Acceptance Criteria

1. WHEN batch k is sent, THE Runner SHALL attach images k·3 to k·3+2 of the image list.
2. IF there are fewer images than 3 × planned batches, THEN THE Runner SHALL wrap the indices
   around the list, so that each batch carries up to 3 different images and every image is used at
   least once.
3. WHEN a top-up batch with index i ≥ planned batches is sent, THE Runner SHALL attach the images
   of planned batch (i mod planned batches).
4. WHEN the Estimator prices images, THE Estimator SHALL bill 900 tokens per image copy sent, which
   is 900 × planned batches × min(image count, 3).
5. WHILE the image count exceeds 3 × planned batches, THE Studio SHALL show a step-1 notice that
   states how many of the images will be used, and SHALL hide the notice otherwise.
6. WHEN images are distributed, THE Studio SHALL rely on the existing worker contract and SHALL
   NOT require any worker change.

### Requirement 4: Scanned-PDF OCR (GS-03, audit item 9)

**User Story:** As a student with a scanned PDF, I want OCR to send small requests, show its
progress and record what it cost, so that long scans work and the bank's spend is complete.

#### Acceptance Criteria

1. WHEN a scanned page is rendered, THE Parser SHALL encode it with
   `canvas.toDataURL('image/jpeg', 0.8)`.
2. WHEN OCR runs, THE Studio SHALL send sequential `/api/vision-ocr` requests of at most 4 pages
   and SHALL join the text in page order, shifting the worker's per-request page labels to real
   page numbers.
3. WHILE OCR runs, THE Studio SHALL show progress such as "Reading pages 5–8 of 20…" and SHALL
   expose it in a polite live region.
4. WHEN a scanned PDF is listed, THE Studio SHALL show, before any request, how many page images
   OCR will send and to which vision model, billed to the student's OpenRouter key.
5. IF no page of a scanned PDF could be rendered, THEN THE Studio SHALL disable the OCR button and
   say why.
6. WHEN OCR responses return `costUsd`, THE Studio SHALL sum it on the material as `ocrCostUsd`,
   including requests made before a failure.
7. WHEN a bank is saved, THE Studio SHALL add the materials' `ocrCostUsd` to the run cost once, and
   SHALL NOT count the same OCR spend again in a later compile from the same page.
8. IF an OCR request fails, THEN THE Studio SHALL mention the OpenRouter key in the error only when
   the response status is 401.
9. IF OCR returns no text, THEN THE Studio SHALL keep the file in the scanned state so the student
   can retry.
10. WHEN OCR succeeds, THE Studio SHALL stop offering the page-range filter for that file, whose
    per-page text layer is empty.

### Requirement 5: Wizard draft survives a refresh

**User Story:** As a student creating a new bank, I want my typed inputs to survive a page
refresh, so that a reload does not lose my work.

#### Acceptance Criteria

1. WHILE a new bank is on step 1 or 2, THE Studio SHALL save the bank title, course code, pasted
   notes, question types, question count, chosen output language, translation languages,
   difficulty, familiarity and hobby to `sessionStorage` under one key, 400 ms after the last
   change and again on `pagehide`.
2. WHEN the draft is written, THE Studio SHALL leave out parsed files, transcripts and keys.
3. IF the pasted notes exceed 200,000 characters, THEN THE Studio SHALL leave the notes out of the
   draft instead of truncating them, and the character counter SHALL say that they will not
   survive a reload.
4. WHEN a new-bank Studio mounts, THE Studio SHALL restore the saved draft, keeping only
   well-formed fields.
5. WHEN a compile succeeds or the student presses Cancel, THE Studio SHALL clear the draft and stop
   saving it.
6. WHILE the Studio is in expand mode, THE Studio SHALL neither read nor write the draft.
7. WHEN the Studio reads, writes or clears the draft, THE Studio SHALL wrap every storage access in
   try/catch.

### Requirement 6: Responsive typing in the notes box (GS-20)

**User Story:** As a student pasting long notes, I want typing to stay responsive, so that the
notes box does not lag.

#### Acceptance Criteria

1. WHEN the pasted notes change, THE Studio SHALL derive the YouTube-link scan, the source
   character total, the estimate input and the model-recommendation input from
   `useDeferredValue(pastedText)`.
2. WHEN the deferred notes change, THE Studio SHALL run the YouTube id extraction once, memoized
   (it ran twice per render).
3. WHEN the Studio renders, THE Studio SHALL reuse the memoized cost estimate unless one of its
   inputs changed.
4. WHEN the dead constant states `customSearchQuery` and `previewResearchCostUsd` are removed, THE
   Studio SHALL inline their constant values so behaviour does not change.
