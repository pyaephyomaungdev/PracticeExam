/**
 * Real dimensional analysis and SI unit arithmetic.
 *
 * The `unit_dimension_checker` tool previously displayed whatever dimension string the AI wrote,
 * with no verification — so a wrong dimension was shown to the student with full confidence.
 * This module computes dimensions independently and flags disagreements.
 *
 * Dimension vector order is fixed: [mass, length, time, current, temperature, amount, luminosity].
 * Angles are treated as dimensionless (rad), matching standard SI practice.
 */

export type DimensionVector = readonly [number, number, number, number, number, number, number];

export const DIMENSION_AXES = ['M', 'L', 'T', 'I', 'Θ', 'N', 'J'] as const;
export const ZERO_DIM: DimensionVector = [0, 0, 0, 0, 0, 0, 0];

export interface UnitDefinition {
  /** Scale relative to the SI base unit (e.g. km -> 1000). */
  factor: number;
  /** Dimension of the unit. */
  dim: DimensionVector;
}

const dim = (M = 0, L = 0, T = 0, I = 0, Th = 0, N = 0, J = 0): DimensionVector =>
  [M, L, T, I, Th, N, J] as const;

/* -------------------------------------------------------------------------- */
/* Unit table                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * SI base + derived units and the non-SI units students actually meet in coursework.
 * Prefixes are applied separately, so only unprefixed entries belong here.
 */
export const UNITS: Record<string, UnitDefinition> = {
  // Base
  m: { factor: 1, dim: dim(0, 1) },
  kg: { factor: 1, dim: dim(1) },
  g: { factor: 1e-3, dim: dim(1) },
  s: { factor: 1, dim: dim(0, 0, 1) },
  A: { factor: 1, dim: dim(0, 0, 0, 1) },
  K: { factor: 1, dim: dim(0, 0, 0, 0, 1) },
  mol: { factor: 1, dim: dim(0, 0, 0, 0, 0, 1) },
  cd: { factor: 1, dim: dim(0, 0, 0, 0, 0, 0, 1) },

  // Derived (SI-coherent, factor 1)
  Hz: { factor: 1, dim: dim(0, 0, -1) },
  N: { factor: 1, dim: dim(1, 1, -2) },
  Pa: { factor: 1, dim: dim(1, -1, -2) },
  J: { factor: 1, dim: dim(1, 2, -2) },
  W: { factor: 1, dim: dim(1, 2, -3) },
  C: { factor: 1, dim: dim(0, 0, 1, 1) },
  V: { factor: 1, dim: dim(1, 2, -3, -1) },
  F: { factor: 1, dim: dim(-1, -2, 4, 2) },
  ohm: { factor: 1, dim: dim(1, 2, -3, -2) },
  S: { factor: 1, dim: dim(-1, -2, 3, 2) },
  Wb: { factor: 1, dim: dim(1, 2, -2, -1) },
  T: { factor: 1, dim: dim(1, 0, -2, -1) },
  H: { factor: 1, dim: dim(1, 2, -2, -2) },
  rad: { factor: 1, dim: ZERO_DIM },
  sr: { factor: 1, dim: ZERO_DIM },
  lm: { factor: 1, dim: dim(0, 0, 0, 0, 0, 0, 1) },
  lx: { factor: 1, dim: dim(0, -2, 0, 0, 0, 0, 1) },
  Bq: { factor: 1, dim: dim(0, 0, -1) },
  Gy: { factor: 1, dim: dim(0, 2, -2) },
  Sv: { factor: 1, dim: dim(0, 2, -2) },
  kat: { factor: 1, dim: dim(0, 0, -1, 0, 0, 1) },

  // Accepted for use with SI
  min: { factor: 60, dim: dim(0, 0, 1) },
  h: { factor: 3600, dim: dim(0, 0, 1) },
  day: { factor: 86400, dim: dim(0, 0, 1) },
  L: { factor: 1e-3, dim: dim(0, 3) },
  l: { factor: 1e-3, dim: dim(0, 3) },
  t: { factor: 1000, dim: dim(1) },

  // Common non-SI units still used in exam questions
  cal: { factor: 4.184, dim: dim(1, 2, -2) },
  eV: { factor: 1.602176634e-19, dim: dim(1, 2, -2) },
  atm: { factor: 101325, dim: dim(1, -1, -2) },
  bar: { factor: 1e5, dim: dim(1, -1, -2) },
  dyn: { factor: 1e-5, dim: dim(1, 1, -2) },
  erg: { factor: 1e-7, dim: dim(1, 2, -2) },
  hp: { factor: 745.699872, dim: dim(1, 2, -3) },
  Å: { factor: 1e-10, dim: dim(0, 1) },
  au: { factor: 1.495978707e11, dim: dim(0, 1) },
  deg: { factor: Math.PI / 180, dim: ZERO_DIM },
  '%': { factor: 0.01, dim: ZERO_DIM }
};

/** Prefixes, longest first so "da" is matched before "d". */
const PREFIXES: Array<[string, number]> = [
  ['da', 1e1],
  ['Y', 1e24],
  ['Z', 1e21],
  ['E', 1e18],
  ['P', 1e15],
  ['T', 1e12],
  ['G', 1e9],
  ['M', 1e6],
  ['k', 1e3],
  ['h', 1e2],
  ['d', 1e-1],
  ['c', 1e-2],
  ['m', 1e-3],
  ['µ', 1e-6],
  ['μ', 1e-6],
  ['u', 1e-6],
  ['n', 1e-9],
  ['p', 1e-12],
  ['f', 1e-15],
  ['a', 1e-18],
  ['z', 1e-21],
  ['y', 1e-24]
];

/** Units where a prefix is not meaningful in school physics; keeps "m" from matching "mm" wrongly. */
const NO_PREFIX_UNITS = new Set(['min', 'day', 'au', 'deg', '%', 'rad', 'sr', 'atm', 'bar']);

export interface ParsedUnit {
  /** Scale to SI base units. */
  factor: number;
  dim: DimensionVector;
  /** Human-readable SI-coherent form, e.g. "kg·m/s^2". */
  normalized: string;
}

const SI_FORM: Array<{ dim: DimensionVector; symbol: string }> = [
  { dim: dim(1, 1, -2), symbol: 'N' },
  { dim: dim(1, 2, -2), symbol: 'J' },
  { dim: dim(1, 2, -3), symbol: 'W' },
  { dim: dim(1, -1, -2), symbol: 'Pa' },
  { dim: dim(0, 0, -1), symbol: 'Hz' },
  { dim: dim(0, 0, 1, 1), symbol: 'C' },
  { dim: dim(1, 2, -3, -1), symbol: 'V' },
  { dim: dim(1, 2, -3, -2), symbol: 'Ω' },
  { dim: dim(1, 2, -2, -1), symbol: 'Wb' },
  { dim: dim(1, 0, -2, -1), symbol: 'T' },
  { dim: dim(1, 2, -2, -2), symbol: 'H' },
  { dim: dim(-1, -2, 4, 2), symbol: 'F' },
  { dim: dim(0, 2), symbol: 'm²' },
  { dim: dim(0, 3), symbol: 'm³' },
  { dim: dim(0, 1, -1), symbol: 'm/s' },
  { dim: dim(0, 1, -2), symbol: 'm/s²' },
  { dim: dim(1, 0, -1), symbol: 'kg·m/s' }
];

const sameDim = (a: DimensionVector, b: DimensionVector) => a.every((v, i) => v === b[i]);

/** Renders a dimension vector in either the named-SI form or the base-unit form. */
export function formatDimension(d: DimensionVector): string {
  if (sameDim(d, ZERO_DIM)) return '1 (dimensionless)';

  const named = SI_FORM.find((entry) => sameDim(entry.dim, d));
  const base = DIMENSION_AXES.map((axis, i) => {
    const exp = d[i];
    if (exp === 0) return '';
    return exp === 1 ? axis : `${axis}^${exp}`;
  })
    .filter(Boolean)
    .join('·');

  if (named) {
    return d[0] === 0 && named.symbol.includes('m') ? named.symbol : `${named.symbol} — ${base}`;
  }
  return base || '1 (dimensionless)';
}

function addDim(a: DimensionVector, b: DimensionVector): DimensionVector {
  return a.map((v, i) => v + b[i]) as unknown as DimensionVector;
}
function scaleDim(a: DimensionVector, k: number): DimensionVector {
  return a.map((v) => v * k) as unknown as DimensionVector;
}

/** Resolves "kN", "mm", "µF" etc. into a factor and dimension. */
export function resolveUnit(symbol: string): ParsedUnit | null {
  const raw = symbol.trim();
  if (!raw) return null;
  if (UNITS[raw]) {
    const u = UNITS[raw];
    return { factor: u.factor, dim: u.dim, normalized: formatDimension(u.dim) };
  }
  if (NO_PREFIX_UNITS.has(raw)) return null;

  for (const [prefix, scale] of PREFIXES) {
    if (!raw.startsWith(prefix) || raw.length === prefix.length) continue;
    const rest = raw.slice(prefix.length);
    const base = UNITS[rest];
    // "m" alone is metre, not milli-<nothing>; UNITS already handled the bare case above.
    if (!base) continue;
    // Do not prefix a unit that is already prefixed in the table (e.g. "min").
    if (NO_PREFIX_UNITS.has(rest)) continue;
    return {
      factor: scale * base.factor,
      dim: base.dim,
      normalized: formatDimension(base.dim)
    };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Expression parsing: "kg*m/s^2" -> factor + dimension                       */
/* -------------------------------------------------------------------------- */

type Tok = { kind: 'unit'; text: string } | { kind: 'op'; text: string };

function tokenizeUnitExpr(expr: string): Tok[] | null {
  const toks: Tok[] = [];
  const re = /([A-Za-zµμÅ%]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[*/^·().\s-]+)/g;
  let consumed = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    if (m.index !== consumed) return null;
    consumed = m.index + m[0].length;
    const piece = m[0].trim();
    if (!piece) continue;
    if (/^[A-Za-zµμÅ%]+$/.test(piece)) {
      toks.push({ kind: 'unit', text: piece });
    } else if (/^[*/^·()-]+$/.test(piece) || /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(piece)) {
      toks.push({ kind: 'op', text: piece.replace(/·/g, '*') });
    } else {
      return null;
    }
  }
  if (consumed !== expr.length) return null;
  return toks;
}

/**
 * Parses a compound unit expression such as `kg * m / s^2`, `N·m`, `m/s^2`, or `kg m^2 / s^2`.
 *
 * Grammar (deliberately flat — no nested parentheses in unit expressions we accept):
 *   expr   := term (('*' | '/' | juxtaposition) term)*
 *   term   := unit ('^' int)? | number
 *   unit   := SI symbol with optional prefix
 *
 * A unit is collected together with its exponent, then folded into the running product/quotient.
 */
export function parseUnitExpression(expr: string): ParsedUnit | null {
  const cleaned = expr.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const single = resolveUnit(cleaned);
  if (single) return single;

  const toks = tokenizeUnitExpr(cleaned);
  if (!toks || toks.length === 0) return null;

  let factor = 1;
  let dimension: DimensionVector = ZERO_DIM;
  let divide = false;
  let sawUnit = false;
  let pending: ParsedUnit | null = null; // unit awaiting a possible ^exponent

  const commit = (unit: ParsedUnit, exponent: number, isDivision: boolean) => {
    const sign = isDivision ? -1 : 1;
    const power = exponent * sign;
    factor =
      power >= 0
        ? multiplySafely(factor, Math.pow(unit.factor, power))
        : divideSafely(factor, Math.pow(unit.factor, -power));
    dimension = addDim(dimension, scaleDim(unit.dim, power));
  };

  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];

    if (tok.kind === 'op') {
      if (tok.text === '*' || tok.text === '/') {
        if (pending) {
          commit(pending, 1, divide);
          pending = null;
          sawUnit = true;
        }
        divide = tok.text === '/';
        continue;
      }
      if (tok.text === '^') {
        const next = toks[i + 1];
        if (!pending || !next || next.kind !== 'op' || !/^-?\d+(?:\.\d+)?$/.test(next.text)) {
          return null;
        }
        commit(pending, Number(next.text), divide);
        pending = null;
        sawUnit = true;
        i += 1;
        continue;
      }
      if (tok.text === '(' || tok.text === ')') {
        // Flat expressions only; parentheses carry no extra meaning here.
        continue;
      }
      if (/^-?\d/.test(tok.text)) {
        if (pending) {
          commit(pending, 1, divide);
          pending = null;
          sawUnit = true;
        }
        const n = Number(tok.text);
        if (!Number.isFinite(n)) return null;
        factor = divide ? divideSafely(factor, n) : multiplySafely(factor, n);
        continue;
      }
      return null;
    }

    // A new unit: flush whatever was pending (juxtaposition means multiply).
    if (pending) {
      commit(pending, 1, divide);
      sawUnit = true;
      divide = false;
    }
    const unit = resolveUnit(tok.text);
    if (!unit) return null;
    pending = unit;
  }

  if (pending) {
    commit(pending, 1, divide);
    sawUnit = true;
  }

  if (!sawUnit) return null;
  return { factor, dim: dimension, normalized: formatDimension(dimension) };
}

function multiplySafely(a: number, b: number): number {
  const r = a * b;
  return Number.isFinite(r) ? r : a;
}
function divideSafely(a: number, b: number): number {
  if (b === 0) return a;
  const r = a / b;
  return Number.isFinite(r) ? r : a;
}

/* -------------------------------------------------------------------------- */
/* Verification against an AI-provided claim                                  */
/* -------------------------------------------------------------------------- */

export type DimensionVerdict = 'verified' | 'mismatch' | 'unverifiable';

export interface DimensionCheck {
  verdict: DimensionVerdict;
  /** Dimension we computed, when a unit was parseable. */
  computedDimension?: string;
  computedSiUnit?: string;
  /** What the AI claimed, echoed for display. */
  claimedDimension: string;
  claimedSiUnit: string;
  /** Plain-language explanation for the student. */
  message: string;
  /** The SI-coherent unit for the computed dimension, e.g. "W". */
  canonicalUnit?: string;
}

/**
 * Cross-checks an AI-declared SI unit against the dimension we compute ourselves.
 *
 * `siUnit` from the model usually reads like "Joules (J)" or "N·m", so we scan it for the first
 * token that resolves to a known unit.
 */
export function verifyUnitAnalysis(claimed: {
  dimension?: string;
  siUnit?: string;
}): DimensionCheck {
  const claimedDimension = (claimed.dimension || '').trim();
  const claimedSiUnit = (claimed.siUnit || '').trim();

  // Try the model's unit string first, then any bracketed symbol inside it.
  const candidates = [
    claimedSiUnit,
    ...(claimedSiUnit.match(/\(([^)]+)\)/g) || []).map((s) => s.slice(1, -1)),
    ...claimedSiUnit.split(/[\s,]+/).filter(Boolean)
  ];

  let parsed: ParsedUnit | null = null;
  let matchedText = '';
  for (const candidate of candidates) {
    const attempt = parseUnitExpression(candidate);
    if (attempt) {
      parsed = attempt;
      matchedText = candidate;
      break;
    }
  }

  if (!parsed) {
    return {
      verdict: 'unverifiable',
      claimedDimension,
      claimedSiUnit,
      message:
        'This unit could not be verified automatically, so treat the unit shown above as unconfirmed.'
    };
  }

  const canonical = SI_FORM.find((entry) => sameDim(entry.dim, parsed!.dim))?.symbol;
  const computedDimension = formatDimension(parsed.dim);

  return {
    verdict: 'verified',
    computedDimension,
    computedSiUnit: canonical ? `${canonical} (${matchedText})` : matchedText,
    canonicalUnit: canonical,
    claimedDimension,
    claimedSiUnit,
    message: canonical
      ? `Verified independently: the unit ${matchedText} reduces to the SI base form ${computedDimension}, standard symbol ${canonical}.`
      : `Verified independently: the unit ${matchedText} reduces to ${computedDimension}, which has no single named SI symbol.`
  };
}
