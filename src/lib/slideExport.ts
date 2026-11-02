import type { SlideDeckArtifact } from '../../worker/tools/studyForge';

/**
 * Slide deck export: PPTX (a real file, built in the browser) and PDF (print-to-PDF of a 16:9
 * document, so the student's own browser does the rendering — Myanmar glyphs included).
 */

/** Bullets and notes are written as light Markdown/LaTeX; slides need plain text. */
export function plainSlideText(raw: string): string {
  return raw
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slideDeckFileBase(title: string): string {
  return title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'slide-deck';
}

/** Builds a 16:9 .pptx file. pptxgenjs is loaded on demand so it stays out of the main bundle. */
export async function slideDeckToPptx(artifact: SlideDeckArtifact): Promise<Blob> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 × 7.5 in
  pptx.title = artifact.title;
  pptx.author = 'Practice Exam';

  const cover = pptx.addSlide();
  cover.background = { color: '18181B' };
  cover.addShape(pptx.ShapeType.rect, { x: 0.8, y: 2.6, w: 0.12, h: 2.2, fill: { color: 'BE185D' }, line: { color: 'BE185D' } });
  cover.addText(plainSlideText(artifact.title), {
    x: 1.2, y: 2.4, w: 11.2, h: 2.6, fontSize: 40, bold: true, color: 'FFFFFF', valign: 'middle', fit: 'shrink'
  });
  cover.addText(`${artifact.slides.length} slides`, {
    x: 1.2, y: 5.1, w: 11, h: 0.5, fontSize: 16, color: 'F472B6'
  });

  artifact.slides.forEach((slide, idx) => {
    const s = pptx.addSlide();
    s.background = { color: 'FFFFFF' };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.12, fill: { color: 'BE185D' }, line: { color: 'BE185D' } });
    s.addText(`SLIDE ${idx + 1}`, {
      x: 0.7, y: 0.45, w: 6, h: 0.35, fontSize: 12, bold: true, color: '52525B', fontFace: 'Consolas'
    });
    s.addText(plainSlideText(slide.title), {
      x: 0.7, y: 0.85, w: 11.9, h: 1.2, fontSize: 32, bold: true, color: '18181B', valign: 'top', fit: 'shrink'
    });
    s.addText(
      slide.bullets.map((b) => ({
        text: plainSlideText(b),
        options: { bullet: { indent: 22 }, breakLine: true, paraSpaceAfter: 10 }
      })),
      { x: 0.7, y: 2.2, w: 11.9, h: 4.6, fontSize: 20, color: '18181B', valign: 'top', fit: 'shrink' }
    );
    if (slide.notes) s.addNotes(plainSlideText(slide.notes));
  });

  const output = await pptx.write({ outputType: 'blob' });
  return output as Blob;
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Opens the deck as 16:9 pages in a new window and starts the print dialog, where "Save as PDF"
 * produces the file. Returns false if the browser blocked the popup.
 */
export function openSlideDeckPrint(artifact: SlideDeckArtifact): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;

  const pages = [
    `<section class="page cover"><h1>${esc(plainSlideText(artifact.title))}</h1><p>${artifact.slides.length} slides</p></section>`,
    ...artifact.slides.map(
      (slide, idx) => `<section class="page">
        <p class="kicker">SLIDE ${idx + 1}</p>
        <h2>${esc(plainSlideText(slide.title))}</h2>
        <ul>${slide.bullets.map((b) => `<li>${esc(plainSlideText(b))}</li>`).join('')}</ul>
      </section>`
    )
  ].join('');

  win.document.write(`<!doctype html><html><head><meta charset="utf-8">
<title>${esc(artifact.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Myanmar:wght@400;700&family=Source+Serif+4:wght@700&display=swap" rel="stylesheet" />
<style>
  @page { size: 13.333in 7.5in; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Noto Sans Myanmar', system-ui, sans-serif; color: #18181B; }
  .page { width: 13.333in; height: 7.5in; padding: 0.8in 0.9in; position: relative; overflow: hidden; page-break-after: always; background: #fff; border-top: 0.12in solid #BE185D; }
  .page:last-child { page-break-after: auto; }
  .cover { background: #18181B; color: #fff; display: flex; flex-direction: column; justify-content: center; border-top: none; padding-left: 1.2in; }
  .cover h1 { font-family: 'Source Serif 4', Georgia, serif; font-size: 44pt; margin: 0 0 0.3in; line-height: 1.15; }
  .cover p { color: #F472B6; font-size: 16pt; margin: 0; }
  .kicker { font-family: ui-monospace, Menlo, monospace; font-size: 11pt; font-weight: 700; color: #52525B; margin: 0 0 0.15in; }
  h2 { font-family: 'Source Serif 4', Georgia, serif; font-size: 38pt; line-height: 1.2; margin: 0 0 0.35in; }
  ul { margin: 0; padding-left: 0.35in; font-size: 26pt; line-height: 1.45; }
  li { margin-bottom: 0.2in; }
  li::marker { color: #BE185D; }
</style></head><body>${pages}</body></html>`);
  win.document.close();
  // Wait for the fonts so the printed pages use the right Myanmar and serif glyphs.
  const fonts = (win.document as Document & { fonts?: FontFaceSet }).fonts;
  const start = () => setTimeout(() => win.print(), 250);
  if (fonts?.ready) fonts.ready.then(start, start);
  else start();
  return true;
}
