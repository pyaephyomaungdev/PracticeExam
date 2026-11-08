import { classifyPdfTextDensity } from './pdfTextDensity';

// pdfjs-dist and mammoth are ~660 kB combined. They are only needed once a student actually
// uploads a PDF or DOCX, so both are imported lazily to keep the first paint small.
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      // Configure the worker bundled by Vite for optimal performance and no cross-origin latency
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      return mod;
    });
  }
  return pdfjsPromise;
}

let mammothPromise: Promise<typeof import('mammoth')> | null = null;
async function loadMammoth() {
  if (!mammothPromise) {
    mammothPromise = import('mammoth').then((mod) => mod.default ?? (mod as any));
  }
  return mammothPromise;
}

export interface ParsedSourceMaterial {
  id: string;
  fileName: string;
  relativePath?: string;
  folderPath?: string;
  fileType: 'pdf' | 'docx' | 'html' | 'markdown' | 'text' | 'image';
  extractedText: string;
  imageDataUrl?: string;
  charCount: number;
  pageCount?: number;
  pagesText?: string[];
  selectedPageRange?: [number, number];
  youtubeVideoIds?: string[];
  /**
   * True when the PDF is image-only (scanned / no text layer), or mostly images with only a few
   * characters of text per page (see `scannedReason`).
   * pageImageDataUrls will contain canvas-rendered page images ready for vision OCR.
   */
  isScannedPdf?: boolean;
  /**
   * Why the file counts as scanned: `no_text` (nothing extracted) or `sparse_text` (a header or
   * page number per page, but not the content). Set together with isScannedPdf.
   */
  scannedReason?: 'no_text' | 'sparse_text';
  /**
   * Canvas-rendered page images for scanned PDFs (JPEG data URLs, up to MAX_SCANNED_PDF_PAGES
   * pages). Populated only when isScannedPdf === true.
   */
  pageImageDataUrls?: string[];
  /**
   * OpenRouter spend (USD) on Vision OCR for this file, summed over its requests. Added to the
   * bank's recorded cost when the bank is saved.
   */
  ocrCostUsd?: number;
}

/**
 * Extracts unique 11-character YouTube video IDs from any text, URL list, or HTML snippet
 */
export function extractYouTubeVideoIds(input: string): string[] {
  if (!input) return [];
  const ids = new Set<string>();
  const regex =
    /(?:youtube(?:-nocookie)?\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|shorts|live)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match[1]) {
      ids.add(match[1]);
    }
  }
  return Array.from(ids);
}

/**
 * Extracts YouTube Playlist IDs (e.g. ?list=PL...) from text or URLs
 */
export function extractYouTubePlaylistUrls(input: string): string[] {
  if (!input) return [];
  const urls = new Set<string>();
  const regex =
    /https?:\/\/(?:www\.)?youtube\.com\/[^\s"'<>]*[?&]list=([a-zA-Z0-9_-]{10,})[^\s"'<>]*/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match[0]) {
      urls.add(match[0]);
    }
  }
  return Array.from(urls);
}

/**
 * Cleans Table-of-Contents dot leaders ("Chapter 1 ............ 12") and repetitive headers
 * from large textbook pages so AI token budget is spent on real academic content.
 */
function cleanTextbookPageText(rawPage: string): string {
  return rawPage
    .replace(/\.{4,}\s*\d+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safely parses an HTML document (e.g. saved Moodle/Canvas/UoPeople course page),
 * extracts embedded/linked YouTube video IDs, and returns clean readable text.
 */
export function parseHtmlContent(rawHtml: string): {
  cleanText: string;
  youtubeVideoIds: string[];
} {
  const youtubeIds = new Set<string>(extractYouTubeVideoIds(rawHtml));

  // Parse in an inert DOM document to inspect iframe/anchor URLs before sanitization
  const domParser = new DOMParser();
  const rawDoc = domParser.parseFromString(rawHtml, 'text/html');

  rawDoc.querySelectorAll('iframe[src], embed[src], object[data], a[href]').forEach((el) => {
    const url = el.getAttribute('src') || el.getAttribute('data') || el.getAttribute('href') || '';
    for (const id of extractYouTubeVideoIds(url)) {
      youtubeIds.add(id);
    }
  });

  // Use native Document.parseHTML when available (Sanitizer API) or inert DOMParser cleanup
  let safeDoc: Document;
  if ('parseHTML' in Document && typeof (Document as any).parseHTML === 'function') {
    safeDoc = (Document as any).parseHTML(rawHtml);
  } else {
    safeDoc = rawDoc;
    safeDoc
      .querySelectorAll('script, style, noscript, svg, nav, footer, header, form, button')
      .forEach((el) => el.remove());
  }

  // Add line breaks around block elements so headings and paragraphs stay separated
  safeDoc
    .querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, tr, div, section, article, br')
    .forEach((el) => {
      if (el.tagName === 'BR') {
        el.replaceWith('\n');
      } else {
        el.append('\n');
      }
    });

  const titleText = rawDoc.querySelector('title')?.textContent?.trim();
  const bodyText = (safeDoc.body?.textContent || '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();

  const cleanText = [titleText ? `# ${titleText}` : '', bodyText]
    .filter(Boolean)
    .join('\n\n')
    .trim();

  return {
    cleanText,
    youtubeVideoIds: Array.from(youtubeIds)
  };
}

export const SUPPORTED_STUDY_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'doc',
  'html',
  'htm',
  'xhtml',
  'md',
  'markdown',
  'mdown',
  'markdn',
  'txt',
  'text',
  'tex',
  'latex',
  'rtf',
  'rst',
  'adoc',
  'asciidoc',
  'json',
  'csv',
  'tsv',
  'xml',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg'
]);

export function filterSupportedStudyFiles(files: File[] | FileList): File[] {
  const result: File[] = [];
  const list = Array.from(files);
  for (const f of list) {
    const name = f.name || '';
    // Skip hidden files, system files, and word temp lock files
    if (
      name.startsWith('.') ||
      name.startsWith('~') ||
      name.startsWith('._') ||
      name === 'Thumbs.db' ||
      name === 'desktop.ini' ||
      name === '.DS_Store'
    ) {
      continue;
    }
    // Skip zero-byte files that cannot be parsed
    if (f.size === 0) {
      continue;
    }
    const ext = name.split('.').pop()?.toLowerCase() || '';
    if (
      SUPPORTED_STUDY_EXTENSIONS.has(ext) ||
      f.type.startsWith('image/') ||
      f.type.startsWith('text/') ||
      f.type === 'application/pdf' ||
      f.type === 'application/json' ||
      f.type.includes('wordprocessingml')
    ) {
      result.push(f);
    }
  }
  return result;
}

/**
 * Recursively extracts all files from a drag-and-drop DataTransferItemList,
 * traversing folders and subfolders while preserving webkitRelativePath.
 */
export async function extractFilesFromDataTransfer(items: DataTransferItemList): Promise<File[]> {
  const files: File[] = [];

  async function traverseEntry(entry: any, currentPath = ''): Promise<void> {
    if (!entry) return;

    if (entry.isFile) {
      const file: File = await new Promise((resolve, reject) => {
        entry.file(resolve, reject);
      });
      const relativePath = currentPath ? `${currentPath}/${file.name}` : file.name;
      (file as any).customRelativePath = relativePath;
      try {
        Object.defineProperty(file, 'webkitRelativePath', {
          value: relativePath,
          writable: true,
          configurable: true
        });
      } catch {
        // Fallback for environments where webkitRelativePath is immutable
      }
      files.push(file);
    } else if (entry.isDirectory) {
      const dirReader = entry.createReader();
      const nextPath = currentPath ? `${currentPath}/${entry.name}` : entry.name;

      const readAllEntries = async (): Promise<any[]> => {
        const collected: any[] = [];
        let done = false;
        while (!done) {
          const batch: any[] = await new Promise((resolve, reject) => {
            dirReader.readEntries(resolve, reject);
          });
          if (!batch || batch.length === 0) {
            done = true;
          } else {
            collected.push(...batch);
          }
        }
        return collected;
      };

      try {
        const childEntries = await readAllEntries();
        for (const child of childEntries) {
          await traverseEntry(child, nextPath);
        }
      } catch (err) {
        console.warn('Error traversing directory entry:', err);
      }
    }
  }

  const rootEntries: any[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.webkitGetAsEntry) {
      const entry = item.webkitGetAsEntry();
      if (entry) {
        rootEntries.push(entry);
        continue;
      }
    }
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }

  for (const root of rootEntries) {
    await traverseEntry(root);
  }

  return files;
}

/**
 * Uses the modern File System Access API (window.showDirectoryPicker) to allow
 * folder selection directly without triggering Chromium's native "Upload X files to this site?" prompt.
 */
export async function pickDirectoryFilesViaFileSystemAccess(): Promise<{
  files: File[];
  folderName: string;
}> {
  if (
    typeof window !== 'undefined' &&
    'showDirectoryPicker' in window &&
    typeof (window as any).showDirectoryPicker === 'function'
  ) {
    const dirHandle = await (window as any).showDirectoryPicker({ mode: 'read' });
    const folderName = dirHandle.name;
    const files: File[] = [];

    async function traverseDir(handle: any, currentPath: string): Promise<void> {
      for await (const entry of handle.values()) {
        if (entry.kind === 'file') {
          const file: File = await entry.getFile();
          const relativePath = `${currentPath}/${file.name}`;
          (file as any).customRelativePath = relativePath;
          try {
            Object.defineProperty(file, 'webkitRelativePath', {
              value: relativePath,
              writable: true,
              configurable: true
            });
          } catch {
            // Fallback if property is not configurable
          }
          files.push(file);
        } else if (entry.kind === 'directory') {
          await traverseDir(entry, `${currentPath}/${entry.name}`);
        }
      }
    }

    await traverseDir(dirHandle, folderName);
    return { files, folderName };
  }
  throw new Error('FILE_SYSTEM_ACCESS_NOT_AVAILABLE');
}

export async function parseUploadedFile(
  file: File,
  relativePathOverride?: string
): Promise<ParsedSourceMaterial> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const id = `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const relativePath =
    relativePathOverride ||
    (file as any).customRelativePath ||
    file.webkitRelativePath ||
    file.name;
  const folderPath = relativePath.includes('/')
    ? relativePath.substring(0, relativePath.lastIndexOf('/'))
    : undefined;

  if (
    file.type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)
  ) {
    const dataUrl = await prepareUploadImage(file, ext);
    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: 'image',
      extractedText: `[Uploaded Image Note/Quiz Screenshot: ${relativePath}]`,
      imageDataUrl: dataUrl,
      charCount: 0
    };
  }

  if (ext === 'pdf' || file.type === 'application/pdf') {
    const arrayBuffer = await file.arrayBuffer();
    const pdfjsLib = await loadPdfJs();
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer,
      verbosity: 0 // Suppress internal TrueType font & hex stream warning spam in console
    });
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    const discoveredYtIds = new Set<string>();

    try {
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const [content, annotations] = await Promise.all([
          page.getTextContent(),
          page.getAnnotations().catch(() => [])
        ]);

        const strings = content.items.map((item) => ('str' in item ? item.str : ''));
        const cleanedPage = cleanTextbookPageText(strings.join(' '));
        pages.push(cleanedPage);

        for (const ytId of extractYouTubeVideoIds(cleanedPage)) {
          discoveredYtIds.add(ytId);
        }

        // Also inspect PDF hyperlink annotations (catches clickable "Watch Video" links!)
        if (Array.isArray(annotations)) {
          for (const ann of annotations) {
            const linkTarget = String(ann?.url || ann?.unsafeUrl || '');
            if (linkTarget) {
              for (const ytId of extractYouTubeVideoIds(linkTarget)) {
                discoveredYtIds.add(ytId);
              }
            }
          }
        }
      }
    } catch (pdfReadErr) {
      // Non-fatal: we still attempt scanned-PDF rendering below
      console.warn('[documentParser] PDF text extraction error:', pdfReadErr);
    }

    const fullText = pages
      .map((p, idx) => (p ? `[Page ${idx + 1}] ${p}` : ''))
      .filter(Boolean)
      .join('\n\n')
      .trim();

    // ── Scanned PDF detection ──────────────────────────────────────────────
    // A PDF with no text on any page is an image-only scan. One with only a line or two per
    // page (running headers, page numbers) is a scan with a stray text layer: its content is
    // in the images. Either way, render the pages so the caller can send them to vision OCR
    // rather than building a bank from the headers alone.
    const density = pdf.numPages > 0 ? classifyPdfTextDensity(pages.map((p) => p.length)) : 'text';
    let pageImageDataUrls: string[] | undefined;
    let scannedReason: 'no_text' | 'sparse_text' | undefined;
    if (density !== 'text') {
      try {
        pageImageDataUrls = await renderScannedPdfPages(pdf);
      } catch (renderErr) {
        console.warn('[documentParser] Failed to render scanned PDF pages:', renderErr);
        pageImageDataUrls = [];
      }
      // A sparse file whose pages cannot be rendered cannot be OCR'd, so keep treating its
      // text layer as the content instead of flagging a file nothing can be done about.
      if (density === 'no_text' || pageImageDataUrls.length > 0) scannedReason = density;
    }
    const isScannedPdf = scannedReason !== undefined;

    // Cleanly release PDF document instance and close worker message channels
    await pdf.destroy().catch(() => {});

    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: 'pdf',
      extractedText: fullText,
      charCount: fullText.length,
      pageCount: pdf.numPages,
      pagesText: pages,
      selectedPageRange: [1, pdf.numPages],
      youtubeVideoIds: Array.from(discoveredYtIds),
      ...(isScannedPdf && { isScannedPdf: true, scannedReason, pageImageDataUrls })
    };
  }

  if (
    ext === 'docx' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const arrayBuffer = await file.arrayBuffer();
    const mammoth = await loadMammoth();
    const [rawResult, htmlResult] = await Promise.all([
      mammoth.extractRawText({ arrayBuffer }),
      mammoth.convertToHtml({ arrayBuffer }).catch(() => ({ value: '' }))
    ]);
    const fullText = (rawResult.value || '').trim();
    const ytIds = new Set<string>([
      ...extractYouTubeVideoIds(fullText),
      ...extractYouTubeVideoIds(htmlResult.value || '')
    ]);
    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: 'docx',
      extractedText: fullText,
      charCount: fullText.length,
      youtubeVideoIds: Array.from(ytIds)
    };
  }

  if (ext === 'html' || ext === 'htm' || file.type === 'text/html') {
    const rawHtml = await file.text();
    const { cleanText, youtubeVideoIds } = parseHtmlContent(rawHtml);
    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: 'html',
      extractedText: cleanText,
      charCount: cleanText.length,
      youtubeVideoIds
    };
  }

  // Legacy binary Word files cannot be read in the browser. They used to fall through to the
  // text reader below and arrive as garbled characters with a green character count, which
  // inflated the estimate and was sent to the model as source material.
  if (ext === 'doc' || file.type === 'application/msword') {
    throw new Error('old Word .doc format — save it as .docx or PDF');
  }

  // Markdown / Plain Text / Code / LaTeX fallback
  let fallbackText: string | null = null;
  try {
    fallbackText = await file.text();
  } catch {
    fallbackText = null;
  }
  // NUL bytes or many replacement characters in the first 2 KB mean a binary file renamed to
  // a text extension; reject it the same way instead of compiling noise.
  if (fallbackText !== null) {
    const head = fallbackText.slice(0, 2048);
    const replacementChars = (head.match(/\uFFFD/g) || []).length;
    if (head.includes('\u0000') || replacementChars > 16) {
      throw new Error('does not look like a text file');
    }
  }
  try {
    if (fallbackText === null) throw new Error('unreadable');
    const rawText = fallbackText;
    const text = rawText.trim();
    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: ext === 'md' || ext === 'markdown' || ext === 'mdown' ? 'markdown' : 'text',
      extractedText: text,
      charCount: text.length,
      youtubeVideoIds: extractYouTubeVideoIds(text)
    };
  } catch (textErr) {
    console.warn(`[documentParser] Failed to read ${file.name} as text:`, textErr);
    return {
      id,
      fileName: file.name,
      relativePath,
      folderPath,
      fileType: 'text',
      extractedText: '',
      charCount: 0,
      youtubeVideoIds: []
    };
  }
}

/**
 * Maximum number of pages to render as images for a scanned PDF.
 * Keeps memory and upload payload reasonable while covering most lecture-note PDFs.
 */
const MAX_SCANNED_PDF_PAGES = 30;

/**
 * Renders each page of a scanned (image-only) PDF to a canvas and returns the pages as
 * data-URL JPEGs. Uses pdf.js's own render pipeline so fonts / rasterisation are consistent.
 *
 * @param pdfDoc  An already-loaded pdf.js PDFDocumentProxy (DO NOT call pdf.destroy() before this)
 * @param scale   Render scale (1.5 = ~96 dpi equivalent; balances quality vs. memory)
 * @returns       Array of data-URL strings, one per rendered page
 */
export async function renderScannedPdfPages(
  pdfDoc: import('pdfjs-dist').PDFDocumentProxy,
  scale = 1.5
): Promise<string[]> {
  const numPages = Math.min(pdfDoc.numPages, MAX_SCANNED_PDF_PAGES);
  const dataUrls: string[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        page.cleanup();
        continue;
      }

      await page.render({ canvasContext: ctx, viewport }).promise;
      // JPEG, not PNG: a scanned page is a photo-like bitmap, and a PNG page can run to
      // megabytes. pdf.js paints a white background first, so JPEG has no alpha to lose.
      dataUrls.push(canvas.toDataURL('image/jpeg', 0.8));
      page.cleanup();

      // Release the canvas backing store so large PDFs don't OOM the browser tab
      canvas.width = 0;
      canvas.height = 0;
    } catch (renderErr) {
      console.warn(`[documentParser] renderScannedPdfPages: page ${pageNum} failed`, renderErr);
    }
  }

  return dataUrls;
}

/**
 * Dynamically slices a parsed PDF textbook to a user-selected page range (e.g., Pages 15..280)
 * without re-reading the binary file.
 */
export function slicePdfPageRange(
  material: ParsedSourceMaterial,
  startPage: number,
  endPage: number
): ParsedSourceMaterial {
  if (!material.pagesText || material.pagesText.length === 0) {
    return material;
  }
  const total = material.pagesText.length;
  const safeStart = Math.max(1, Math.min(total, startPage));
  const safeEnd = Math.max(safeStart, Math.min(total, endPage));

  const slicedText = material.pagesText
    .slice(safeStart - 1, safeEnd)
    .map((p, idx) => (p ? `[Page ${safeStart + idx}] ${p}` : ''))
    .filter(Boolean)
    .join('\n\n')
    .trim();

  return {
    ...material,
    selectedPageRange: [safeStart, safeEnd],
    extractedText: slicedText,
    charCount: slicedText.length
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

/** Long edge, in px, that uploaded images are scaled down to before they are stored. */
export const UPLOAD_IMAGE_MAX_EDGE_PX = 1600;
/** Images within the edge limit and at most this size are kept byte-for-byte. */
const UPLOAD_IMAGE_KEEP_BYTES = 1_500_000;

/** Decoded pixels for a file: createImageBitmap where available, an <img> otherwise. */
async function decodeImage(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close()
    };
  }
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image could not be decoded'));
      img.src = objectUrl;
    });
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => URL.revokeObjectURL(objectUrl)
  };
}

/**
 * Reads an uploaded image for the compiler, scaled to UPLOAD_IMAGE_MAX_EDGE_PX on its long edge
 * and saved as JPEG 0.8, the same treatment scanned PDF pages get. Every image goes with up to
 * every batch, so a 12-megapixel phone photo used to be uploaded at full size again and again
 * on slow, paid data. Small images, SVGs and GIFs are kept as they are, and so is any original
 * the re-encoded copy would not be smaller than.
 */
async function prepareUploadImage(file: File, ext: string): Promise<string> {
  const lowerType = file.type.toLowerCase();
  if (
    ext === 'svg' ||
    ext === 'gif' ||
    lowerType === 'image/svg+xml' ||
    lowerType === 'image/gif' ||
    typeof document === 'undefined'
  ) {
    return readFileAsDataUrl(file);
  }
  let jpeg: string | null = null;
  try {
    const image = await decodeImage(file);
    try {
      const longEdge = Math.max(image.width, image.height);
      if (longEdge > UPLOAD_IMAGE_MAX_EDGE_PX || file.size > UPLOAD_IMAGE_KEEP_BYTES) {
        const scale = Math.min(1, UPLOAD_IMAGE_MAX_EDGE_PX / longEdge);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          // JPEG has no alpha: paint white first so transparent screenshots do not turn black.
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
          jpeg = canvas.toDataURL('image/jpeg', 0.8);
        }
        // Release the canvas backing store straight away (phones run out of memory first).
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      image.close();
    }
  } catch (err) {
    console.warn(`[documentParser] Could not downscale ${file.name}; keeping the original.`, err);
  }
  // Base64 length of the original, to keep whichever upload is smaller.
  const originalLength = Math.ceil(file.size / 3) * 4 + `data:${lowerType};base64,`.length;
  if (jpeg && jpeg.startsWith('data:image/jpeg') && jpeg.length < originalLength) return jpeg;
  return readFileAsDataUrl(file);
}

/**
 * Splits large textbook/quiz text into clean ~3,500 character chunks along paragraph boundaries
 */
export function chunkMaterialText(fullText: string, maxChunkChars = 3500): string[] {
  const clean = fullText.trim();
  if (!clean) return [];
  if (clean.length <= maxChunkChars) return [clean];

  // Split by paragraph breaks first, then subdivide any oversized block by single newlines or sentences
  const rawParagraphs = clean.split(/\n{2,}/);
  const atomicBlocks: string[] = [];

  for (const para of rawParagraphs) {
    if (para.length <= maxChunkChars) {
      atomicBlocks.push(para);
    } else {
      const lines = para.split(/\n+/);
      for (const line of lines) {
        if (line.length <= maxChunkChars) {
          atomicBlocks.push(line);
        } else {
          for (let i = 0; i < line.length; i += maxChunkChars) {
            atomicBlocks.push(line.slice(i, i + maxChunkChars));
          }
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const block of atomicBlocks) {
    if ((current + '\n\n' + block).length > maxChunkChars && current.length > 0) {
      chunks.push(current.trim());
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
}

export interface StratifiedSourceInput {
  label: string;
  category: 'document' | 'youtube' | 'notes';
  text: string;
}

/**
 * Stratified Full-Syllabus Sampler for Final Exams:
 * Ensures that even if a student uploads a 500-page textbook, 8 unit documents, and 15 YouTube videos,
 * EVERY batch receives an evenly stratified cross-section across ALL documents, chapters (start, middle, end),
 * and YouTube transcripts instead of only reading the first few pages of the first file.
 */
export function buildStratifiedBatchChunks(
  sources: StratifiedSourceInput[],
  totalBatches: number,
  maxBatchChars = 4800
): {
  batchChunks: string[];
  totalSubChunks: number;
  coveredSourcesCount: number;
} {
  const validSources = sources.filter((s) => s.text && s.text.trim().length > 0);
  const safeBatches = Math.max(1, totalBatches);

  if (validSources.length === 0) {
    return {
      batchChunks: [],
      totalSubChunks: 0,
      coveredSourcesCount: 0
    };
  }

  // Break each source into smaller ~1,000-char segments labeled with its source title
  const perSourceSegments: Array<Array<{ header: string; body: string }>> = validSources.map(
    (src) => {
      const rawSegs = chunkMaterialText(src.text, 1000);
      return rawSegs.map((seg, idx) => ({
        header: `[${src.category.toUpperCase()}: ${src.label} (Part ${idx + 1}/${rawSegs.length})]`,
        body: seg
      }));
    }
  );

  const totalSubChunks = perSourceSegments.reduce((acc, arr) => acc + arr.length, 0);

  // Interleave segments round-robin across all sources and across early/middle/late positions
  const interleavedPool: Array<{ header: string; body: string }> = [];
  const maxLen = Math.max(...perSourceSegments.map((arr) => arr.length), 1);

  for (let step = 0; step < maxLen; step++) {
    for (const srcArr of perSourceSegments) {
      if (srcArr.length === 0) continue;
      // Spread index across early, middle, and late chapters of each source
      const spreadIdx =
        srcArr.length <= 3
          ? step % srcArr.length
          : Math.floor(
              (step * Math.max(1, Math.floor(srcArr.length / 3)) + Math.floor(step / 3)) %
                srcArr.length
            );
      if (step < srcArr.length || maxLen <= validSources.length) {
        interleavedPool.push(srcArr[spreadIdx]);
      }
    }
  }

  // Partition the interleaved pool across `safeBatches` using contiguous windows so every batch
  // walks sequentially across [Document 1, Document 2, YouTube 1, YouTube 2, ...]
  const batchChunks: string[] = [];
  const totalPool = interleavedPool.length;

  for (let b = 0; b < safeBatches; b++) {
    const pickedBlocks: string[] = [];
    let currentChars = 0;
    const startOffset = Math.floor((b * totalPool) / safeBatches);

    for (let k = 0; k < totalPool; k++) {
      const poolIdx = (startOffset + k) % totalPool;
      const seg = interleavedPool[poolIdx];
      const formatted = `${seg.header}\n${seg.body}`;
      if (currentChars + formatted.length > maxBatchChars && pickedBlocks.length > 0) {
        break;
      }
      pickedBlocks.push(formatted);
      currentChars += formatted.length;
    }

    batchChunks.push(pickedBlocks.join('\n\n'));
  }

  return {
    batchChunks,
    totalSubChunks,
    coveredSourcesCount: validSources.length
  };
}
