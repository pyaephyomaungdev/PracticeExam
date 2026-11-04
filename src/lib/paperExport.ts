/**
 * Printable mock paper export.
 *
 * Same strategy as the slide deck export (src/lib/slideExport.ts): the student's own
 * browser does the rendering — a popup document is written and the native print dialog
 * produces the PDF ("Save as PDF"). No PDF library in the bundle, and Myanmar glyphs are
 * rendered by the same web fonts the app already uses.
 *
 * Math is rendered to static HTML with the app's own KaTeX (in the main window, where the
 * library is loaded); the popup only needs the KaTeX stylesheet and fonts — no scripts.
 */

import { getKatex, loadKatex } from './katexLoader';
import type { InstantiatedExamItem, QuestionBankRecord } from '../db/database';
import { normalizeInlineMath, sanitizeFormula, wrapBareLatex } from './mathSanitize';
import { enumLabel } from './labels';

const MATH_SPLIT = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;

export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function katexHtml(expr: string, displayMode: boolean): Promise<string> {
  await loadKatex();
  const katex = getKatex();
  if (!katex) return `<code>${escapeHtml(expr)}</code>`;
  try {
    return katex.renderToString(expr, { displayMode, throwOnError: false });
  } catch {
    return `<code>${escapeHtml(expr)}</code>`;
  }
}

/** Text (possibly containing $…$ / $$…$$ / bare LaTeX) → static HTML with rendered math. */
export async function renderMathToHtml(text: string): Promise<string> {
  const source = normalizeInlineMath(wrapBareLatex(String(text ?? '')));
  const parts: string[] = [];
  for (const part of source.split(MATH_SPLIT)) {
    if (!part) continue;
    if (part.startsWith('$$') && part.endsWith('$$')) {
      parts.push(await katexHtml(part.slice(2, -2), true));
    } else if (part.startsWith('$') && part.endsWith('$')) {
      parts.push(await katexHtml(part.slice(1, -1), false));
    } else {
      parts.push(escapeHtml(part).replace(/\n/g, '<br>'));
    }
  }
  return parts.join('');
}

/** A solution-step formula, cleaned the same way the booklet renders it. */
async function stepFormulaHtml(formula: string): Promise<string> {
  return katexHtml(sanitizeFormula(formula), true);
}

export interface MockPaperOptions {
  /** Minutes printed as TIME ALLOWED; omitted prints a blank to hand-write. */
  timeLimitMin?: number;
  /** Append the MARKING SCHEME section (answers + derivations). Default false: a student copy must not show answers. */
  includeMarkingScheme?: boolean;
}

function correctAnswerText(item: InstantiatedExamItem): string {
  return Array.isArray(item.resolvedCorrectAnswer)
    ? item.resolvedCorrectAnswer.join('  +  ')
    : String(item.resolvedCorrectAnswer ?? '');
}

async function itemOptionsHtml(item: InstantiatedExamItem): Promise<string> {
  const options = item.shuffledOptions ?? [];
  if (options.length === 0) {
    const unit = item.unit ? ` ${escapeHtml(item.unit)}` : '';
    const toleranceHint =
      item.decimals !== undefined
        ? `Give your answer to ${item.decimals} decimal place${item.decimals === 1 ? '' : 's'}.`
        : 'Small differences in the last digit are accepted.';
    return `<p class="answer-space">Answer: <span class="answer-line"></span>${unit}<span class="hint">(${escapeHtml(toleranceHint)})</span></p>`;
  }
  const listItems: string[] = [];
  for (const opt of options) {
    listItems.push(`<li>${await renderMathToHtml(opt)}</li>`);
  }
  return `<ol class="options">${listItems.join('')}</ol>`;
}

async function itemHtml(item: InstantiatedExamItem, index: number): Promise<string> {
  return `<article class="item">
    <p class="item-head">ITEM ${index + 1} · [${escapeHtml(item.serialCode)}] · ${escapeHtml(item.topic)} · ${escapeHtml(enumLabel(item.type))}</p>
    <div class="item-text">${await renderMathToHtml(item.renderedQuestionText)}</div>
    ${await itemOptionsHtml(item)}
  </article>`;
}

async function schemeItemHtml(item: InstantiatedExamItem, index: number): Promise<string> {
  const steps: string[] = [];
  for (const step of item.renderedSteps ?? []) {
    steps.push(`<li>
        ${step.title ? `<p class="step-title">${escapeHtml(step.title)}</p>` : ''}
        ${step.formula ? `<div class="step-formula">${await stepFormulaHtml(step.formula)}</div>` : ''}
        <p class="step-explanation">${await renderMathToHtml(step.explanation)}</p>
      </li>`);
  }
  return `<article class="scheme-item">
    <p class="item-head">ITEM ${index + 1} · [${escapeHtml(item.serialCode)}]</p>
    <p class="scheme-answer"><span class="scheme-label">Answer:</span> ${await renderMathToHtml(correctAnswerText(item))}</p>
    ${steps ? `<ol class="steps">${steps.join('')}</ol>` : ''}
    ${item.answerRemark ? `<p class="remark">${await renderMathToHtml(item.answerRemark)}</p>` : ''}
  </article>`;
}

/** Builds the complete standalone print document. Pure string work, so it is unit-testable. */
export async function buildMockPaperHtml(
  bank: QuestionBankRecord,
  items: InstantiatedExamItem[],
  options: MockPaperOptions = {}
): Promise<string> {
  const includeScheme = options.includeMarkingScheme ?? false;
  const timeCell =
    options.timeLimitMin !== undefined
      ? escapeHtml(String(options.timeLimitMin))
      : '<span class="blank-line"></span>';

  const paperParts: string[] = [];
  for (const [i, item] of items.entries()) {
    paperParts.push(await itemHtml(item, i));
  }
  const papers = paperParts.join('');
  const scheme =
    includeScheme && items.length > 0
      ? `<section class="scheme">
          <header class="scheme-header">
            <p class="kicker">FOR MARKING — KEEP FROM THE STUDENT</p>
            <h2>Marking Scheme</h2>
          </header>
          ${(await Promise.all(items.map((item, i) => schemeItemHtml(item, i)))).join('')}
        </section>`
      : '';

  return `<!doctype html><html><head><meta charset="utf-8">
<title>${escapeHtml(bank.title)} — Practice Paper</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Myanmar:wght@400;700&family=Source+Serif+4:opsz,wght@8..60,700&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css" crossorigin="anonymous" />
<style>
  @page { size: A4 portrait; margin: 0.65in; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Noto Sans Myanmar', system-ui, sans-serif; color: #18181B; font-size: 11pt; line-height: 1.55; }
  .kicker { font-family: ui-monospace, Menlo, monospace; font-size: 8.5pt; font-weight: 700; letter-spacing: 0.12em; color: #52525B; margin: 0; }
  .sheet-header { border-top: 0.09in solid #BE185D; border-bottom: 2.5px solid #18181B; padding-top: 10px; padding-bottom: 14px; margin-bottom: 18px; }
  .sheet-header h1 { font-family: 'Source Serif 4', Georgia, serif; font-size: 20pt; margin: 6px 0 2px; line-height: 1.2; }
  .sheet-sub { font-family: ui-monospace, Menlo, monospace; font-size: 9.5pt; color: #52525B; margin: 0 0 10px; }
  .meta-row { display: flex; flex-wrap: wrap; gap: 10px 28px; font-family: ui-monospace, Menlo, monospace; font-size: 9.5pt; font-weight: 700; }
  .meta-row .blank-line { display: inline-block; min-width: 90px; border-bottom: 1px solid #18181B; }
  .name-row { margin-top: 10px; font-family: ui-monospace, Menlo, monospace; font-size: 9.5pt; }
  .name-row .blank-line { display: inline-block; min-width: 260px; border-bottom: 1px solid #18181B; }
  .instructions { border: 1.5px solid #18181B; padding: 9px 12px; font-size: 9.5pt; margin: 0 0 20px; }
  .instructions p { margin: 2px 0; }
  .item { margin: 0 0 18px; page-break-inside: avoid; }
  .item-head { font-family: ui-monospace, Menlo, monospace; font-size: 8.5pt; font-weight: 700; color: #52525B; letter-spacing: 0.06em; margin: 0 0 4px; }
  .item-text { font-size: 11.5pt; margin: 0 0 8px; }
  .options { margin: 0; padding-left: 30px; }
  .options li { margin: 3px 0; }
  .options li::marker { font-family: ui-monospace, Menlo, monospace; font-weight: 700; }
  .answer-space { margin: 10px 0 0; font-weight: 700; }
  .answer-line { display: inline-block; min-width: 200px; border-bottom: 1.2px solid #18181B; }
  .answer-space .hint { font-weight: 400; font-size: 8.5pt; color: #52525B; margin-left: 10px; }
  .scheme { page-break-before: always; }
  .scheme-header { border-bottom: 2.5px solid #18181B; margin-bottom: 16px; padding-bottom: 8px; }
  .scheme-header h2 { font-family: 'Source Serif 4', Georgia, serif; font-size: 17pt; margin: 4px 0 0; }
  .scheme-item { margin: 0 0 14px; page-break-inside: avoid; }
  .scheme-answer { margin: 0 0 4px; font-size: 11pt; }
  .scheme-label { font-family: ui-monospace, Menlo, monospace; font-size: 8.5pt; font-weight: 700; letter-spacing: 0.06em; color: #15803D; margin-right: 8px; }
  .steps { margin: 0; padding-left: 22px; font-size: 10pt; }
  .steps li { margin: 0 0 6px; }
  .step-title { font-weight: 700; font-size: 9.5pt; margin: 0; }
  .step-formula { margin: 3px 0; }
  .step-explanation { margin: 2px 0 0; }
  .remark { font-size: 9.5pt; font-style: italic; color: #52525B; margin: 4px 0 0; }
  .katex { font-size: 1.05em; }
</style></head><body>
  <header class="sheet-header">
    <p class="kicker">PRACTICE EXAMINATION</p>
    <h1>${escapeHtml(bank.title)}</h1>
    <p class="sheet-sub">${escapeHtml(bank.code)}${bank.subject ? ` · ${escapeHtml(bank.subject)}` : ''}</p>
    <div class="meta-row">
      <span>TIME ALLOWED: ${timeCell}${options.timeLimitMin !== undefined ? ' min' : ''}</span>
      <span>TOTAL MARKS: ${items.length}</span>
      <span>ITEMS: ${items.length}</span>
    </div>
    <p class="name-row">Name: <span class="blank-line"></span> &nbsp; Date: <span class="blank-line" style="min-width:130px"></span></p>
  </header>
  <div class="instructions">
    <p><strong>Answer ALL ${items.length} items.</strong> Each item carries one mark.</p>
    <p>Write your answers in the spaces provided. Where a calculation is required, show your working.</p>
  </div>
  ${papers}
  ${scheme}
</body></html>`;
}

/**
 * Opens the paper in a new window and starts the print dialog, where "Save as PDF"
 * produces the file. Returns false when the browser blocked the popup.
 */
export async function openMockPaperPrint(
  bank: QuestionBankRecord,
  items: InstantiatedExamItem[],
  options: MockPaperOptions = {}
): Promise<boolean> {
  const html = await buildMockPaperHtml(bank, items, options);
  const win = window.open('', '_blank');
  if (!win) return false;

  win.document.write(html);
  win.document.close();

  // Wait for fonts so the printed pages carry the right Myanmar and serif glyphs.
  const fonts = (win.document as Document & { fonts?: FontFaceSet }).fonts;
  const start = () => setTimeout(() => win.print(), 250);
  if (fonts?.ready) fonts.ready.then(start, start);
  else start();
  return true;
}
