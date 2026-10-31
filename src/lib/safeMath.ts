/**
 * A small, sandboxed math expression evaluator.
 *
 * Formulas in this app come from AI output and from question banks shared as JSON files, so they are
 * untrusted input. This parser only understands numbers, named variables, a fixed list of math
 * functions and arithmetic operators. It never touches `eval`, `Function`, property access or the
 * prototype chain, so a formula can compute a number and nothing else.
 *
 * Supported: + - * / % ^ (and **), unary +/-, parentheses, scientific notation (1.5e-3),
 * constants PI / E, and the functions listed in FUNCTIONS. A leading "Math." is tolerated because
 * AI models often write JavaScript-style formulas such as "Math.sqrt(x)".
 */

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

const MAX_LENGTH = 500;
const MAX_DEPTH = 48;
const MAX_ARGS = 8;

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  pow: Math.pow,
  // Matches the previous behaviour of this app, where log meant natural log.
  log: Math.log,
  ln: Math.log,
  log10: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  sign: Math.sign,
  min: Math.min,
  max: Math.max,
  hypot: Math.hypot
};

const CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  pi: Math.PI,
  E: Math.E,
  e: Math.E
};

const BLOCKED_IDENTIFIERS = new Set([
  'eval',
  'function',
  'Function',
  'window',
  'document',
  'globalThis',
  'process',
  'constructor',
  'prototype',
  '__proto__',
  'return',
  'alert'
]);

type Node =
  | { t: 'num'; v: number }
  | { t: 'var'; n: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/' | '%' | '^'; a: Node; b: Node }
  | { t: 'call'; n: string; args: Node[] };

type Token =
  | { k: 'num'; v: number }
  | { k: 'id'; v: string }
  | { k: 'op'; v: string };

const hasOwn = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

function normalizeSource(source: string): string {
  let s = source
    .replace(/^\s*\$+|\$+\s*$/g, '')
    .replace(/^\s*\\\(\s*|\s*\\\)\s*$/g, '')
    .replace(/^\s*\\\[\s*|\s*\\\]\s*$/g, '')
    // Strip Mustache {{varName}} placeholders if AI wrapped formula variables in braces
    .replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, '$1')
    // Strip leading LHS assignment like "y = ...", "f(x) = ...", "ans = ..."
    .replace(/^\s*[A-Za-z_][A-Za-z0-9_]*(?:\s*\([^=()]*\))?\s*=\s*(?!=)/, '')
    .replace(/\u2212/g, '-')
    .replace(/[×·⋅]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'PI')
    .replace(/\bMath\./g, '')
    // Normalize common LaTeX math macros
    .replace(/\\left\s*\(/g, '(')
    .replace(/\\right\s*\)/g, ')')
    .replace(/\\left\s*\[/g, '(')
    .replace(/\\right\s*\]/g, ')')
    .replace(/\\left\s*\|([^|]+)\\right\s*\|/g, 'abs($1)')
    .replace(/\\(?:cdot|times|ast)\b/g, '*')
    .replace(/\\div\b/g, '/')
    .replace(/\\pi\b/g, 'PI')
    .replace(/\\(?:ln|log|sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|exp|abs|min|max)\b/g, (m) =>
      m.slice(1)
    )
    .trim();

  // Iteratively expand \frac{a}{b}, \dfrac{a}{b}, \tfrac{a}{b}
  for (let pass = 0; pass < 6; pass++) {
    const next = s
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))')
      .replace(/\\sqrt\s*\[([^\][]+)\]\s*\{([^{}]*)\}/g, '(($2)^(1/($1)))')
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, 'sqrt($1)');
    if (next === s) break;
    s = next;
  }

  s = s
    .replace(/\\sqrt\b/g, 'sqrt')
    // Convert remaining LaTeX grouping braces (e.g. a^{2} or x^{n+1}) into parentheses when safe
    .replace(/\^\s*\{([^{};]*)\}/g, '^($1)')
    .replace(/\{([^{};]*)\}/g, '($1)')
    .trim();

  return s;
}

function tokenize(src: string): Token[] {
  const rawTokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const numberMatch = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (numberMatch) {
      rawTokens.push({ k: 'num', v: Number(numberMatch[0]) });
      i += numberMatch[0].length;
      continue;
    }
    const idMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (idMatch) {
      if (BLOCKED_IDENTIFIERS.has(idMatch[0])) {
        throw new FormulaError(`Unsupported identifier "${idMatch[0]}" in formula.`);
      }
      rawTokens.push({ k: 'id', v: idMatch[0] });
      i += idMatch[0].length;
      continue;
    }
    if (ch === '*' && src[i + 1] === '*') {
      rawTokens.push({ k: 'op', v: '^' });
      i += 2;
      continue;
    }
    if ('+-*/%^(),'.includes(ch)) {
      rawTokens.push({ k: 'op', v: ch });
      i++;
      continue;
    }
    throw new FormulaError(`Unsupported character "${ch}" in formula.`);
  }

  // Insert explicit '*' for standard algebraic implicit multiplication:
  // e.g. 2a -> 2*a, 2(x+1) -> 2*(x+1), (a+b)(c+d) -> (a+b)*(c+d), (a+b)x -> (a+b)*x, a(x+1) -> a*(x+1)
  const tokens: Token[] = [];
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const curr = rawTokens[idx];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevIsNum = prev.k === 'num';
      const prevIsCloseParen = prev.k === 'op' && prev.v === ')';
      const prevIsVarId = prev.k === 'id' && !hasOwn(FUNCTIONS, prev.v);

      const currIsId = curr.k === 'id';
      const currIsNum = curr.k === 'num';
      const currIsOpenParen = curr.k === 'op' && curr.v === '(';

      if (
        (prevIsNum && (currIsId || currIsOpenParen)) ||
        (prevIsCloseParen && (currIsId || currIsNum || currIsOpenParen)) ||
        (prevIsVarId && (currIsOpenParen || currIsNum))
      ) {
        tokens.push({ k: 'op', v: '*' });
      }
    }
    tokens.push(curr);
  }

  return tokens;
}

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    if (this.tokens.length === 0) throw new FormulaError('Formula is empty.');
    const node = this.expression(0);
    if (this.pos < this.tokens.length) {
      throw new FormulaError('Unexpected content after the end of the formula.');
    }
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(value: string): boolean {
    const t = this.peek();
    return t?.k === 'op' && t.v === value;
  }

  private expression(depth: number): Node {
    this.guard(depth);
    let left = this.term(depth + 1);
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.tokens[this.pos++] as { v: '+' | '-' }).v;
      left = { t: 'bin', op, a: left, b: this.term(depth + 1) };
    }
    return left;
  }

  private term(depth: number): Node {
    let left = this.unary(depth + 1);
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const op = (this.tokens[this.pos++] as { v: '*' | '/' | '%' }).v;
      left = { t: 'bin', op, a: left, b: this.unary(depth + 1) };
    }
    return left;
  }

  private unary(depth: number): Node {
    this.guard(depth);
    if (this.isOp('-')) {
      this.pos++;
      return { t: 'neg', a: this.unary(depth + 1) };
    }
    if (this.isOp('+')) {
      this.pos++;
      return this.unary(depth + 1);
    }
    return this.power(depth + 1);
  }

  // Right associative, and binds tighter than unary minus: -2^2 is -4, 2^-1 is 0.5.
  private power(depth: number): Node {
    const base = this.primary(depth + 1);
    if (this.isOp('^')) {
      this.pos++;
      return { t: 'bin', op: '^', a: base, b: this.unary(depth + 1) };
    }
    return base;
  }

  private primary(depth: number): Node {
    this.guard(depth);
    const t = this.tokens[this.pos++];
    if (!t) throw new FormulaError('Formula ended unexpectedly.');
    if (t.k === 'num') return { t: 'num', v: t.v };
    if (t.k === 'id') {
      if (this.isOp('(')) {
        this.pos++;
        const args: Node[] = [];
        if (!this.isOp(')')) {
          do {
            if (args.length >= MAX_ARGS) throw new FormulaError('Too many function arguments.');
            args.push(this.expression(depth + 1));
          } while (this.isOp(',') && ++this.pos);
        }
        if (!this.isOp(')')) throw new FormulaError('Missing ")" after function arguments.');
        this.pos++;
        if (!hasOwn(FUNCTIONS, t.v)) throw new FormulaError(`Unknown function "${t.v}".`);
        return { t: 'call', n: t.v, args };
      }
      return { t: 'var', n: t.v };
    }
    if (t.v === '(') {
      const inner = this.expression(depth + 1);
      if (!this.isOp(')')) throw new FormulaError('Missing ")" in formula.');
      this.pos++;
      return inner;
    }
    throw new FormulaError(`Unexpected "${t.v}" in formula.`);
  }

  private guard(depth: number) {
    if (depth > MAX_DEPTH) throw new FormulaError('Formula is nested too deeply.');
  }
}

function evalNode(node: Node, vars: Record<string, number>): number {
  switch (node.t) {
    case 'num':
      return node.v;
    case 'var': {
      if (hasOwn(vars, node.n)) return Number(vars[node.n]);
      if (hasOwn(CONSTANTS, node.n)) return CONSTANTS[node.n];
      throw new FormulaError(`Unknown variable "${node.n}".`);
    }
    case 'neg':
      return -evalNode(node.a, vars);
    case 'bin': {
      const a = evalNode(node.a, vars);
      const b = evalNode(node.b, vars);
      switch (node.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        case '%':
          return a % b;
        case '^':
          return Math.pow(a, b);
      }
      return NaN;
    }
    case 'call':
      return FUNCTIONS[node.n](...node.args.map((arg) => evalNode(arg, vars)));
  }
}

function collectIdentifiers(node: Node, out: Set<string>) {
  switch (node.t) {
    case 'var':
      out.add(node.n);
      break;
    case 'neg':
      collectIdentifiers(node.a, out);
      break;
    case 'bin':
      collectIdentifiers(node.a, out);
      collectIdentifiers(node.b, out);
      break;
    case 'call':
      node.args.forEach((arg) => collectIdentifiers(arg, out));
      break;
    default:
      break;
  }
}

const cache = new Map<string, Node>();

function compile(source: string): Node {
  if (typeof source !== 'string') throw new FormulaError('Formula must be text.');
  if (source.length > MAX_LENGTH) throw new FormulaError('Formula is too long.');
  const cached = cache.get(source);
  if (cached) return cached;
  const node = new Parser(tokenize(normalizeSource(source))).parse();
  if (cache.size > 300) cache.clear();
  cache.set(source, node);
  return node;
}

/** Throws FormulaError when the formula is malformed or uses an unknown name. */
export function evaluateExpression(source: string, vars: Record<string, number> = {}): number {
  return evalNode(compile(source), vars);
}

/** Returns the number, or null when the formula is malformed, uses an unknown name, or is not finite. */
export function tryEvaluateExpression(
  source: string,
  vars: Record<string, number> = {}
): number | null {
  try {
    const result = evaluateExpression(source, vars);
    return Number.isFinite(result) ? result : null;
  } catch {
    return null;
  }
}

/** True when the formula parses. Does not check that its variables exist. */
export function isValidExpressionSyntax(source: string): boolean {
  try {
    compile(source);
    return true;
  } catch {
    return false;
  }
}

/**
 * Names the formula reads as variables, excluding the built-in constants.
 * Throws FormulaError when the formula does not parse.
 */
export function expressionVariables(source: string): string[] {
  const names = new Set<string>();
  collectIdentifiers(compile(source), names);
  return [...names].filter((n) => !hasOwn(CONSTANTS, n));
}
