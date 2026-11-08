# Design Document

## Overview

Each PDF page is classified first. Pages that need it go through a cached OCR run that can be
resumed, and all Myanmar text passes through one normalizer before it is compiled, graded or
compared. The client does the analysis, rendering, caching and review. The worker runs the
vision model under a per-page contract that reports errors instead of returning empty text.

## Architecture

```mermaid
flowchart TD
  F[File added] --> H[SHA-256 of the bytes]
  H --> A[Page Analyzer: text, font names, image operators, rotation]
  A -->|text| Z[Myanmar normalizer: Zawgyi check and convert]
  A -->|image_only, sparse_text, legacy_font| S[Default OCR selection]
  A -->|blank| X[Left out]
  S --> P[Preview: pages, MB, model, cost]
  P --> R[OCR Runner: chunks of 4 pages]
  R --> C{ok result stored for this key?}
  C -->|yes| K[Reuse, no cost]
  C -->|no| E[Engine: cloud vision or on-device]
  E --> V[Validate: status, script, Zawgyi]
  V --> D[(IndexedDB ocrPages)]
  D --> RV[Page review and edits]
  Z --> M[Material text in page order with real page labels]
  RV --> M
  M --> Compile[Compile and Tutor Q]
```

## Components and Interfaces

### `src/lib/myanmarText.ts` (new)

Built on Google's `myanmar-tools` package (`ZawgyiDetector.getZawgyiProbability`,
`ZawgyiConverter.zawgyiToUnicode`, Apache-2.0). Its README notes that the machine-learned
detector avoids the rule-based mistake of flagging Shan and Mon as Zawgyi
([google/myanmar-tools](https://github.com/google/myanmar-tools)).

```ts
zawgyiProbability(text: string): number;
toUnicode(text: string, opts?: { threshold?: number }): {
  text: string; converted: boolean; probability: number;
};
normalizeMyanmar(text: string, opts?: { digits?: 'ascii' | 'keep' }): string;
// Zawgyi→Unicode when flagged, then NFC, then remove U+200B/U+200C/U+200D/U+FEFF, then collapse spaces
myanmarDigitsToAscii(text: string): string; // U+1040–U+1049 → 0–9
scriptStats(text: string): { myanmar: number; latin: number; other: number }; // ratios
looksLikeLegacyLatin(text: string): boolean; // mostly Latin, not English-like
```

The grader only needs digit mapping, NFC and zero-width removal. The Zawgyi detector is
imported lazily where the exam path would otherwise load it, so the precached exam chunks stay
small.

### `src/lib/pdf/pageAnalysis.ts` (new)

For each page it reads:

- `getTextContent()`: the text and font styles.
- `getOperatorList()`: counts image-painting operators and estimates their area from the
  transform.
- `page.rotate`.

It returns a `PageAnalysis` with a status, set in this order:

1. `failed` when reading throws.
2. `legacy_font` when the font list or `looksLikeLegacyLatin` matches.
3. `zawgyi_text` when the probability is at or above the threshold.
4. `image_only` when there are fewer than 20 text characters and an image covers at least 50%
   of the page.
5. `sparse_text` when there are fewer than 200 characters and that image coverage.
6. `text` otherwise.

`blank` is decided after rendering (`isNearBlank`). All thresholds are named constants that the
harness tunes.

### `src/lib/pdf/pageRender.ts` (new)

```ts
renderPageImage(pdf, pageNo, opts: {
  dpi: number; maxEdge: number; grayscale: boolean; quality: number; maxBytes: number;
  rotation?: 0 | 90 | 180 | 270;
}): Promise<{ blob: Blob; width: number; height: number; bytes: number }>;
isNearBlank(image: ImageData): boolean;
```

Scale is `dpi / 72` (pdf.js units are PDF points). When the encoded size exceeds `maxBytes`, the
DPI steps down until it fits. Canvases are released after encoding. Photos of pages use
`createImageBitmap(file, { imageOrientation: 'from-image' })` for EXIF orientation.

### OCR Runner (`src/lib/ocr/ocrRunner.ts`) and engines

```ts
interface OcrEngine {
  id: 'cloud-vision' | 'on-device';
  recognize(pages: PageImage[], opts: { model?: string; signal: AbortSignal }):
    Promise<{ results: PageOcrResult[]; costUsd: number }>;
}
runOcr(input: {
  fileHash: string; source: PdfSource | ImageGroup; pages: number[];
  engine: OcrEngine; model: string; signal: AbortSignal;
  onProgress(p: { done: number; total: number; label: string }): void;
}): Promise<OcrRunSummary>;
```

- It renders and sends four pages at a time.
- It skips pages that already have an `ok` result for the same key.
- It writes each page result as soon as it arrives.
- It adds up the cost per page.
- On abort or failure it stops and keeps what it already has.

### Cache (`src/lib/ocr/ocrCache.ts`, Dexie version 6)

The new table is `ocrPages: '&key, fileHash, updatedAt'`. The key is
`${fileHash}:${page}:${engine}:${model}:${promptVersion}`. Settings reads the total size and can
clear the table.

### Worker: `/api/vision-ocr` contract v2

Request:

```json
{
  "model": "…",
  "promptVersion": "ocr@2",
  "pages": [{ "page": 12, "image": "data:image/jpeg;base64,…", "expected": "my" }]
}
```

Response:

```json
{
  "pages": [{
    "page": 12, "status": "ok", "text": "…", "unreadableCount": 0,
    "flags": { "handwriting": false, "diagram": true }
  }],
  "costUsd": 0.0012,
  "promptVersion": "ocr@2"
}
```

- `runVisionOcrSubAgent` becomes `ocrPages(pages, model)`. It sends every page's real number in
  the user content. It throws `OpenRouterError` on upstream failure instead of returning `''`.
- The OCR call passes a flag that disables the image-stripping retry in
  `callOpenRouterWithRetry`.
- Models that `isLikelyTextOnlyModel` matches get 400 "This model can't read images. Choose a
  vision model." That heuristic matches `mistralai/mistral-`, so Mistral Small 3.2 (which is in
  the vision list) must be allowlisted by id.
- The compile path follows the same rule without failing the batch. `orchestrator.ts` falls back
  to `DEFAULT_SUB_AGENT_MODEL` (text-only DeepSeek) when `subAgentModels.vision` is missing, and
  app builds cached from before the fix send that model explicitly. It switches to the default
  vision model, which is the model those builds displayed, and records it in
  `subAgentModelsUsed.visionOcr`.
- The prompt text lives in the prompt registry from `ai-quality-harness`, as `ocr@2`.

### Studio UI

- `ScannedPagesPanel`: a page strip with status chips, selection (any pages or ranges), rotation,
  "Text looks wrong", the cost and upload preview, and Run / Resume. It replaces today's
  scanned-PDF block in `GeneratorStudioView`.
- `PageReviewDialog`: page image beside editable text, flagged pages first, and a high-detail retry
  for one page.

### Grading and comparison

- `parseNumericAnswer`, `safeMath` input and `blankMatches` call `myanmarDigitsToAscii` first.
- `normalizeOptionText`, short-answer scoring (`examScoring.ts`) and `semanticRubric` keyword
  matching use `normalizeMyanmar`.
- The compile duplicate check, bank search and `lookup_bank` use it too.
- `translationQuality.ts` adds issue code `wrong_script`: Burmese fields with Myanmar ratio below
  0.5, or a Zawgyi probability above the threshold. In the worker this uses the script ratio plus
  the detector if the bundle budget allows; the client re-checks before saving.

## Data Models

```ts
type PageStatus =
  | 'text' | 'image_only' | 'sparse_text' | 'zawgyi_text' | 'legacy_font' | 'blank' | 'failed';

interface PageAnalysis {
  page: number; status: PageStatus; textChars: number; fontNames: string[];
  zawgyiProbability: number; imageCoverage: number; rotation: number; reason?: string;
}

interface OcrPageRecord {
  key: string; fileHash: string; page: number; engine: string; model: string;
  promptVersion: string; status: 'ok' | 'no_text' | 'failed'; text: string;
  editedText?: string; unreadableCount: number;
  flags: { handwriting?: boolean; diagram?: boolean; wrongScript?: boolean };
  costUsd: number; updatedAt: number;
}

// ParsedSourceMaterial gains:
fileHash?: string;
pages?: Array<{ page: number; status: PageStatus | 'ocr_ok' | 'ocr_failed'; source: 'text' | 'ocr' | 'edited' }>;
ocr?: { engine: string; model: string; pagesOk: number; pagesFailed: number; costUsd: number };
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Every page is accounted for

*For any* PDF and page selection, every page ends with exactly one status, and every label in the
material text uses the page's real number.

**Validates: Requirements 1.1, 1.4**

### Property 2: Unicode text is preserved

*For any* valid Unicode Myanmar-script string (Burmese, Shan, Mon), `normalizeMyanmar` returns
its NFC form with only zero-width characters removed.

**Validates: Requirements 2.1, 10.2**

### Property 3: Normalization is idempotent

*For any* string x, `normalizeMyanmar(normalizeMyanmar(x)) === normalizeMyanmar(x)`.

**Validates: Requirements 2.2, 10.2**

### Property 4: Myanmar digits grade like ASCII digits

*For any* decimal number n, an answer written with Myanmar digits grades the same as the ASCII
form of n.

**Validates: Requirements 10.1**

### Property 5: Cache keys are exact

*For any* two page requests, the cache keys are equal exactly when the file bytes, page, engine,
model and prompt version are all equal.

**Validates: Requirements 7.1, 7.3**

### Property 6: A resume sends only unfinished pages

*For any* interrupted run, the resumed run sends exactly the selected pages without an `ok`
result.

**Validates: Requirements 7.2**

### Property 7: No silent empty pages

*For any* worker response, a page with status `ok` has non-empty text, and every upstream failure
appears as a page status or an HTTP error, never as empty `ok` text.

**Validates: Requirements 6.3, 6.5**

### Property 8: Rendered pages stay in budget

*For any* page and render settings, the encoded image is at most 1.5 MB and its long edge at most
2,400 px.

**Validates: Requirements 4.1**

## Error Handling

| Case | Behaviour |
|---|---|
| A page fails to render | That page becomes `failed` (`render_error`); the others continue; numbering is unchanged |
| 401 / 403 from OpenRouter | Stop the run: "Your OpenRouter key was rejected — check it in Settings." Finished pages are kept |
| 402 | Stop: "Your OpenRouter account is out of credits." Finished pages are kept |
| 429 | Pause, wait for `Retry-After`, then resume automatically once; after that, show a Resume button |
| Network drop or offline | Pause with "Connection lost — Resume when you're back online" |
| Wrong script or Zawgyi in the output | Convert Zawgyi; otherwise mark the page `failed` (`wrong_script`) and offer high detail or another model |
| A text-only model is chosen | 400 from the worker; the picker only lists vision models |
| IndexedDB quota exceeded | Warn, keep results in memory for the session, offer to clear old OCR results |
| The student cancels | Keep finished pages; charge nothing more |

## Testing Strategy

- **Unit tests:**
  - `myanmarText` with fixed Zawgyi/Unicode pairs and Shan/Mon samples.
  - `pageAnalysis` with small generated PDFs: text, image-only, mixed, legacy-font.
  - The `pageRender` size budget.
  - The cache key.
  - The OCR runner's resume logic, with a fake engine.
- **Property tests** for Properties 2–6. These add `fast-check` as a devDependency; decide this
  once with spec 3.
- **Worker route tests** with mocked OpenRouter: the per-page contract, the error statuses, no
  image-stripping retry, the text-only model rejection, and the size and MIME caps.
- **Harness OCR suite** (spec 3): character error rate on generated Myanmar and English pages with
  scanner noise, per engine and model. These scores set the DPI, threshold and default-model
  decisions.
- **Browser check** with real scanned Myanmar PDFs from the owner or students, with consent:
  mixed PDF, phone photos, a Win Innwa file, a reload mid-run, and a resume.

## Decisions and alternatives

- **On-device OCR is optional and gated by measurement.** Tesseract ships a Burmese (`mya`) model,
  but an open tessdata_best issue reports that it does not recognise U+104B (။)
  ([tessdata_best issues](https://github.com/tesseract-ocr/tessdata_best/issues)). The cloud
  vision model therefore stays the default, and on-device OCR ships only if it passes the harness.
- **Legacy fonts are OCR'd before any conversion is tried.** Win Innwa is its own font system, and
  tools that convert between Unicode, Zawgyi and Win Innwa exist (for example
  [MM-Font-Flow](https://github.com/ZachHtet/MM-Font-Flow)). A mapping converter is cheaper, but
  it needs per-font tables, so it is offered only if the harness shows it as accurate as OCR.
- **Images are rendered in chunks, not up front.** Today 30 page images sit in memory as data URLs,
  which is heavy on phones.
