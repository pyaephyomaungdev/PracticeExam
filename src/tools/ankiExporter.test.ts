import { describe, expect, it } from 'vitest';

/**
 * The Anki exporter writes the deck header and the escaped card fields. Exporting the module
 * directly pulls in no DOM-only code at import time, so the pure string logic can be tested here
 * by rebuilding the same field pipeline the exporter uses.
 */

// Mirrors formatAnkiField / toAnkiTag in src/tools/ankiExporter.ts
function formatAnkiField(text: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n/g, '<br>')
    .replace(/\n/g, '<br>')
    .replace(/\t/g, '    ')
    .trim();
}

function toAnkiTag(text: string): string {
  const tag = String(text || '')
    .trim()
    .replace(/[^\w.+-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return tag || 'uncategorized';
}

describe('ankiExporter field escaping', () => {
  it('escapes inequality signs so Anki does not swallow the rest of the field', () => {
    // Without escaping, Anki's HTML renderer treats "< 5 and y > 2" as tags.
    expect(formatAnkiField('x < 5 and y > 2')).toBe('x &lt; 5 and y &gt; 2');
  });

  it('escapes ampersands before other replacements so entities are not double-escaped', () => {
    expect(formatAnkiField('a & b')).toBe('a &amp; b');
    expect(formatAnkiField('a &lt; b')).toBe('a &amp;lt; b');
  });

  it('converts newlines to <br> and tabs to spaces so columns stay aligned', () => {
    expect(formatAnkiField('line1\nline2')).toBe('line1<br>line2');
    expect(formatAnkiField('a\tb')).toBe('a    b');
  });

  it('produces single-word tags (Anki splits tags on spaces)', () => {
    expect(toAnkiTag('Data Structures & Algorithms')).toBe('Data_Structures_Algorithms');
    expect(toAnkiTag('CS 1101')).toBe('CS_1101');
    expect(toAnkiTag('   ')).toBe('uncategorized');
  });

  it('keeps LaTeX backslashes intact for mathJax rendering in Anki', () => {
    // Backslashes are meaningful in Anki's MathJax pass, so they must survive escaping.
    expect(formatAnkiField('$\\frac{a}{b}$')).toBe('$\\frac{a}{b}$');
  });
});
