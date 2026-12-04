# Requirements: Scanned PDF Vision OCR Detection

## Introduction

Image-only or scanned PDFs (such as photographed lecture handouts or watermarked past papers) often contain zero selectable text or only minimal stray characters (page numbers/watermarks). Without scanned-PDF detection, client-side PDF parsing would return empty or unusable text instead of routing pages to Vision OCR.

## Requirements

### Requirement 1: Scanned PDF Threshold Detection
**User Story:** As a student uploading a scanned or watermarked PDF, I want the parser to detect when a PDF has no meaningful selectable text, so that it automatically renders pages for Vision OCR instead of failing silently.

#### Acceptance Criteria
1. WHEN `parseUploadedFile` processes a PDF with `pdf.numPages > 0`, THE parser SHALL compute `totalTextChars` across trimmed page text and `avgCharsPerPage = totalTextChars / pdf.numPages`.
2. WHEN `totalTextChars === 0` OR `avgCharsPerPage < 25`, THE parser SHALL classify the document as a scanned PDF (`isScannedPdf = true`).
3. WHEN `isScannedPdf` is true, THE parser SHALL render PDF pages to canvas data URLs (`pageImageDataUrls`) for downstream Vision OCR processing via `/api/vision-ocr`.
