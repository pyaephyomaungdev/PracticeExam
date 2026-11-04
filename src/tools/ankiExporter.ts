import type { QuestionBankRecord, QuestionRecord } from '../db/database';

/**
 * Anki note type must have exactly these two fields, in this order, for a plain 2-field import.
 * "Basic" ships with every Anki install, so the file imports with no setup at all.
 */
const ANKI_NOTETYPE = 'Basic';

/**
 * Clean and escape HTML and newlines for Anki TSV format.
 * In Anki TSV:
 * - Fields are separated by Tab (\t)
 * - Internal line breaks in cards must be converted to <br> or enclosed in quotes.
 * - Double quotes must be escaped as ""
 */
function formatAnkiField(text: string): string {
  if (!text) return '';
  return (
    text
      // Escape first: Anki renders every field as HTML, so a bare "<" in an inequality
      // (e.g. "x < 5") would otherwise be parsed as a tag and silently swallow the text.
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\r\n/g, '<br>')
      .replace(/\n/g, '<br>')
      .replace(/\t/g, '    ')
      .trim()
  );
}

/** Turns a free-text topic/code into a single Anki-safe tag (no spaces or tag separators). */
function toAnkiTag(text: string): string {
  const tag = String(text || '')
    .trim()
    .replace(/[^\w.+-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return tag || 'uncategorized';
}

/**
 * Converts a Question Bank and its Questions into an Anki-compatible TSV file.
 * Cards feature:
 * - Front: Question prompt, type badge, and multiple choice options (if applicable).
 * - Back: Verified answer, step-by-step derivation, formula, intuition, and common trap.
 * - Tags: bank code, subject, topic, difficulty.
 */
export function exportBankToAnki(bank: QuestionBankRecord, questions: QuestionRecord[]): void {
  const lines: string[] = [];

  // Anki's "Notes in Plain Text" importer reads these `#` header lines.
  // Row layout: Front | Back | Notetype | Deck | Tags  (so the column numbers are 3, 4, 5).
  lines.push(`#separator:tab`);
  lines.push(`#html:true`);
  lines.push(`#notetype column:3`);
  lines.push(`#deck column:4`);
  lines.push(`#tags column:5`);

  const deckName = `PracticeExam::${bank.code} - ${bank.title}`.replace(/[\t\n]/g, ' ');

  for (const q of questions) {
    // 1. Build Front of Card
    const frontParts: string[] = [];
    frontParts.push(`<div style="font-family: sans-serif; font-size: 15px;">`);
    frontParts.push(
      `<div style="font-size: 11px; font-weight: bold; color: #BE185D; margin-bottom: 8px; text-transform: uppercase;">[${formatAnkiField(q.type.toUpperCase())}] ${formatAnkiField(q.topic)}</div>`
    );
    frontParts.push(
      `<div style="line-height: 1.6; margin-bottom: 12px;">${formatAnkiField(q.questionText)}</div>`
    );

    if (q.options && q.options.length > 0) {
      frontParts.push(`<ul style="margin: 8px 0; padding-left: 20px; line-height: 1.5;">`);
      for (const opt of q.options) {
        frontParts.push(`<li>${formatAnkiField(opt)}</li>`);
      }
      frontParts.push(`</ul>`);
    }

    if (q.socraticHints?.nudge) {
      frontParts.push(
        `<details style="margin-top: 10px; font-size: 12px; color: #0D9488;">` +
          `<summary style="cursor: pointer; font-weight: bold;">Need a hint?</summary>` +
          `<div style="padding: 6px; background: #F0FDFA; border: 1px solid #0D9488; margin-top: 4px;">${formatAnkiField(q.socraticHints.nudge)}</div>` +
          `</details>`
      );
    }

    frontParts.push(`</div>`);
    const front = frontParts.join('');

    // 2. Build Back of Card
    const backParts: string[] = [];
    backParts.push(`<div style="font-family: sans-serif; font-size: 14px; text-align: left;">`);

    // Correct Answer Header
    const ansString = Array.isArray(q.correctAnswer)
      ? q.correctAnswer.join(', ')
      : String(q.correctAnswer);
    backParts.push(
      `<div style="padding: 8px 12px; background: #F0FDF4; border: 1px solid #16A34A; color: #166534; font-weight: bold; margin-bottom: 12px; font-size: 16px;">✓ Correct Answer: ${formatAnkiField(ansString)}${q.unit ? ` ${q.unit}` : ''}</div>`
    );

    // Steps
    if (q.steps && q.steps.length > 0) {
      backParts.push(
        `<div style="font-weight: bold; color: #374151; margin-bottom: 6px; font-size: 12px; text-transform: uppercase;">Step-by-Step Derivation:</div>`
      );
      backParts.push(`<div style="margin-bottom: 12px;">`);
      for (let i = 0; i < q.steps.length; i++) {
        const step = q.steps[i];
        backParts.push(
          `<div style="padding: 6px; background: #F9FAFB; border-left: 3px solid #6B7280; margin-bottom: 6px;">`
        );
        backParts.push(`<strong>${formatAnkiField(step.title || `Step ${i + 1}`)}</strong><br>`);
        if (step.formula) {
          backParts.push(
            `<code style="color: #4F46E5;">${formatAnkiField(step.formula)}</code><br>`
          );
        }
        backParts.push(`${formatAnkiField(step.explanation)}`);
        backParts.push(`</div>`);
      }
      backParts.push(`</div>`);
    }

    // ELI5 Intuition & Trap
    if (q.eli5Spec) {
      backParts.push(
        `<div style="padding: 8px; background: #FFFBEB; border: 1px solid #D97706; margin-bottom: 8px; font-size: 12px;">`
      );
      backParts.push(
        `<strong style="color: #B45309;">Intuition:</strong> ${formatAnkiField(q.eli5Spec.analogyBody)}<br>`
      );
      backParts.push(
        `<strong style="color: #DC2626;">#1 Exam Trap:</strong> ${formatAnkiField(q.eli5Spec.commonTrap)}`
      );
      backParts.push(`</div>`);
    }

    // Distractor Analysis
    if (q.distractorAnalysis && q.distractorAnalysis.length > 0) {
      backParts.push(
        `<details style="font-size: 12px; color: #BE123C; margin-top: 6px;"><summary style="cursor: pointer; font-weight: bold;">Why other options are wrong</summary><ul style="padding-left: 18px; margin-top: 4px;">`
      );
      for (const d of q.distractorAnalysis) {
        backParts.push(
          `<li><strong>${formatAnkiField(d.option)}</strong>: ${formatAnkiField(d.explanation)}</li>`
        );
      }
      backParts.push(`</ul></details>`);
    }

    backParts.push(`</div>`);
    const back = backParts.join('');

    // 3. Build Tags
    const tags = [
      toAnkiTag(bank.code),
      toAnkiTag(q.topic),
      toAnkiTag(q.difficulty),
      toAnkiTag(q.type)
    ].join(' ');

    // Front / Back / Notetype / Deck / Tags — column order matches the header above.
    lines.push(`${front}\t${back}\t${ANKI_NOTETYPE}\t${deckName}\t${tags}`);
  }

  // Create downloadable file
  const tsvContent = lines.join('\n');
  const blob = new Blob([tsvContent], { type: 'text/tab-separated-values;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${bank.code.toLowerCase()}-anki-deck.tsv`;
  a.click();
  URL.revokeObjectURL(url);
}
