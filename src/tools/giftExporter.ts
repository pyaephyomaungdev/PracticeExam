import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { renderForQti } from './qtiExporter';
import { downloadTextFile } from '../lib/download';

/**
 * GIFT export — the format Moodle core imports natively (no plugin needed).
 *
 * One `::title [topic]:: question {answer}` line per question. The same type mapping as the
 * QTI exporter; parametric questions are frozen to one instantiation. GIFT's reserved
 * characters (`~ = # { } :`) are backslash-escaped inside answers, and `#` in the stem is
 * escaped only where GIFT would read it as a numeric-answer marker.
 */

export interface GiftExportResult {
  exported: number;
  skipped: Array<{ serialCode: string; reason: string }>;
}

function giftTitle(question: QuestionRecord, index: number): string {
  const serial = question.serialCode || `Q${index + 1}`;
  return `${serial} [${question.topic}]`;
}

/** Escapes GIFT special characters inside answer sections (~ = # { } and :). */
function escapeGiftAnswer(text: string): string {
  return String(text ?? '').replace(/([~=#{}:])/g, '\\$1');
}

/** Escapes a question stem: GIFT only treats ~ = # { } as special inside the stem too. */
function escapeGiftStem(text: string): string {
  return String(text ?? '').replace(/([~=#{}])/g, '\\$1');
}

/** One GIFT line for a question, or null when the type cannot be represented. */
export function buildGiftLine(question: QuestionRecord, index: number): string | null {
  const item = renderForQti(question);
  const stem = escapeGiftStem(item.questionText);
  const title = giftTitle(question, index);

  if (item.type === 'numerical') {
    const raw = Array.isArray(item.correctAnswer) ? item.correctAnswer[0] : item.correctAnswer;
    const answer = Number(String(raw ?? '').replace(/[^\d.eE+-]/g, ''));
    if (!Number.isFinite(answer)) return null;
    const tolerance = item.tolerance ?? 0.01;
    const unitNote = item.unit ? ` (in ${escapeGiftStem(item.unit)})` : '';
    return `::${title}::${stem}${unitNote} {#${answer}:${tolerance}}`;
  }

  const answers = (Array.isArray(item.correctAnswer) ? item.correctAnswer : [item.correctAnswer])
    .map((a) =>
      String(a ?? '')
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);
  const correctIndexes = item.options
    .map((option, i) => (answers.includes(option.trim().toLowerCase()) ? i : -1))
    .filter((i) => i >= 0);
  if (correctIndexes.length === 0) return null;

  if (item.type === 'true_false') {
    const correctText = item.options[correctIndexes[0]].trim().toLowerCase();
    if (correctText !== 'true' && correctText !== 'false') {
      // Not a canonical True/False pair; export as a plain two-option MCQ instead.
      const [ci] = correctIndexes;
      const body = item.options
        .map((option, i) =>
          i === ci ? `=${escapeGiftAnswer(option)}` : `~${escapeGiftAnswer(option)}`
        )
        .join(' ');
      return `::${title}::${stem} {${body}}`;
    }
    return `::${title}::${stem} {${correctText === 'true' ? 'T' : 'F'}}`;
  }

  if (item.type === 'mcq_multi') {
    if (correctIndexes.length < 2) return null;
    // Even weights across correct answers; wrong options get the matching negative weight.
    const weight = Math.floor(100 / correctIndexes.length);
    const body = item.options
      .map((option, i) =>
        correctIndexes.includes(i)
          ? `~%${weight}%${escapeGiftAnswer(option)}`
          : `~%-${weight}%${escapeGiftAnswer(option)}`
      )
      .join(' ');
    return `::${title}::${stem} {${body}}`;
  }

  // mcq_single
  const [ci] = correctIndexes;
  const body = item.options
    .map((option, i) =>
      i === ci ? `=${escapeGiftAnswer(option)}` : `~${escapeGiftAnswer(option)}`
    )
    .join(' ');
  return `::${title}::${stem} {${body}}`;
}

export function buildGiftExport(
  bank: QuestionBankRecord,
  questions: QuestionRecord[]
): { text: string; result: GiftExportResult } {
  const lines: string[] = [
    `// GIFT export — ${bank.code} — ${bank.title}`,
    '// Import via Moodle question bank → Import → GIFT format.'
  ];
  const skipped: GiftExportResult['skipped'] = [];
  let exported = 0;

  questions.forEach((question, index) => {
    const serial = question.serialCode || `Q${index + 1}`;
    if (question.reported) {
      skipped.push({ serialCode: serial, reason: 'reported' });
      return;
    }
    const line = buildGiftLine(question, index);
    if (!line) {
      skipped.push({
        serialCode: serial,
        reason: 'answer does not match any option / not numeric'
      });
      return;
    }
    lines.push('', line);
    exported++;
  });

  return { text: lines.join('\n') + '\n', result: { exported, skipped } };
}

export function exportBankToGift(
  bank: QuestionBankRecord,
  questions: QuestionRecord[]
): GiftExportResult {
  const { text, result } = buildGiftExport(bank, questions);
  downloadTextFile(`${bank.code.toLowerCase()}-moodle-gift.txt`, text, 'text/plain;charset=utf-8');
  return result;
}
