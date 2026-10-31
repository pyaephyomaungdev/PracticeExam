/**
 * Salvaging JSON from LLM output.
 *
 * Models routinely wrap JSON in prose or fences, and they truncate when they hit the output
 * token limit. A single `JSON.parse` therefore fails on perfectly usable responses — which is
 * what produced "The model returned malformed JSON" for artefacts that were mostly intact.
 *
 * This module tries progressively more forgiving strategies and reports what it had to do, so
 * the caller can decide whether a salvaged result is trustworthy enough to show.
 */

export type SalvageStrategy =
  | 'direct'
  | 'fenced'
  | 'braces'
  | 'trailing_commas'
  | 'truncated'
  | 'none';

export interface SalvageResult<T = unknown> {
  value: T | null;
  strategy: SalvageStrategy;
  /** True when the JSON was repaired (not a clean parse), so callers can warn or retry. */
  repaired: boolean;
  /** Raw text that was eventually parsed, useful for logging. */
  source: string;
}

/** Removes ```json … ``` fences wherever they appear, not just at the very start. */
export function stripFences(raw: string): string {
  const text = String(raw ?? '');
  // Prefer the contents of the first fenced block if one exists.
  const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
  if (fenced && fenced[1].trim()) return fenced[1].trim();
  // Unterminated fence (truncated mid-block).
  const open = text.indexOf('```');
  if (open !== -1) {
    return text
      .slice(open + 3)
      .replace(/^(json|JSON)\s*/, '')
      .trim();
  }
  return text.trim();
}

/** Extracts the outermost balanced `{ … }` span, ignoring braces inside strings. */
export function extractBalancedObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Drops trailing commas before `}` or `]`, which json5-style models like to emit. */
export function dropTrailingCommas(text: string): string {
  return text.replace(/,\s*([}\]])/g, '$1');
}

/**
 * Closes a truncated JSON document so the complete prefix can be parsed.
 *
 * Walks the text tracking string/escape state and the open-bracket stack, then appends the
 * missing closers and terminates any dangling string/key/value. Trailing incomplete members are
 * trimmed first, because `{"a": 1, "b":` cannot be closed into valid JSON.
 */
export function closeTruncatedJson(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;
  const body = text.slice(start);

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  /**
   * Index of the last character that ends a *complete member value*.
   *
   * A closing quote only counts when it closes a value, not a key: in `{"a":1,"b":` the quote
   * after `b` is a key, so treating it as safe produced `{"a":1,"b"}` — invalid JSON.
   */
  let lastSafe = -1;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      if (!inString) {
        // Decide whether this string was a key or a value by what follows it.
        const after = body.slice(i + 1).match(/^\s*(.)/)?.[1] ?? '';
        if (after !== ':') lastSafe = i;
      }
      continue;
    }
    if (inString) continue;

    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      stack.pop();
      lastSafe = i;
      if (stack.length === 0) return body.slice(0, i + 1);
    } else if (/[0-9]/.test(ch)) {
      lastSafe = i;
    } else if (/[a-z]/.test(ch)) {
      // Letters of true/false/null; only a letter completing a keyword is a safe end.
      const tail = body.slice(Math.max(0, i - 4), i + 1);
      if (/(true|false|null)$/.test(tail)) lastSafe = i;
    }
  }

  // A dangling string is recoverable only when it is a *value*. A half-written key
  // (`{"title":"Intro","bul`) has no value after it, so the only valid fix is to drop it and
  // retry with the shorter prefix.
  if (inString) {
    let open = body.length - 1;
    let esc = false;
    for (let i = open; i >= 0; i--) {
      const ch = body[i];
      if (ch === '"' && !esc) {
        open = i;
        break;
      }
      esc = ch === '\\' && !esc;
    }
    const before = body.slice(0, open).trimEnd();
    const isKey = before.endsWith('{') || before.endsWith(',');

    if (isKey) {
      // Drop the separator too, then salvage whatever came before it.
      const shorter = before.replace(/,$/, '');
      return closeTruncatedJson(shorter);
    }

    const closers = stack
      .slice()
      .reverse()
      .map((c) => (c === '{' ? '}' : ']'))
      .join('');
    return `${body}"${closers}`;
  }

  // Nothing complete yet (e.g. `{"a":`): there is no usable prefix.
  if (lastSafe === -1) return null;

  let trimmed = body.slice(0, lastSafe + 1);
  // A trailing separator means the member after it is incomplete.
  trimmed = trimmed.replace(/[,:\s]+$/, '');

  // Recompute the container stack for the trimmed text.
  const stack2: string[] = [];
  let inStr = false;
  let esc = false;
  for (const ch of trimmed) {
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{' || ch === '[') stack2.push(ch);
    else if (ch === '}' || ch === ']') stack2.pop();
  }
  if (inStr) return null;

  const closers = stack2
    .slice()
    .reverse()
    .map((c) => (c === '{' ? '}' : ']'))
    .join('');

  return `${trimmed}${closers}`;
}

/**
 * Best-effort JSON parse for model output.
 *
 * Order matters: cheap exact parses first, then progressively more invasive repair. The strategy
 * is reported so callers can treat a heavily repaired result with more suspicion.
 */
export function salvageJson<T = unknown>(raw: string): SalvageResult<T> {
  const original = String(raw ?? '');
  if (!original.trim()) {
    return { value: null, strategy: 'none', repaired: false, source: '' };
  }

  // 1. Direct parse of the raw content.
  const direct = tryParse<T>(original.trim());
  if (direct.ok) return { value: direct.value, strategy: 'direct', repaired: false, source: original.trim() };

  // 2. Strip fences / surrounding prose.
  const unfenced = stripFences(original);
  const fenced = tryParse<T>(unfenced);
  if (fenced.ok) {
    return { value: fenced.value, strategy: 'fenced', repaired: true, source: unfenced };
  }

  // 3. Extract the first balanced object.
  const balanced = extractBalancedObject(unfenced);
  if (balanced) {
    const parsed = tryParse<T>(balanced);
    if (parsed.ok) {
      return { value: parsed.value, strategy: 'braces', repaired: true, source: balanced };
    }
    // 4. Balanced but with trailing commas.
    const noCommas = dropTrailingCommas(balanced);
    const parsedNoCommas = tryParse<T>(noCommas);
    if (parsedNoCommas.ok) {
      return {
        value: parsedNoCommas.value,
        strategy: 'trailing_commas',
        repaired: true,
        source: noCommas
      };
    }
  }

  // 5. Truncated output: close the open containers.
  const closed = closeTruncatedJson(unfenced);
  if (closed) {
    const parsed = tryParse<T>(dropTrailingCommas(closed));
    if (parsed.ok) {
      return { value: parsed.value, strategy: 'truncated', repaired: true, source: closed };
    }
  }

  return { value: null, strategy: 'none', repaired: false, source: unfenced };
}

function tryParse<T>(text: string): { ok: true; value: T } | { ok: false } {
  if (!text) return { ok: false };
  try {
    const value = JSON.parse(text) as T;
    // Artefacts are objects; arrays and scalars mean the model missed the contract.
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false };
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}
