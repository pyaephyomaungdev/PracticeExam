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
import type { ExamBlueprint, InstantiatedExamItem, QuestionBankRecord } from '../db/database';
import { formatMarks, itemMaxMarks, sumMaxMarks } from './examScoring';
import { buildOmrSheetHtml } from './omrSheet';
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
  blueprint?: ExamBlueprint;
  columns?: 1 | 2;
  includeOmr?: boolean;
  /** When true, shows [serialCode], topic, and question type in item headers. Default false for clean exam paper. */
  includeMetadata?: boolean;
}

function correctAnswerText(item: InstantiatedExamItem): string {
  return Array.isArray(item.resolvedCorrectAnswer)
    ? item.resolvedCorrectAnswer.join('  +  ')
    : String(item.resolvedCorrectAnswer ?? '');
}

async function itemOptionsHtml(item: InstantiatedExamItem): Promise<string> {
  if (item.type === 'matching' && item.pairs && item.pairs.length > 0) {
    const lefts: string[] = [];
    for (const pair of item.pairs) {
      lefts.push(`<li>${await renderMathToHtml(pair.left)}</li>`);
    }
    const rights =
      item.shuffledOptions.length > 0 ? item.shuffledOptions : item.pairs.map((p) => p.right);
    const rightItems: string[] = [];
    for (const right of rights) {
      rightItems.push(`<li>${await renderMathToHtml(right)}</li>`);
    }
    return `<div class="matching"><ol class="match-left">${lefts.join('')}</ol><ol class="options">${rightItems.join('')}</ol></div>`;
  }
  if (item.type === 'fill_blank') {
    return `<p class="answer-space">Write the missing term(s) in the blank(s) above.</p>`;
  }
  if (item.type === 'short_answer') {
    const limit = item.wordLimit ? ` (about ${item.wordLimit} words)` : '';
    return `<p class="answer-space">Short answer${limit}:</p><p class="answer-block"></p><p class="answer-block"></p>`;
  }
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

async function itemHtml(
  item: InstantiatedExamItem,
  index: number,
  options?: MockPaperOptions
): Promise<string> {
  const marks = formatMarks(itemMaxMarks(item));
  const showMeta = options?.includeMetadata === true;
  let stem = await renderMathToHtml(item.renderedQuestionText);
  if (item.type === 'fill_blank') {
    stem = stem.replace(/\[\[blank\]\]/gi, '<span class="print-blank"></span>');
  }

  const metaParts: string[] = [];
  if (item.serialCode)
    metaParts.push(`<span class="item-code">[${escapeHtml(item.serialCode)}]</span>`);
  if (item.topic) metaParts.push(`<span class="item-topic">${escapeHtml(item.topic)}</span>`);
  if (item.type)
    metaParts.push(`<span class="item-type">${escapeHtml(enumLabel(item.type))}</span>`);

  const metaHtml =
    showMeta && metaParts.length > 0 ? `<span class="item-meta">${metaParts.join(' ')}</span>` : '';

  return `<article class="item">
    <div class="item-head">
      <div class="item-head-left">
        <span class="item-num">ITEM ${index + 1}</span>
        ${metaHtml}
      </div>
      <span class="item-mark">[${marks} mark${marks === '1' ? '' : 's'}]</span>
    </div>
    <div class="item-text">${stem}</div>
    ${await itemOptionsHtml(item)}
  </article>`;
}

async function schemeItemHtml(
  item: InstantiatedExamItem,
  index: number,
  options?: MockPaperOptions
): Promise<string> {
  const showMeta = options?.includeMetadata === true;
  const marks = formatMarks(itemMaxMarks(item));
  const steps: string[] = [];
  for (const step of item.renderedSteps ?? []) {
    steps.push(`<li>
        ${step.title ? `<p class="step-title">${escapeHtml(step.title)}</p>` : ''}
        ${step.formula ? `<div class="step-formula">${await stepFormulaHtml(step.formula)}</div>` : ''}
        <p class="step-explanation">${await renderMathToHtml(step.explanation)}</p>
      </li>`);
  }
  const answer =
    item.type === 'matching' && item.pairs
      ? item.pairs.map((p) => `${p.left} → ${p.right}`).join('; ')
      : correctAnswerText(item);

  const metaHtml =
    showMeta && item.serialCode
      ? `<span class="item-meta"><span class="item-code">[${escapeHtml(item.serialCode)}]</span></span>`
      : '';

  return `<article class="scheme-item">
    <div class="item-head">
      <div class="item-head-left">
        <span class="item-num">ITEM ${index + 1}</span>
        ${metaHtml}
      </div>
      <span class="item-mark">[${marks} mark${marks === '1' ? '' : 's'}]</span>
    </div>
    <p class="scheme-answer"><span class="scheme-label">Answer:</span> ${await renderMathToHtml(answer)}</p>
    ${steps ? `<ol class="steps">${steps.join('')}</ol>` : ''}
    ${item.answerRemark ? `<p class="remark">${await renderMathToHtml(item.answerRemark)}</p>` : ''}
  </article>`;
}

function marksTableHtml(items: InstantiatedExamItem[], blueprint?: ExamBlueprint): string {
  if (blueprint && blueprint.sections.length > 0) {
    const rows = blueprint.sections.map((s) => {
      const sectionItems = items.filter((it) => it.sectionId === s.id);
      const count = sectionItems.length || s.questionCount;
      const marks =
        sectionItems.length > 0 ? sumMaxMarks(sectionItems) : count * s.marksPerQuestion;
      const penalty = s.negativeMarks ? ` · −${formatMarks(s.negativeMarks)} if wrong` : '';
      return `<p>${escapeHtml(s.label)} · ${escapeHtml(s.title)} · ${count} × ${formatMarks(s.marksPerQuestion)} = ${formatMarks(marks)} marks${penalty}</p>`;
    });
    rows.push(
      `<p><strong>TOTAL ${formatMarks(blueprint.totalMarks || sumMaxMarks(items))} marks</strong></p>`
    );
    return rows.join('');
  }
  const uniform = items.every((it) => itemMaxMarks(it) === 1);
  if (uniform)
    return `<p><strong>Answer ALL ${items.length} items.</strong> Each item carries one mark.</p>`;
  return `<p><strong>Answer ALL ${items.length} items.</strong> TOTAL MARKS: ${formatMarks(sumMaxMarks(items))}.</p>`;
}

async function papersHtml(
  items: InstantiatedExamItem[],
  blueprint?: ExamBlueprint,
  options?: MockPaperOptions
): Promise<string> {
  if (!blueprint || blueprint.sections.length === 0) {
    const parts: string[] = [];
    for (const [i, item] of items.entries()) parts.push(await itemHtml(item, i, options));
    return parts.join('');
  }
  const chunks: string[] = [];
  for (const section of blueprint.sections) {
    const sectionItems = items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.sectionId === section.id);
    if (sectionItems.length === 0) continue;
    const marks = sumMaxMarks(sectionItems.map((s) => s.item));
    chunks.push(`<section class="section-cover">
      <p class="kicker">${escapeHtml(section.label)}</p>
      <h2>${escapeHtml(section.label)} — ${escapeHtml(section.title)}</h2>
      <p class="section-meta"><span>${sectionItems.length} items${
        section.timeLimitMin ? ` · ${section.timeLimitMin} minutes` : ''
      }</span><span>${formatMarks(marks)} marks</span></p>
      ${section.instructions ? `<p>${escapeHtml(section.instructions)}</p>` : ''}
    </section>`);
    for (const { item, index } of sectionItems) {
      chunks.push(await itemHtml(item, index, options));
    }
  }
  const unsectioned = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.sectionId);
  for (const { item, index } of unsectioned) {
    chunks.push(await itemHtml(item, index, options));
  }
  return chunks.join('');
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
  const totalMarks = options.blueprint?.totalMarks ?? sumMaxMarks(items);
  const colClass = options.columns === 2 ? ' papers-2col' : '';

  const papers = await papersHtml(items, options.blueprint, options);
  const schemeItems = await Promise.all(items.map((item, i) => schemeItemHtml(item, i, options)));
  const sectionTotals =
    options.blueprint?.sections
      .map((s) => {
        const subset = items.filter((it) => it.sectionId === s.id);
        return `<p>${escapeHtml(s.label)} subtotal: ${formatMarks(sumMaxMarks(subset))} marks</p>`;
      })
      .join('') ?? '';
  const scheme =
    includeScheme && items.length > 0
      ? `<section class="scheme">
          <header class="scheme-header">
            <p class="kicker">FOR MARKING — KEEP FROM THE STUDENT</p>
            <h2>Marking Scheme</h2>
            ${sectionTotals}
          </header>
          ${schemeItems.join('')}
        </section>`
      : '';
  const omr =
    options.includeOmr === true
      ? `<section class="omr-embed">${buildOmrSheetHtml({ bank, items, columns: options.columns === 1 ? 1 : 2, fragment: true })}</section>`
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
  html, body { margin: 0; background: #fff; color: #18181B; color-scheme: light; font-family: 'Noto Sans Myanmar', system-ui, sans-serif; font-size: 11pt; line-height: 1.55; }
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
  .section-cover { page-break-before: always; border-top: 0.08in solid #BE185D; padding-top: 18px; margin: 0 0 22px; page-break-inside: avoid; }
  .section-cover:first-of-type { page-break-before: auto; }
  .section-cover h2 { font-family: 'Source Serif 4', Georgia, serif; font-size: 16pt; margin: 4px 0; }
  .section-meta { display: flex; justify-content: space-between; align-items: baseline; font-family: ui-monospace, Menlo, monospace; font-size: 9.5pt; font-weight: 700; margin: 8px 0; }
  .papers-2col { column-count: 2; column-gap: 24px; }
  .papers-2col .item, .papers-2col .section-cover { break-inside: avoid; }
  .papers-2col .section-cover { column-span: all; }
  .print-blank { display: inline-block; min-width: 5.5em; border-bottom: 1.2px solid #18181B; margin: 0 0.2em; height: 0.95em; vertical-align: baseline; }
  .matching { display: flex; gap: 24px; }
  .match-left, .matching .options { flex: 1; }
  .answer-block { min-height: 48px; border-bottom: 1px solid #18181B; margin: 6px 0 0; }
  .omr-embed { page-break-before: always; }
  .item-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; font-family: ui-monospace, Menlo, monospace; font-size: 8.5pt; font-weight: 700; color: #52525B; letter-spacing: 0.04em; margin: 0 0 5px; }
  .item-head-left { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
  .item-num { font-weight: 800; color: #18181B; }
  .item-meta { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-weight: 600; color: #71717A; }
  .item-code { color: #52525B; }
  .item-topic { color: #27272A; }
  .item-type { color: #71717A; }
  .item-mark { margin-left: auto; font-weight: 700; color: #18181B; white-space: nowrap; }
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
      <span>TOTAL MARKS: ${formatMarks(totalMarks)}</span>
      <span>ITEMS: ${items.length}</span>
    </div>
    <p class="name-row">Name: <span class="blank-line"></span> &nbsp; Date: <span class="blank-line" style="min-width:130px"></span></p>
  </header>
  <div class="instructions">
    ${marksTableHtml(items, options.blueprint)}
    <p>Write your answers in the spaces provided. Where a calculation is required, show your working.</p>
  </div>
  <div class="${colClass.trim()}">${papers}</div>
  ${scheme}
  ${omr}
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
