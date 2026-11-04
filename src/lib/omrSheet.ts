/**
 * Printable OMR bubble sheet — A4 HTML, no PDF library.
 *
 * Only MCQ and true/false items get bubbles. Numerical, matching, fill-blank and
 * short-answer items go on a written-answer sheet so a bubble row is never a trap.
 */

import type { InstantiatedExamItem, QuestionBankRecord } from '../db/database';
import { formatMarks } from './examScoring';

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const OMR_BUBBLE_TYPES = new Set(['mcq_single', 'mcq_multi', 'true_false']);

export interface OmrSheetOptions {
  bank: QuestionBankRecord;
  items: InstantiatedExamItem[];
  columns?: number;
  optionsPerQuestion?: number;
  includeNameGrid?: boolean;
  /** When true, return a body fragment (no doctype/html) for embedding in another print document. */
  fragment?: boolean;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export function isOmrBubbleItem(item: Pick<InstantiatedExamItem, 'type'>): boolean {
  return OMR_BUBBLE_TYPES.has(item.type);
}

function bubbleRow(index: number, optionCount: number, trueFalse: boolean): string {
  const letters = trueFalse
    ? ['T', 'F']
    : LETTERS.slice(0, Math.max(2, optionCount));
  const bubbles = letters
    .map(
      (letter) =>
        `<span class="omr-bubble"><span class="omr-oval"></span><span class="omr-letter">${letter}</span></span>`
    )
    .join('');
  return `<li class="omr-row"><span class="omr-num">${String(index + 1).padStart(2, '0')}</span>${bubbles}</li>`;
}

export function buildOmrSheetHtml(opts: OmrSheetOptions): string {
  const columns = Math.max(1, Math.min(3, opts.columns ?? 2));
  const defaultOptions = opts.optionsPerQuestion ?? 4;
  const includeNameGrid = opts.includeNameGrid ?? true;
  const bubbleItems = opts.items.filter(isOmrBubbleItem);
  const writtenItems = opts.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !isOmrBubbleItem(item));

  const colBuckets: string[][] = Array.from({ length: columns }, () => []);
  const perCol = Math.max(1, Math.ceil(bubbleItems.length / columns));
  bubbleItems.forEach((item, i) => {
    const originalIndex = opts.items.indexOf(item);
    const optionCount =
      item.shuffledOptions?.length > 0 ? item.shuffledOptions.length : defaultOptions;
    const col = Math.min(columns - 1, Math.floor(i / perCol));
    colBuckets[col].push(bubbleRow(originalIndex, optionCount, item.type === 'true_false'));
  });

  const columnHtml = colBuckets
    .map(
      (rows) =>
        `<ol class="omr-col">${rows.join('')}</ol>`
    )
    .join('');

  const writtenHtml =
    writtenItems.length === 0
      ? ''
      : `<section class="written">
          <header class="written-header">
            <p class="kicker">WRITTEN ANSWERS — DO NOT BUBBLE</p>
            <h2>Calculation, matching and short answers</h2>
          </header>
          ${writtenItems
            .map(
              ({ item, index }) =>
                `<article class="written-item">
                  <p class="item-head">ITEM ${index + 1} · [${escapeHtml(item.serialCode)}] · ${escapeHtml(item.topic)} · ${formatMarks(item.marks ?? 1)} marks</p>
                  <p class="written-line">Answer: <span class="answer-line"></span></p>
                </article>`
            )
            .join('')}
        </section>`;

  const nameGrid = includeNameGrid
    ? `<p class="name-row">Name: <span class="blank-line"></span> &nbsp; Candidate no: <span class="blank-line" style="min-width:90px"></span> &nbsp; Date: <span class="blank-line" style="min-width:110px"></span></p>`
    : '';

  const omrCss = `.timing { display: flex; gap: 6px; margin: 8px 0; }
  .timing i { display: block; width: 10px; height: 10px; background: #18181B; }
  .omr-grid { display: grid; grid-template-columns: repeat(${columns}, 1fr); gap: 12px; }
  .omr-col { list-style: none; margin: 0; padding: 0; }
  .omr-row { display: flex; align-items: center; gap: 6px; margin: 0 0 5px; page-break-inside: avoid; }
  .omr-num { font-family: ui-monospace, Menlo, monospace; font-size: 8pt; font-weight: 700; width: 1.6rem; }
  .omr-bubble { display: inline-flex; flex-direction: column; align-items: center; gap: 1px; }
  .omr-oval { display: block; width: 14px; height: 9px; border: 1.4px solid #18181B; border-radius: 999px; }
  .omr-letter { font-family: ui-monospace, Menlo, monospace; font-size: 7pt; font-weight: 700; }
  .written { page-break-before: always; }
  .written-header { border-bottom: 2.5px solid #18181B; margin-bottom: 14px; padding-bottom: 8px; }
  .written-header h2 { font-family: 'Source Serif 4', Georgia, serif; font-size: 16pt; margin: 4px 0 0; }
  .written-item { margin: 0 0 16px; page-break-inside: avoid; }`;

  const body = `
  <header class="sheet-header">
    <p class="kicker">OMR ANSWER SHEET</p>
    <h1>${escapeHtml(opts.bank.title)}</h1>
    <p class="sheet-sub">${escapeHtml(opts.bank.code)}${opts.bank.subject ? ` · ${escapeHtml(opts.bank.subject)}` : ''}</p>
    <div class="timing" aria-hidden="true">${'<i></i>'.repeat(12)}</div>
    ${nameGrid}
    <p class="marks">${bubbleItems.length} bubble item${bubbleItems.length === 1 ? '' : 's'} · fill the oval completely</p>
  </header>
  <div class="omr-grid">${columnHtml}</div>
  ${writtenHtml}`;

  if (opts.fragment) {
    return `<div class="omr-root"><style>${omrCss}</style>${body}</div>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8">
<title>${escapeHtml(opts.bank.title)} — OMR sheet</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Myanmar:wght@400;700&family=Source+Serif+4:opsz,wght@8..60,700&display=swap" rel="stylesheet" />
<style>
  @page { size: A4 portrait; margin: 0.55in; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #18181B; color-scheme: light; font-family: 'Noto Sans Myanmar', system-ui, sans-serif; font-size: 10.5pt; }
  .kicker { font-family: ui-monospace, Menlo, monospace; font-size: 8pt; font-weight: 700; letter-spacing: 0.14em; color: #52525B; margin: 0; }
  .sheet-header { border-top: 0.09in solid #BE185D; border-bottom: 2.5px solid #18181B; padding-top: 8px; padding-bottom: 12px; margin-bottom: 14px; }
  .sheet-header h1 { font-family: 'Source Serif 4', Georgia, serif; font-size: 18pt; margin: 6px 0 2px; }
  .sheet-sub { font-family: ui-monospace, Menlo, monospace; font-size: 9pt; color: #52525B; margin: 0 0 8px; }
  .name-row { margin-top: 8px; font-family: ui-monospace, Menlo, monospace; font-size: 9pt; }
  .blank-line, .answer-line { display: inline-block; min-width: 200px; border-bottom: 1px solid #18181B; }
  .item-head { font-family: ui-monospace, Menlo, monospace; font-size: 8.5pt; font-weight: 700; color: #52525B; }
  .marks { font-family: ui-monospace, Menlo, monospace; font-size: 9pt; font-weight: 700; }
  ${omrCss}
</style></head><body>
  ${body}
</body></html>`;
}
