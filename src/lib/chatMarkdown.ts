/**
 * A small Markdown renderer for tutor replies.
 *
 * Chat replies arrive as Markdown, but the panel rendered them as plain text, so students saw raw
 * `**bold**` and `*` bullets. A full Markdown library plus a syntax highlighter would add weight to
 * a bundle that already ships KaTeX; tutor replies only use a narrow subset, so this covers exactly
 * that subset and leaves anything unrecognised as plain text rather than dropping it.
 *
 * Math is preserved: `$...$` and `$$...$$` spans are extracted before block parsing and handed back
 * to `MathText`, so inline LaTeX still renders.
 */

export type MdBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'code'; language: string; code: string }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' }
  | { kind: 'table'; header: string[]; align: TableAlign[]; rows: string[][] };

export type TableAlign = 'left' | 'center' | 'right' | null;

/**
 * Fence opener. The language tag may carry a colon (`pe:checkpoint`): when a `pe:` block is
 * unrecoverable it must still render as a single code block, not as a loose paragraph followed
 * by an empty one.
 */
const FENCE = /^\s*```([\w:+-]*)\s*$/;

/**
 * Splits Markdown into block-level pieces.
 *
 * Deliberately line-oriented: tutor replies are conversational, so nesting (lists inside quotes,
 * for example) is not worth the complexity. Anything ambiguous becomes a paragraph.
 */
export function parseMarkdownBlocks(markdown: string): MdBlock[] {
  const lines = String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const blocks: MdBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code
    const fence = FENCE.exec(line);
    if (fence) {
      const language = fence[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push({ kind: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push({ kind: 'rule' });
      i += 1;
      continue;
    }

    // Heading
    const heading = /^\s*(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 4) as 1 | 2 | 3 | 4;
      blocks.push({ kind: 'heading', level, text: heading[2].trim() });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: quoteLines.join('\n').trim() });
      continue;
    }

    // Table: a header row, a delimiter row (`| --- | :-: |`), then body rows. Models reach for
    // tables whenever they compare things, and without this they showed as raw pipes.
    if (isTableStart(lines, i)) {
      const header = splitTableRow(lines[i]);
      const align = parseTableAlign(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes('|') &&
        !FENCE.test(lines[i])
      ) {
        rows.push(fitRow(splitTableRow(lines[i]), header.length));
        i += 1;
      }
      blocks.push({ kind: 'table', header, align, rows });
      continue;
    }

    // Lists (bulleted or ordered). A list runs until a blank line or a non-item line.
    const bullet = /^\s*[-*+]\s+(.*)$/;
    const ordered = /^\s*\d+[.)]\s+(.*)$/;
    if (bullet.test(line) || ordered.test(line)) {
      const isOrdered = ordered.test(line);
      const items: string[] = [];
      while (i < lines.length) {
        const m = isOrdered ? ordered.exec(lines[i]) : bullet.exec(lines[i]);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: isOrdered, items });
      continue;
    }

    // Paragraph: consecutive non-blank lines that are not another block start.
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isBlockStart(lines[i]) &&
      !isTableStart(lines, i)
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
    } else {
      // A block start we did not handle (e.g. a lone `#`); keep it as text so nothing is lost.
      blocks.push({ kind: 'paragraph', text: lines[i].trim() });
      i += 1;
    }
  }

  return blocks;
}

function isBlockStart(line: string): boolean {
  return (
    FENCE.test(line) ||
    /^\s*#{1,4}\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*([-*_])\1{2,}\s*$/.test(line)
  );
}

/* -------------------------------------------------------------------------- */
/* Tables                                                                     */
/* -------------------------------------------------------------------------- */

const TABLE_DELIMITER_CELL = /^:?-+:?$/;

/**
 * Splits one table row into trimmed cells.
 *
 * A pipe inside a code span or a `$...$` / `$$...$$` math span belongs to that span (`$|V|+|E|$`
 * is a cell, not four), and `\|` is a literal pipe. A lone `$` with no partner is just a dollar
 * sign, so "costs $5 | free" still splits.
 */
export function splitTableRow(line: string): string[] {
  let text = String(line ?? '').trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);

  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && text[i + 1] === '|') {
      cell += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        cell += text.slice(i, end + 1);
        i = end;
        continue;
      }
    }
    if (ch === '$') {
      const display = text.startsWith('$$', i);
      const end = text.indexOf(display ? '$$' : '$', i + (display ? 2 : 1));
      if (end > i) {
        const span = display ? 2 : 1;
        cell += text.slice(i, end + span);
        i = end + span - 1;
        continue;
      }
    }
    if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
      continue;
    }
    cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

function isTableDelimiter(line: string): boolean {
  if (!line || !line.includes('|')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => TABLE_DELIMITER_CELL.test(cell));
}

/** A header row is followed by a delimiter row with the same number of cells. */
function isTableStart(lines: string[], index: number): boolean {
  const header = lines[index];
  const delimiter = lines[index + 1];
  if (!header || !delimiter || !header.includes('|') || !isTableDelimiter(delimiter)) return false;
  return splitTableRow(header).length === splitTableRow(delimiter).length;
}

function parseTableAlign(delimiterLine: string): TableAlign[] {
  return splitTableRow(delimiterLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
  });
}

/** Pads a short body row with empty cells and folds extra cells into the last column. */
function fitRow(cells: string[], width: number): string[] {
  if (cells.length === width) return cells;
  if (cells.length < width) return [...cells, ...Array<string>(width - cells.length).fill('')];
  return [...cells.slice(0, width - 1), cells.slice(width - 1).join(' | ')];
}

/* -------------------------------------------------------------------------- */
/* Inline spans                                                               */
/* -------------------------------------------------------------------------- */

export type InlineSpan =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string };

/**
 * Splits one line into inline spans.
 *
 * Order matters: code spans are matched first so `**` inside backticks stays literal, and links
 * only accept http(s) so a model cannot inject `javascript:`.
 */
export function parseInlineSpans(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  const source = String(text ?? '');
  let buffer = '';

  const flush = () => {
    if (buffer) {
      spans.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];

    // Inline code
    if (ch === '`') {
      const end = source.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        spans.push({ kind: 'code', text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Bold: **text** or __text__
    if ((ch === '*' || ch === '_') && source[i + 1] === ch) {
      const marker = ch + ch;
      const end = source.indexOf(marker, i + 2);
      if (end > i + 2) {
        flush();
        spans.push({ kind: 'bold', text: source.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Italic: *text* or _text_ (single marker, not part of a double)
    if (ch === '*' || ch === '_') {
      const prev = source[i - 1];
      const isWordChar = prev && /[A-Za-z0-9]/.test(prev);
      if (!isWordChar) {
        const end = source.indexOf(ch, i + 1);
        if (end > i + 1 && source[end + 1] !== ch) {
          flush();
          spans.push({ kind: 'italic', text: source.slice(i + 1, end) });
          i = end + 1;
          continue;
        }
      }
    }

    // Links: [label](url)
    if (ch === '[') {
      const labelEnd = source.indexOf(']', i + 1);
      if (labelEnd > i + 1 && source[labelEnd + 1] === '(') {
        const urlEnd = source.indexOf(')', labelEnd + 2);
        if (urlEnd > labelEnd + 2) {
          const href = source.slice(labelEnd + 2, urlEnd).trim();
          if (/^https?:\/\//i.test(href)) {
            flush();
            spans.push({
              kind: 'link',
              text: source.slice(i + 1, labelEnd),
              href
            });
            i = urlEnd + 1;
            continue;
          }
        }
      }
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return spans;
}

/** True when the reply contains Markdown the renderer should interpret. */
export function hasMarkdownSyntax(text: string): boolean {
  return /(^|\n)\s*(#{1,4}\s|[-*+]\s|\d+[.)]\s|>\s|```|\|)|(\*\*|__)|\]\(https?:/.test(
    String(text ?? '')
  );
}
