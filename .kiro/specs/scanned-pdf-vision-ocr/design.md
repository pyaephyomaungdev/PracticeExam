# Design: Scanned PDF Vision OCR Detection

## Scope

- **Client Parser (`src/lib/documentParser.ts`)**:
  - Extract per-page text via `pdfjs-dist` and trim whitespace before summing character counts.
  - Classify as `isScannedPdf` when `pdf.numPages > 0` and either `totalTextChars === 0` or `avgCharsPerPage < 25`.
  - Render pages to canvas `image/jpeg` / `image/png` data URLs when `isScannedPdf` is true.
- **Vision OCR Endpoint (`worker/index.ts`)**:
  - `POST /api/vision-ocr` forwards rendered page images to a multimodal model on OpenRouter to extract structured text and equations.
