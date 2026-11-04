/**
 * A small syntax highlighter for reference code solutions.
 *
 * Why not a library: Prism and highlight.js both add 30–120 kB to a bundle that already ships
 * KaTeX and PDF.js. The code shown here is a single short solution the AI produced, not an IDE,
 * so a focused tokenizer covering the constructs students actually see is enough — and costs
 * almost nothing. Output is a list of tokens, never raw HTML, so nothing is injected into the DOM.
 */

export interface CodeToken {
  text: string;
  type:
    'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'function' | 'punctuation' | 'operator';
}

export type CodeLanguage = 'python' | 'javascript' | 'typescript';

const KEYWORDS: Record<string, string[]> = {
  python: [
    'and',
    'as',
    'assert',
    'async',
    'await',
    'break',
    'class',
    'continue',
    'def',
    'del',
    'elif',
    'else',
    'except',
    'False',
    'finally',
    'for',
    'from',
    'global',
    'if',
    'import',
    'in',
    'is',
    'lambda',
    'None',
    'nonlocal',
    'not',
    'or',
    'pass',
    'raise',
    'return',
    'True',
    'try',
    'while',
    'with',
    'yield'
  ],
  javascript: [
    'async',
    'await',
    'break',
    'case',
    'catch',
    'class',
    'const',
    'continue',
    'default',
    'delete',
    'do',
    'else',
    'export',
    'extends',
    'false',
    'finally',
    'for',
    'function',
    'if',
    'import',
    'in',
    'instanceof',
    'let',
    'new',
    'null',
    'of',
    'return',
    'static',
    'super',
    'switch',
    'this',
    'throw',
    'true',
    'try',
    'typeof',
    'undefined',
    'var',
    'void',
    'while',
    'yield'
  ],
  typescript: [
    'abstract',
    'as',
    'async',
    'await',
    'break',
    'case',
    'catch',
    'class',
    'const',
    'continue',
    'declare',
    'default',
    'delete',
    'do',
    'else',
    'enum',
    'export',
    'extends',
    'false',
    'finally',
    'for',
    'function',
    'if',
    'implements',
    'import',
    'in',
    'interface',
    'keyof',
    'let',
    'new',
    'null',
    'of',
    'private',
    'protected',
    'public',
    'readonly',
    'return',
    'static',
    'super',
    'switch',
    'this',
    'throw',
    'true',
    'try',
    'type',
    'typeof',
    'undefined',
    'var',
    'void',
    'while',
    'yield'
  ]
};

const KEYWORD_SETS: Record<string, Set<string>> = {
  python: new Set(KEYWORDS.python),
  javascript: new Set(KEYWORDS.javascript),
  typescript: new Set(KEYWORDS.typescript)
};

function normalizeLanguage(language: string): CodeLanguage {
  const lower = (language || '').toLowerCase();
  if (lower.startsWith('py')) return 'python';
  if (lower.startsWith('ts') || lower === 'typescript') return 'typescript';
  return 'javascript';
}

/**
 * Tokenizes `code` for display. Never throws: any character the scanner does not recognise is
 * emitted as plain text, so unknown syntax degrades gracefully instead of breaking the card.
 */
export function tokenizeCode(code: string, language: string): CodeToken[] {
  const lang = normalizeLanguage(language);
  const keywords = KEYWORD_SETS[lang];
  const isPython = lang === 'python';

  const tokens: CodeToken[] = [];
  let buffer = '';

  const flushPlain = () => {
    if (buffer) {
      tokens.push({ text: buffer, type: 'plain' });
      buffer = '';
    }
  };

  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    // Line comments: # for Python, // for JS/TS
    if (isPython && ch === '#') {
      flushPlain();
      const end = code.indexOf('\n', i);
      const stop = end === -1 ? code.length : end;
      tokens.push({ text: code.slice(i, stop), type: 'comment' });
      i = stop;
      continue;
    }
    if (!isPython && ch === '/' && next === '/') {
      flushPlain();
      const end = code.indexOf('\n', i);
      const stop = end === -1 ? code.length : end;
      tokens.push({ text: code.slice(i, stop), type: 'comment' });
      i = stop;
      continue;
    }
    // Block comments: /* ... */
    if (!isPython && ch === '/' && next === '*') {
      flushPlain();
      const end = code.indexOf('*/', i + 2);
      const stop = end === -1 ? code.length : end + 2;
      tokens.push({ text: code.slice(i, stop), type: 'comment' });
      i = stop;
      continue;
    }
    // Triple-quoted Python strings
    if (isPython && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      flushPlain();
      const quote = code.slice(i, i + 3);
      const end = code.indexOf(quote, i + 3);
      const stop = end === -1 ? code.length : end + 3;
      tokens.push({ text: code.slice(i, stop), type: 'string' });
      i = stop;
      continue;
    }
    // Single/double-quoted strings, including template literals
    if (ch === '"' || ch === "'" || (!isPython && ch === '`')) {
      flushPlain();
      const quote = ch;
      let j = i + 1;
      while (j < code.length) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j += 1;
          break;
        }
        // A single-quoted string does not span an unescaped newline
        if (code[j] === '\n' && quote !== '`') break;
        j += 1;
      }
      tokens.push({ text: code.slice(i, j), type: 'string' });
      i = j;
      continue;
    }
    // Numbers (including decimals, exponents, hex, and common suffixes)
    if (/[0-9]/.test(ch)) {
      flushPlain();
      const match = /^(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/.exec(
        code.slice(i)
      );
      const text = match ? match[0] : ch;
      tokens.push({ text, type: 'number' });
      i += text.length;
      continue;
    }
    // Identifiers and keywords
    if (/[A-Za-z_$]/.test(ch)) {
      flushPlain();
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(i));
      const text = match ? match[0] : ch;
      // A call or definition name is followed by "(" (allowing a space before it).
      const rest = code.slice(i + text.length);
      const isCall = /^\s*\(/.test(rest);
      if (keywords.has(text)) {
        tokens.push({ text, type: 'keyword' });
      } else if (isCall) {
        tokens.push({ text, type: 'function' });
      } else {
        tokens.push({ text, type: 'plain' });
      }
      i += text.length;
      continue;
    }
    // Operators and punctuation
    if (/[+\-*/%=<>!&|^~?]/.test(ch)) {
      flushPlain();
      tokens.push({ text: ch, type: 'operator' });
      i += 1;
      continue;
    }
    if (/[()[\]{},.:;]/.test(ch)) {
      flushPlain();
      tokens.push({ text: ch, type: 'punctuation' });
      i += 1;
      continue;
    }

    buffer += ch;
    i += 1;
  }

  flushPlain();
  return tokens;
}

/** Design tokens (DESIGN.md) — high contrast on the Booklet Paper code surface. */
export const CODE_TOKEN_CLASS: Record<CodeToken['type'], string> = {
  plain: 'text-[#18181B]',
  comment: 'text-[#71717A] italic',
  string: 'text-[#15803D]',
  number: 'text-[#9D174D]',
  keyword: 'text-[#BE185D] font-semibold',
  function: 'text-[#7C2D12]',
  punctuation: 'text-[#52525B]',
  operator: 'text-[#3F3F46]'
};
