# Requirements Document

## Introduction

Many students in Myanmar study from paper. They scan textbooks, guide books and past exam papers
with a scanner or phone into image-only PDFs. Many digital Myanmar documents also use Zawgyi or
legacy fonts such as Win Innwa, so their text layer does not hold Myanmar Unicode. This spec makes
those materials a first-class source: every page is read correctly or the student is told exactly
why not, nothing already paid for is lost, and Myanmar text is graded and compared correctly.

This is one of four specs written together (2026-11-07):

1. `myanmar-scanned-pdf-ingestion`: this spec.
2. `curriculum-aware-past-exams`: country, school level and exam detection, and targeted past-exam
   research.
3. `ai-quality-harness`: provenance, verification and evals that measure 1 and 2.
4. `student-ai-study-tools`: a small set of new study tools.

Recommended order: 1 and 2 first (in parallel), with the harness fixtures for them (spec 3, tasks
1–4), then the rest of 3, then 4.

### Current behaviour (verified on `main` at 97c44a2)

- A PDF counts as scanned only when the whole file has zero extracted characters
  (`documentParser.ts`, `isScannedPdf`). One character anywhere makes it "text", and image-only
  pages in a mixed PDF are silently dropped.
- Nothing detects or converts Zawgyi, legacy fonts or zero-width characters. The repo has no hits for
  `zawgyi`, `Win Innwa` or `.normalize(`. Zawgyi text passes `MYANMAR_RE` as Burmese.
- At most 30 pages are rendered, at 1.5× (≈108 px per inch), JPEG 0.8, with no size cap. A page that
  fails to render shifts every later page number.
- The OCR prompt (`worker/tools/subAgents.ts`) says nothing about Burmese, Unicode, numbering or
  unreadable text, and page numbers are never sent. Sub-agent errors become empty text with
  HTTP 200, and a provider that rejects images is retried with the images removed.
- A failure mid-file discards the pages already read, so a retry pays again from page 1. There is no
  file hash and no cache, and a reload loses all OCR text.
- `/api/vision-ocr` has a rate limit that never applies (`shared: false`), no per-image size cap
  and no MIME allowlist.
- Answers typed in Myanmar digits ("၁၂.၅") are graded wrong, because the numeric parser and
  `safeMath` only accept ASCII digits. Fill-blank matching does no Myanmar normalization.
- Translation validation does not check script, so Zawgyi or Latin output passes as Burmese.
- **Fixed with this spec:** OCR started on `deepseek/deepseek-v4.1-flash`, which is text-only, while
  the picker displayed "Gemini 2.5 Flash Lite". OCR now defaults to a vision model
  (`DEFAULT_VISION_SUB_AGENT_MODEL_ID`).

## Glossary

- **Text layer**: the characters pdf.js extracts from a PDF page.
- **Image-only page**: a page with no usable text layer (a scan or a photo).
- **Zawgyi**: a widely used non-standard Myanmar encoding that reuses the Unicode Myanmar block
  with different meanings.
- **Legacy-font page**: a page whose text layer uses a legacy font such as Win Innwa, which encodes
  Myanmar glyphs as other characters.
- **Page Analyzer**: the client module that classifies each page.
- **OCR Runner**: the client module that sends selected pages to an OCR engine, caches the
  results and resumes after failures.
- **OCR engine**: the cloud vision model reached through the student's own key or, optionally,
  on-device OCR.
- **Page result**: the stored outcome for one page: its text, status, cost and any edits.
- **Myanmar normalizer**: the shared function that converts Zawgyi to Unicode, removes zero-width
  characters and maps Myanmar digits where numbers are compared.

## Requirements

### Requirement 1: Classify every page

**User Story:** As a student uploading a scanned or mixed PDF, I want each page checked on its
own, so that no page is lost and I can see which pages need OCR.

#### Acceptance Criteria

1. WHEN a PDF is added, THE Page Analyzer SHALL give every page exactly one status: `text`,
   `image_only`, `sparse_text`, `zawgyi_text`, `legacy_font`, `blank` or `failed`.
2. THE Page Analyzer SHALL mark a page `image_only` or `sparse_text` from its own text length and
   image content, not from the total for the file.
3. THE Studio SHALL show a per-file summary (for example "120 pages: 80 text, 36 need OCR,
   4 legacy font") and a page strip with each page's status.
4. THE Studio SHALL keep every page's real page number in all statuses, labels and outputs, even
   when a page fails.
5. WHEN a student marks any page "Text looks wrong", THE Studio SHALL move that page to OCR.

### Requirement 2: Convert Zawgyi to Unicode safely

**User Story:** As a student whose notes are in Zawgyi, I want them converted to standard Myanmar
Unicode automatically and safely, so that the AI and the grader read them correctly.

#### Acceptance Criteria

1. THE Myanmar normalizer SHALL detect Zawgyi with a statistical detector that does not flag Shan,
   Mon or other Unicode Myanmar-script languages as Zawgyi.
2. WHEN detected Zawgyi probability is at or above the conversion threshold, THE Studio SHALL
   convert the text to Unicode. This applies to PDF text layers, DOCX, TXT and Markdown, pasted
   notes and OCR output.
3. WHEN text was converted, THE Studio SHALL show a before/after sample and let the student keep
   the original.
4. WHEN detected probability falls between the review threshold and the conversion threshold, THE
   Studio SHALL ask the student instead of converting silently.
5. THE thresholds SHALL be set from the harness Zawgyi suite (spec 3), starting at 0.9 for
   conversion.

### Requirement 3: Send legacy-font pages to OCR

**User Story:** As a student with PDFs typed in Win Innwa, I want those pages read from their
image, so that I get real Myanmar text.

#### Acceptance Criteria

1. THE Page Analyzer SHALL mark a page `legacy_font` when its font names match the legacy-font
   list, or when its text is mostly Latin letters that do not look like English.
2. THE Studio SHALL select `legacy_font` pages for OCR by default.
3. WHERE a character-mapping converter for a legacy font scores at least as well as OCR in the
   harness, THE Studio MAY offer conversion as a cheaper option.

### Requirement 4: Render pages that suit Myanmar script

**User Story:** As a student, I want page images sharp enough for Myanmar stacked consonants and
small vowel signs, but small enough for my mobile data.

#### Acceptance Criteria

1. THE OCR Runner SHALL render pages at a default of 200 dpi, cap the long edge at 2,400 px, use
   grayscale for text pages and encode JPEG at 0.85. Each page SHALL be at most 1.5 MB, reached
   by stepping the resolution down.
2. WHEN a page result is flagged unreadable or low-text, THE Studio SHALL offer a "high detail"
   retry at 300 dpi for that page only.
3. THE OCR Runner SHALL respect each page's stored rotation and let the student rotate a page in
   90° steps before OCR.
4. THE Page Analyzer SHALL mark near-white rendered pages `blank` and leave them out of the
   default OCR selection.
5. WHEN photos of pages are uploaded, THE Studio SHALL apply EXIF orientation and the same
   processing, and SHALL let the student group several photos into one document in page order.
6. THE OCR Runner SHALL render pages chunk by chunk and release each image after use, instead of
   holding every page image in memory.
7. Final defaults SHALL be chosen with the harness OCR suite (accuracy against bytes and cost).

### Requirement 5: Choose pages and see the cost first

**User Story:** As a student paying with my own key on limited data, I want to pick which pages to
read and see the cost and upload size first.

#### Acceptance Criteria

1. THE Studio SHALL let the student select any pages or ranges for OCR, not only the first 30.
2. THE Studio SHALL pre-select the pages that need OCR and exclude blank pages.
3. BEFORE OCR starts, THE Studio SHALL show the number of pages, the upload size in MB, the model,
   the estimated cost from the live price list, and that the student's own key pays.
4. THE Studio SHALL allow up to 300 pages per run, sent in chunks of 4 pages per request.

### Requirement 6: A Myanmar-aware OCR contract

**User Story:** As a student, I want OCR output in the original language with exam numbering,
marks and maths kept, so that past papers and notes stay usable.

#### Acceptance Criteria

1. THE Worker SHALL send each page with its real page number.
2. THE OCR prompt SHALL require:
   - Myanmar text as Unicode, never Zawgyi.
   - No translation and no summarising.
   - Numbering such as "၁။", "(က)" and "(a)" and marks such as "(၅ မှတ်)" kept as written.
   - Maths as LaTeX and tables as Markdown.
   - "[?]" in place of any unreadable part.
3. THE Worker SHALL return one result per page with status `ok`, `no_text` or `failed`, the text,
   the unreadable-part count and flags for handwriting and diagrams.
4. IF a page's output for an expected-Myanmar page has a Zawgyi probability above the threshold,
   THEN THE Studio SHALL convert it. IF the output is mostly non-Myanmar garbage, THEN THE Studio
   SHALL mark the page `failed` with reason `wrong_script`.
5. THE Worker SHALL report upstream failures with the statuses defined in
   `issue-audit-worker-fixes`, and SHALL NOT turn a failure into empty text.
6. THE vision OCR route SHALL NOT retry without images. IF the model cannot read images, THEN
   THE Worker SHALL return 400 with "This model can't read images. Choose a vision model."
7. THE Studio SHALL default OCR to a model from the vision list (done:
   `DEFAULT_VISION_SUB_AGENT_MODEL_ID`).
8. WHEN a compile request with images names no vision model or a text-only one, THE Worker SHALL
   read the images with the default vision model and report that model in the response.

### Requirement 7: Never pay twice, never lose a page

**User Story:** As a student on an unstable connection, I want OCR to resume where it stopped and
to survive a reload, so that I never pay twice for the same page.

#### Acceptance Criteria

1. THE OCR Runner SHALL store every page result in IndexedDB. The key SHALL be the SHA-256 of the
   file bytes, the page number, the engine, the model and the prompt version.
2. WHEN a run stops, THE OCR Runner SHALL keep the pages already read. A resume SHALL send only
   pages without an `ok` result.
3. WHEN the same file is added again, THE Studio SHALL reuse the stored results for that key with
   no new cost, and SHALL say so.
4. THE OCR Runner SHALL record the cost of each page, including pages that failed.
5. THE Settings page SHALL show the cache size and offer "Clear stored OCR results".

### Requirement 8: Review and correct before compiling

**User Story:** As a student, I want to check and fix OCR text next to the page image, so that
mistakes don't become wrong questions.

#### Acceptance Criteria

1. THE Studio SHALL provide a page review view with the page image and its editable text side by
   side.
2. THE Studio SHALL list flagged pages first: unreadable parts, low text, handwriting or wrong
   script.
3. THE Studio SHALL store student edits with the page result and SHALL compile the edited text.
4. THE Studio SHALL let the student re-run one page in high detail without losing edits on other
   pages.

### Requirement 9: Worker limits that actually apply

**User Story:** As the operator, I want the OCR route bounded, so that one client cannot exhaust
it and bad input is rejected early.

#### Acceptance Criteria

1. THE Worker SHALL rate-limit `/api/vision-ocr` per client key, starting at 300 pages per hour,
   and the limit SHALL apply with the student's own key.
2. THE Worker SHALL accept only JPEG, PNG and WebP data URLs of at most 2 MB decoded each, and at
   most 4 pages per request.
3. THE Worker SHALL time out each OCR request at 90 seconds and report it as status 504.

### Requirement 10: Grade and compare Myanmar text correctly

**User Story:** As a student typing answers in Myanmar, I want my digits and spelling accepted
when they are correct.

#### Acceptance Criteria

1. THE Grader SHALL accept Myanmar digits (U+1040–U+1049) wherever ASCII digits are accepted in
   numerical, parametric and fill-blank answers.
2. THE Grader SHALL compare fill-blank and short-answer text after Myanmar normalization: Zawgyi
   to Unicode, NFC, and removal of U+200B, U+200C and U+200D.
3. THE duplicate check, the bank search and Tutor Q's `lookup_bank` SHALL use the same
   normalization.
4. THE translation validation SHALL reject Burmese output that is Zawgyi or not Myanmar script.

### Requirement 11: Optional free on-device OCR

**User Story:** As a student without a key or offline, I want a free on-device OCR option, clearly
labelled as less accurate.

#### Acceptance Criteria

1. WHERE the harness shows on-device OCR within the agreed error-rate margin of the default cloud
   engine on printed Myanmar pages, THE Studio SHALL offer "Free on-device OCR (lower accuracy)".
2. THE Studio SHALL download the on-device engine only on first use, after showing its size, and
   SHALL not add it to the precache.
3. THE Studio SHALL label on-device results "Please review" and list their pages first in review.

### Requirement 12: Tell students what is sent

#### Acceptance Criteria

1. THE Studio SHALL state before OCR that page images go to OpenRouter through the student's own
   key.
2. THE Privacy Policy SHALL describe on-device OCR (nothing sent) if Requirement 11 ships.

## Decisions

The owner delegated these on 2026-11-08 ("decide as you see fit").

1. **OCR budget:** 300 pages per run. The worker allows 300 pages per hour per key (75 requests of
   4 pages), which covers one whole book an hour. The student's own key pays, and the cost is
   shown before every run.
2. **On-device OCR:** off by default and offered only after Requirement 11.1 passes. Only the
   student starts the download, from a prompt that shows its size and suggests Wi-Fi.
3. **Real samples:** start with the synthetic fixtures. The owner collects consented real samples
   outside the app and keeps them out of this repository (git-ignored `evals/private/`). There is
   no in-app sample upload.
4. **Legacy fonts:** detection relies first on the content check (pages that look Myanmar but
   whose text layer is Latin). The font-name list starts with Win Innwa, and names are added when
   "Text looks wrong" reports show them.
