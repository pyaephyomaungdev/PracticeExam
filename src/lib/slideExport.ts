import type { SlideDeckArtifact } from '../../worker/tools/studyForge';

/**
 * Slide deck export: PPTX (a real file, built in the browser) and PDF (print-to-PDF of a 16:9
 * document, so the student's own browser does the rendering — Myanmar glyphs included).
 */

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ'
};
const SUBSCRIPT: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  h: 'ₕ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  l: 'ₗ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  x: 'ₓ'
};

/** Maps a whole script body to Unicode super/subscripts, or null if any character has no glyph. */
function toScript(body: string, map: Record<string, string>): string | null {
  let out = '';
  for (const ch of body) {
    const mapped = map[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

const LATEX_COMMANDS: Record<string, string> = {
  circ: '∘',
  cdot: '·',
  times: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  infty: '∞',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  leftrightarrow: '↔',
  Leftrightarrow: '⇔',
  iff: '⇔',
  implies: '⇒',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  sum: 'Σ',
  prod: 'Π',
  int: '∫',
  partial: '∂',
  nabla: '∇',
  forall: '∀',
  exists: '∃',
  ldots: '…',
  cdots: '⋯',
  dots: '…',
  prime: '′',
  degree: '°',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  phi: 'φ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Pi: 'Π',
  Sigma: 'Σ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  left: '',
  right: '',
  mathrm: '',
  mathbf: '',
  text: '',
  operatorname: '',
  displaystyle: '',
  quad: ' ',
  qquad: '  ',
  ',': ' ',
  ';': ' ',
  '!': ''
};

/**
 * Turns LaTeX-style notation into readable Unicode for slide text: `f^{-1}(x)` → `f⁻¹(x)`,
 * `\circ` → `∘`, `\frac{a}{b}` → `(a)/(b)`, `x_{n}` → `xₙ`. Anything it cannot map stays readable
 * (`^(…)`, `_(…)`) instead of showing raw backslashes or braces.
 */
export function latexToUnicode(input: string): string {
  let s = input.replace(/\$\$?([^$]+)\$\$?/g, '$1').replace(/\\\(|\\\)|\\\[|\\\]/g, '');

  // Fractions and roots with simple (non-nested) braces.
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
  }

  // Commands → symbols. A backslash with an unknown name is dropped, not shown.
  s = s.replace(/\\([A-Za-z]+|[,;!])/g, (_, name: string) =>
    name in LATEX_COMMANDS ? LATEX_COMMANDS[name] : ''
  );

  // Superscripts and subscripts: braced or single-character.
  const script = (marker: '^' | '_', map: Record<string, string>) => {
    const braced = new RegExp(`\\${marker}\\s*\\{([^{}]*)\\}`, 'g');
    const single = new RegExp(`\\${marker}(-?[A-Za-z0-9])`, 'g');
    s = s.replace(braced, (_, body: string) => toScript(body, map) ?? `${marker}(${body})`);
    s = s.replace(single, (_, body: string) => toScript(body, map) ?? `${marker}${body}`);
  };
  script('^', SUPERSCRIPT);
  script('_', SUBSCRIPT);

  return s
    .replace(/[{}]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Bullets and notes are written as light Markdown/LaTeX; slides need plain text. */
export function plainSlideText(raw: string): string {
  return latexToUnicode(raw)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Slide titles already get a "SLIDE 09 / 10" kicker, so a leading "Slide 9:" is redundant. */
export function slideTitleText(raw: string): string {
  return (
    plainSlideText(raw)
      .replace(/^slide\s*\d+\s*[:.\-–—]\s*/i, '')
      .trim() || plainSlideText(raw)
  );
}

export function slideDeckFileBase(title: string): string {
  return (
    title
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'slide-deck'
  );
}

/** Brand palette, matching the app and the PDF export. */
const BRAND = {
  ink: '18181B',
  body: '27272A',
  muted: '52525B',
  faint: 'A1A1AA',
  rule: 'D4D4D8',
  magenta: 'BE185D',
  pink: 'F472B6',
  paper: 'FFFFFF'
} as const;

const HEADING_FONT = 'Georgia';
const BODY_FONT = 'Arial';
const MONO_FONT = 'Consolas';

/** Bigger type for sparse slides, smaller for dense ones so nothing spills off the slide. */
function bodySizeFor(bullets: string[]): number {
  const chars = bullets.reduce((n, b) => n + b.length, 0);
  if (bullets.length <= 3 && chars <= 260) return 24;
  if (bullets.length <= 5 && chars <= 480) return 20;
  return 17;
}

/** Builds a 16:9 .pptx file. pptxgenjs is loaded on demand so it stays out of the main bundle. */
export async function slideDeckToPptx(artifact: SlideDeckArtifact): Promise<Blob> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 × 7.5 in
  pptx.title = artifact.title;
  pptx.author = 'Practice Exam';
  pptx.company = 'Practice Exam';

  const deckTitle = plainSlideText(artifact.title);
  const total = artifact.slides.length;

  // Cover: dark field, magenta spine, serif title, mono kicker.
  const cover = pptx.addSlide();
  cover.background = { color: BRAND.ink };
  cover.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 0.22,
    h: 7.5,
    fill: { color: BRAND.magenta },
    line: { color: BRAND.magenta }
  });
  cover.addText('PRACTICE EXAM  ·  SLIDE DECK', {
    x: 1.1,
    y: 1.7,
    w: 11,
    h: 0.4,
    fontFace: MONO_FONT,
    fontSize: 13,
    bold: true,
    color: BRAND.pink,
    charSpacing: 2
  });
  cover.addText(deckTitle, {
    x: 1.1,
    y: 2.25,
    w: 11.2,
    h: 2.7,
    fontFace: HEADING_FONT,
    fontSize: 46,
    bold: true,
    color: BRAND.paper,
    valign: 'top',
    fit: 'shrink',
    lineSpacingMultiple: 1.05
  });
  cover.addShape(pptx.ShapeType.rect, {
    x: 1.1,
    y: 5.15,
    w: 1.4,
    h: 0.06,
    fill: { color: BRAND.magenta },
    line: { color: BRAND.magenta }
  });
  cover.addText(`${total} ${total === 1 ? 'slide' : 'slides'}`, {
    x: 1.1,
    y: 5.35,
    w: 6,
    h: 0.45,
    fontFace: BODY_FONT,
    fontSize: 16,
    color: BRAND.faint
  });

  artifact.slides.forEach((slide, idx) => {
    const number = idx + 1;
    const s = pptx.addSlide();
    s.background = { color: BRAND.paper };

    // Top accent bar and footer rule, as in the PDF export.
    s.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.33,
      h: 0.1,
      fill: { color: BRAND.magenta },
      line: { color: BRAND.magenta }
    });
    s.addText(`SLIDE ${String(number).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, {
      x: 0.8,
      y: 0.5,
      w: 6,
      h: 0.35,
      fontFace: MONO_FONT,
      fontSize: 12,
      bold: true,
      color: BRAND.muted,
      charSpacing: 1
    });
    s.addText(slideTitleText(slide.title), {
      x: 0.8,
      y: 0.9,
      w: 11.7,
      h: 1.2,
      fontFace: HEADING_FONT,
      fontSize: 34,
      bold: true,
      color: BRAND.ink,
      valign: 'top',
      fit: 'shrink'
    });
    s.addShape(pptx.ShapeType.rect, {
      x: 0.8,
      y: 2.12,
      w: 1.2,
      h: 0.06,
      fill: { color: BRAND.magenta },
      line: { color: BRAND.magenta }
    });

    const bullets = slide.bullets.map(plainSlideText).filter(Boolean);
    s.addText(
      bullets.map((text, i) => ({
        text,
        options: {
          bullet: { indent: 24 },
          breakLine: i < bullets.length - 1,
          paraSpaceAfter: 14,
          color: BRAND.body
        }
      })),
      {
        x: 0.8,
        y: 2.45,
        w: 11.7,
        h: 4.2,
        fontFace: BODY_FONT,
        fontSize: bodySizeFor(bullets),
        valign: 'top',
        fit: 'shrink',
        lineSpacingMultiple: 1.2
      }
    );

    s.addShape(pptx.ShapeType.line, {
      x: 0.8,
      y: 6.85,
      w: 11.73,
      h: 0,
      line: { color: BRAND.rule, width: 0.75 }
    });
    s.addText(deckTitle, {
      x: 0.8,
      y: 6.92,
      w: 9,
      h: 0.3,
      fontFace: BODY_FONT,
      fontSize: 10,
      color: BRAND.muted
    });
    s.addText(String(number), {
      x: 11.5,
      y: 6.92,
      w: 1.03,
      h: 0.3,
      fontFace: MONO_FONT,
      fontSize: 10,
      bold: true,
      color: BRAND.muted,
      align: 'right'
    });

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
        <h2>${esc(slideTitleText(slide.title))}</h2>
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
