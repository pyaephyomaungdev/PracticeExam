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
  | { kind: 'rule' };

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
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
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
