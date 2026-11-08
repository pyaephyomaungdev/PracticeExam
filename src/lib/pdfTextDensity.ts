/**
 * Decides whether a PDF's text layer can be trusted as its content.
 *
 * A scanned textbook often still carries a few characters of text per page: a running header, a
 * page number, a watermark. The old rule only treated a file as scanned when it had no text at
 * all, so such a file counted as a normal text PDF with a small character count, its pages were
 * never offered for OCR, and the question bank was built from the header lines plus whatever the
 * web search returned.
 */

/** A page with fewer characters than this is carrying a header or footer, not its content. */
export const SPARSE_PAGE_CHARS = 200;

/** The share of sparse pages from which the file is treated as mostly images. */
export const SPARSE_PAGE_SHARE = 0.6;

export type PdfTextDensity = 'text' | 'sparse_text' | 'no_text';

/**
 * @param pageChars  Number of extracted characters on each page, in page order.
 */
export function classifyPdfTextDensity(pageChars: number[]): PdfTextDensity {
  if (pageChars.length === 0) return 'text';
  const total = pageChars.reduce((sum, n) => sum + n, 0);
  if (total === 0) return 'no_text';
  // One sparse page proves nothing (a title page, a figure page).
  if (pageChars.length < 2) return 'text';
  const sparse = pageChars.filter((n) => n < SPARSE_PAGE_CHARS).length;
  return sparse / pageChars.length >= SPARSE_PAGE_SHARE ? 'sparse_text' : 'text';
}
