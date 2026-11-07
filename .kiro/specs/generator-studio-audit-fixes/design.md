# Design Document

## Overview

Six Generator Studio problems are fixed in the client, without touching the worker. The pure
logic moves into the libraries the Studio already uses, so each rule has a unit test:

- `src/lib/compileRunner.ts`: image rotation per batch, translation targets, the append serial
  offset, the append bank patch and a typed rate-limit error.
- `src/lib/aiPricing.ts`: the estimate counts languages, prompt tools and every image copy; the
  catalog fetch falls back to the proxy when the direct request rejects.
- `src/lib/generatorStudioHelpers.ts`: the rate-limit fallback model, OCR request chunks and page
  labels, and the sessionStorage draft.
- `src/lib/documentParser.ts`: JPEG page renders and the `ocrCostUsd` field.
- `src/components/GeneratorStudioView.tsx`: the transactional append save, chunked OCR with
  progress and cost, the draft lifecycle, deferred notes and the updated notices.

Files changed:

| Item | Files |
|---|---|
| GS-12 expand write (audit 8) | `GeneratorStudioView.tsx`, `compileRunner.ts` |
| GS-09 estimate and recovery (audit 9) | `aiPricing.ts`, `compileRunner.ts`, `generatorStudioHelpers.ts`, `GeneratorStudioView.tsx` |
| GS-04 images (audit 10) | `compileRunner.ts`, `aiPricing.ts`, `GeneratorStudioView.tsx` |
| GS-03 OCR (audit 9) | `documentParser.ts`, `generatorStudioHelpers.ts`, `GeneratorStudioView.tsx` |
| Draft | `generatorStudioHelpers.ts`, `GeneratorStudioView.tsx` |
| GS-20 typing | `GeneratorStudioView.tsx` |

`GeneratorStudioAtoms.tsx` and `src/hooks/useYouTubeTranscripts.ts` did not need changes.

## Architecture

### Append save (GS-12)

```mermaid
sequenceDiagram
  participant S as Studio
  participant R as Runner
  participant DB as IndexedDB
  S->>DB: read the bank's questions (stems, serial codes)
  S->>R: runCompile(baseSerialOffset = appendSerialOffset(serials))
  R-->>S: questions, formulaSheet, totalCostUsd (OCR + research + batches)
  S->>DB: transaction rw (questionBanks, questions)
  DB-->>S: fresh = questionBanks.get(id)
  alt bank deleted meanwhile
    S->>DB: throw, transaction aborts, nothing written
  else bank exists
    S->>DB: questions.bulkPut(new questions)
    S->>DB: count() all and parametric questions of the bank
    S->>DB: questionBanks.update(id, buildExpandBankPatch(fresh, ...))
  end
```

A new bank keeps the single `put` of the new record plus `bulkPut` in one transaction. In both
cases the run's cost is written once, at save time (decision D3).

### OCR (GS-03)

```mermaid
flowchart LR
  PDF[Scanned PDF] -->|pdf.js render, JPEG 0.8, up to 30 pages| Pages[pageImageDataUrls]
  Pages --> Chunks[ocrPageChunks: 4 pages per request]
  Chunks -->|sequential POST /api/vision-ocr| Worker
  Worker -->|extractedText, costUsd| Join[offsetOcrPageLabels + join in page order]
  Join --> Material[extractedText, ocrCostUsd]
  Material -->|at compile start| Cost[run cost seed]
  Cost -->|single save write| Bank[bank.actualCostUsd]
```

### Images per batch (GS-04)

Batch k takes images k·3 to k·3+2. When the list is shorter than 3 × planned batches the indices
wrap modulo the list length, so each batch still carries up to 3 different images and every image
is used at least once. Top-up batches reuse planned batch (i mod planned batches), the same way
they reuse text chunks.

## Components and Interfaces

### `src/lib/aiPricing.ts`

- `IMAGES_PER_COMPILE_BATCH = 3`: the worker's per-request image limit.
- `PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION = 25`: the per-question output allowance per active
  prompt tool, documented as an estimate.
- `compileImageUsage(imageCount, batchCount)` returns `{ perBatch, totalSends, usedImages }` with
  `perBatch = min(images, 3)`, `totalSends = perBatch × batches` and
  `usedImages = min(images, 3 × batches)`.
- `estimateBankCompilationCost` replaces `hasTranslations` with `languageCount` (default 1) and
  adds `promptToolCount` (default 0):
  - translation output = questions × 95 × languageCount; translation input = questions × 90 when
    languageCount > 0, because the English items go to the sub-agent once per batch;
  - core output = questions × 120 + questions × 25 × promptToolCount;
  - image tokens = `totalSends` × 900. The literal formula `min(imageCount, 3 × batches) × 900`
    from the brief counts each image once; with the requested wrap-around every batch carries
    `min(imageCount, 3)` copies, so the estimate bills copies. The two agree when the image count
    is at least 3 × batches.
- `fetchOpenRouterModelCatalog` catches a rejected direct fetch and then tries `/api/models`, as
  it already did for a non-OK response.

### `src/lib/compileRunner.ts`

- `class CompileRateLimitError extends Error` with `fallbackModelId`.
- `translationTargets(outputLanguage, selectedLanguages)` returns the `{ code, name }` list the
  request sends: empty for `'en'`, unknown codes dropped. The request body and the Studio's
  `languageCount` both use it.
- `imagesForBatch(images, batchIndex, totalBatches)`: the rotation described above.
- `appendSerialOffset(serialCodes)`: the largest number matched by `/[A-Za-z](\d+)\s*$/`
  (`MECH-302-M07` gives 7, `Q12` gives 12, `Q-301-P01` gives 1), never below the code count.
- `buildExpandBankPatch(input)` returns the `Partial<QuestionBankRecord>` for `update`:
  `outputLanguage`, `languages` (union with the fresh list, or `[]` for English), `sourceSummary`,
  `questionCount`, `parametricCount`, `webSearchEnabled`, `webSources` (deduplicated by URL),
  `enabledTools`, `formulaSheet` (deduplicated by name), `estimatedCostUsd` and `actualCostUsd`
  (fresh value plus this run), the changed profile fields and `updatedAt`.
- `runCompile` sends `imagesForBatch(...)` and `translationTargets(...)`, and records whether the
  last attempt was rate limited by status. When a run ends on a rate limit it throws
  `CompileRateLimitError` naming `rateLimitFallbackModelId(model)`, with no price in the message.

### `src/lib/generatorStudioHelpers.ts`

- `RATE_LIMIT_FALLBACK_MODEL_ID = 'google/gemini-2.5-flash'` and
  `rateLimitFallbackModelId(model)`, which returns `DEFAULT_MODEL_ID` when the limited model is
  Gemini 2.5 Flash (aliases included) and Gemini 2.5 Flash otherwise.
- `OCR_PAGES_PER_REQUEST = 4`, `ocrPageChunks(pages)` and `offsetOcrPageLabels(text, offset)`,
  which shifts line-start labels such as `[Page 1–3]` written by the worker per request.
- Draft: `STUDIO_DRAFT_STORAGE_KEY = 'practiceexam:studio-draft-v1'`,
  `STUDIO_DRAFT_MAX_NOTES_CHARS = 200_000`, `StudioDraft`, `sanitizeStudioDraft`,
  `readStudioDraft`, `writeStudioDraft` and `clearStudioDraft`. Each storage function takes an
  optional storage argument (defaults to `sessionStorage`, guarded) so it can be tested in Node.

### `src/lib/documentParser.ts`

- `renderScannedPdfPages` encodes pages with `toDataURL('image/jpeg', 0.8)`. pdf.js fills the
  canvas white before drawing, so JPEG loses no transparency.
- `ParsedSourceMaterial.ocrCostUsd?: number`.

### `src/components/GeneratorStudioView.tsx`

- Append save as in the sequence diagram. The error for a deleted bank reads: "This bank was
  deleted while the new questions were being compiled, so the N new questions were not saved."
- Run cost seed: the materials' `ocrCostUsd` (logged as `[Vision OCR] Adding $x …`) plus the
  research pass, passed to the Runner as `researchCostUsd`. After a successful save the counted
  amounts are subtracted from the materials, so a second compile after a cancel does not record
  them again; OCR that finished during the compile is kept.
- Estimate: `estimateInput` and `costEstimate` are memoized. `promptToolCount` counts prompt tools
  in `effectiveTools`; `languageCount = translationTargets(...).length`. The output-token caption
  names the tool and language counts.
- Rate-limit recovery: `rateLimitRecovery = { message, modelId }` is set from a
  `CompileRateLimitError`. The buttons show only while that message is on screen. The switch
  button reads "Switch to <model id> (est. $x) & Clear Error", without the price when the
  catalog has none.
- Image notice: shown when `compileImageUsage(images, batchCount).usedImages` is less than the
  image count: "Up to 3 images go with each batch, so N of your M images will be used (B batches
  for Q questions)…".
- OCR: a synchronous in-flight ref blocks a double start; requests run per chunk with a progress
  string per file, mirrored in an `sr-only` `role="status"` region. A line before the button says
  how many page images will be sent, to which vision model, billed to the student's key. The
  button is disabled when no page rendered. Errors name the key only on HTTP 401. On success
  `pagesText` is cleared and `selectedPageRange` set to the pages read, and the page-range filter
  needs `pagesText`.
- Draft: read once in a `useState` initializer for new banks only; written 400 ms after the last
  change and on `pagehide`; stopped and cleared by Cancel (step 1) and by a successful compile.
  The output language is stored only once the student picks one, so the Settings default still
  applies otherwise.
- Typing: `deferredPastedText = useDeferredValue(pastedText)` feeds the memoized YouTube id scan,
  the character total, the estimate input and the memoized model recommendation. The textarea,
  its counter, the draft and the event handlers use the live value.
- `customSearchQuery` and `previewResearchCostUsd` are gone. Their constants are inlined:
  `customSearchQuery: ''` in the research request body, `finalTitle.trim()` in the fallback chunk,
  and no cost added on cached research reuse.

## Data Models

- `ParsedSourceMaterial.ocrCostUsd?: number` (in memory only; materials are not persisted).
- `StudioDraft` in `sessionStorage` under `practiceexam:studio-draft-v1`:
  `{ bankTitle, subjectCode, pastedText?, selectedTypes, targetQuestionCount, outputLanguage?,
  selectedLanguages, difficulty, studentFamiliarity?, studentHobby }`.
- `QuestionBankRecord` does not change shape. Append runs now write it with field patches.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These are checked by example and by small exhaustive loops in the existing test files (no new
test files were allowed). They are candidates for property-based tests later.

### Property 1: Image rotation matches the usage count

*For any* image count n ≥ 0 and planned batch count B ≥ 1, the batches together send
`compileImageUsage(n, B).totalSends` image copies and `usedImages` different images, no batch
repeats an image, and every image is sent when n ≤ 3B.

**Validates: Requirements 3.1, 3.2, 3.4, 3.5**

### Property 2: Translation output scales per language

*For any* language count L ≥ 0 and question count Q, the estimate's output tokens with L
languages minus those with 0 languages equal 95 × Q × L, in single-model and multi-agent mode.

**Validates: Requirements 2.1**

### Property 3: Prompt tools add a fixed allowance

*For any* tool count T ≥ 0, the output tokens grow by 25 × Q × T over the estimate with no tools.

**Validates: Requirements 2.2**

### Property 4: Append serials never collide

*For any* list of serial codes, `appendSerialOffset` is at least every number that follows a type
letter at the end of a code and at least the list length, so serials offset+1, offset+2, … do
not repeat an existing compiler serial.

**Validates: Requirements 1.7**

### Property 5: The append patch keeps concurrent writes

*For any* fresh bank record and run, the patch has no `id`, `title`, `code`, `subject`,
`description`, `examDate` or `createdAt`, its `actualCostUsd` equals fresh plus run cost, and its
web sources and formulas contain every fresh entry exactly once.

**Validates: Requirements 1.3, 1.4, 1.6**

### Property 6: OCR chunks cover the pages in order

*For any* page list, `ocrPageChunks` returns chunks of at most 4 pages whose concatenation is the
original list, with `firstPage` and `lastPage` numbered from 1; `offsetOcrPageLabels` with offset 0
is the identity.

**Validates: Requirements 4.2**

### Property 7: The draft round-trips and rejects junk

*For any* valid `StudioDraft` with notes within the cap, write then read returns it unchanged; for
any parsed value, `sanitizeStudioDraft` returns only fields of the right type and allowed values.

**Validates: Requirements 5.1, 5.3, 5.4, 5.7**

## Error Handling

- Deleted bank on append: the transaction throws, Dexie aborts it, and the compile notice shows
  the plain message. The paid batches are not saved, and the message says so.
- OCR: HTTP failures surface the worker's `error` text; only 401 adds "Check your OpenRouter key
  in Settings." A network failure or another status names the page range and file and suggests a
  retry or another Vision / OCR model. An empty result keeps the file scanned. Spend from requests
  that succeeded before a failure is still recorded on the material.
- Rate limit: `CompileRateLimitError` drives the recovery buttons; other errors containing "429"
  (YouTube, OCR) no longer show compile recovery buttons.
- Storage: every draft read, write and clear is wrapped in try/catch, including reading the
  `sessionStorage` global itself.

## Testing Strategy

No new test files. New cases went into the three owned test files; no existing assertion had to
change (none pinned batch-1-only images).

- `compileRunner.test.ts`: image rotation and its agreement with `compileImageUsage`; per-batch
  images in the request bodies; `translationTargets`; a 429 run ending in `CompileRateLimitError`
  with one model and no price; `appendSerialOffset`; `buildExpandBankPatch`.
- `aiPricing.test.ts`: language and tool scaling, image copies, and the `/api/models` fallback on
  a rejected direct fetch.
- `generatorStudioHelpers.test.ts`: fallback model choice, OCR chunks and labels, and draft
  round-trip, cap, clear, throwing storage and sanitizing.
- A throwaway render smoke test outside the repository (`renderToStaticMarkup` in a
  `MemoryRouter`) rendered step 1, step 2, a restored draft and expand mode.
- Gates: `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`,
  `npx vite build`, `npm run check:tokens`.

## Known limits

- Serial offsets are computed when the compile starts. A second append to the same bank from
  another tab during the same minutes could still pick overlapping numbers; a cross-tab compile
  lock is listed in the audit's gaps.
- The draft cannot restore uploaded files, transcripts or OCR results by design.
- 4 pages per request makes about 8 OCR requests for a 30-page scan. The OCR route's rate limit is
  off for own-key calls (`shared: false`), so this does not hit a cap.
- A text-only main model in multi-agent mode makes the worker run vision OCR on each batch's
  images, so rotating images through every batch repeats that OCR. The estimate counts those
  copies.
- No browser was available for this change; the OCR flow, the draft restore and the rate-limit
  buttons still need a live check.
