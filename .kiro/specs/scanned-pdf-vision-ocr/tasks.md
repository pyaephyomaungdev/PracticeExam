# Implementation Plan: Scanned PDF Vision OCR Detection

- [x] 1. Detect zero-text PDFs and render pages to canvas data URLs in `src/lib/documentParser.ts`
- [x] 2. Handle PDFs with minimal stray watermark or page-number text (`avgCharsPerPage < 25`) using trimmed character counts in `src/lib/documentParser.ts`
- [x] 3. Route rendered `pageImageDataUrls` to `/api/vision-ocr` in `worker/index.ts`
