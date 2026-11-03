import React from 'react';
import type { DiagramSpec, StepDiagramSpec } from '../db/database';
import { evaluateFormula, interpolateTemplate } from '../lib/parametricEngine';
import { MathText } from '../components/MathText';
import { StepDiagramCard } from './stepDiagram';

/**
 * Converts LaTeX expressions into clean, legible Unicode mathematical typography for SVG <text> elements.
 * E.g., "$h(x) = \frac{1000 - x^3}{x^2}$" -> "h(x) = (1000 - x³)/x²"
 *
 * Braces are matched by depth rather than with a regex: real content contains nested groups such as
 * `\frac{\sqrt{A}}{B}`, which a `\{([^{}]+)\}` pattern silently leaves half-converted.
 */
export function formatMathForSvg(raw: string | undefined): string {
  if (!raw) return '';
  let s = String(raw).trim();
  // Strip enclosing $ or $$
  s = s.replace(/^\$+|\$+$/g, '').trim();

  // Resolve \frac{...}{...} and \sqrt{...} innermost-first, so nesting works.
  for (let guard = 0; guard < 12; guard++) {
    const before = s;
    s = replaceCommandWithOneArg(s, 'sqrt', (arg) => `√(${arg})`);
    s = replaceCommandWithTwoArgs(s, 'frac', (num, den) => `(${num})/(${den})`);
    s = replaceCommandWithOneArg(s, 'text', (arg) => arg);
    s = replaceCommandWithOneArg(s, 'mathrm', (arg) => arg);
    s = replaceCommandWithOneArg(s, 'mathbf', (arg) => arg);
    if (s === before) break;
  }

  // Convert superscripts: ^2 -> ², ^3 -> ³, etc.
  const superscripts: Record<string, string> = {
    '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
    '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
    '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
    'n': 'ⁿ', 'x': 'ˣ', 't': 'ᵗ'
  };
  s = s.replace(/\^([0-9+\-=()nxt])/g, (_, ch) => superscripts[ch] || `^${ch}`);
  s = s.replace(/\^\{([0-9+\-=()nxt]+)\}/g, (_, chs) =>
    chs.split('').map((c: string) => superscripts[c] || c).join('')
  );
  // Subscripts: x_2 -> x₂
  const subscripts: Record<string, string> = {
    '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
    '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
    'n': 'ₙ', 'i': 'ᵢ', 'j': 'ⱼ', 'k': 'ₖ', 'm': 'ₘ', 't': 'ₜ'
  };
  s = s.replace(/_\{?([0-9nijkmt])\}?/g, (_, ch) => subscripts[ch] || `_${ch}`);
  // Common math symbols
  s = s.replace(/\\le\b|\\leq\b/g, '≤')
       .replace(/\\ge\b|\\geq\b/g, '≥')
       .replace(/\\neq\b|\\ne\b/g, '≠')
       .replace(/\\approx\b/g, '≈')
       .replace(/\\times\b/g, '×')
       .replace(/\\cdot\b/g, '·')
       .replace(/\\pm\b/g, '±')
       .replace(/\\infty\b/g, '∞')
       // Set and relation symbols that appear in algebra topics.
       .replace(/\\setminus\b/g, '∖')
       .replace(/\\cup\b/g, '∪')
       .replace(/\\cap\b/g, '∩')
       .replace(/\\in\b/g, '∈')
       .replace(/\\notin\b/g, '∉')
       .replace(/\\subset\b/g, '⊂')
       .replace(/\\subseteq\b/g, '⊆')
       .replace(/\\forall\b/g, '∀')
       .replace(/\\exists\b/g, '∃')
       .replace(/\\to\b/g, '→')
       .replace(/\\rightarrow\b/g, '→')
       .replace(/\\Rightarrow\b/g, '⇒')
       .replace(/\\implies\b/g, '⇒')
       .replace(/\\iff\b/g, '⇔')
       .replace(/\\circ\b/g, '∘')
       .replace(/\\degree\b/g, '°')
       // Greek letters beyond alpha/beta/theta.
       .replace(/\\lambda\b/g, 'λ')
       .replace(/\\mu\b/g, 'μ')
       .replace(/\\sigma\b/g, 'σ')
       .replace(/\\omega\b/g, 'ω')
       .replace(/\\Delta\b/g, 'Δ')
       .replace(/\\Sigma\b/g, 'Σ')
       .replace(/\\alpha\b/g, 'α')
       .replace(/\\beta\b/g, 'β')
       .replace(/\\theta\b/g, 'θ')
       .replace(/\\pi\b/g, 'π')
       .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
       .replace(/\\text\{([^}]+)\}/g, '$1')
       .replace(/\\mathrm\{([^}]+)\}/g, '$1')
       .replace(/\\left|\\right/g, '');
  // Strip any remaining backslashes
  s = s.replace(/\\/g, '');
  return s.trim();
}

/** Reads a balanced `{...}` group starting at `start` (which must be `{`). Returns [content, endIndex]. */
function readBraceGroup(
  text: string,
  start: number
): [content: string, end: number] | null {
  if (text[start] !== '{') return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return [text.slice(start + 1, i), i + 1];
    }
  }
  return null;
}

/**
 * Replaces `\<command>{arg}` with the result of `render(arg)`.
 *
 * Only the single outermost occurrence is replaced per call so a loop can resolve nested groups
 * innermost-first; regex cannot do this reliably because braces nest.
 */
function replaceCommandWithOneArg(
  text: string,
  command: string,
  render: (arg: string) => string
): string {
  const needle = `\\${command}`;
  let searchFrom = 0;

  for (;;) {
    const at = text.indexOf(needle, searchFrom);
    if (at === -1) return text;

    let cursor = at + needle.length;
    while (text[cursor] === ' ') cursor += 1;
    const group = readBraceGroup(text, cursor);
    if (!group) {
      // Not a braced argument (e.g. bare `\sqrt2`); skip this occurrence.
      searchFrom = at + needle.length;
      continue;
    }
    // Skip if a nested instance of the same command starts inside this group.
    const inner = text.slice(cursor + 1, group[1] - 1);
    if (inner.includes(needle)) {
      searchFrom = at + needle.length;
      continue;
    }
    return `${text.slice(0, at)}${render(inner)}${text.slice(group[1])}`;
  }
}

/** Replaces `\<command>{a}{b}` with the result of `render(a, b)`. */
function replaceCommandWithTwoArgs(
  text: string,
  command: string,
  render: (a: string, b: string) => string
): string {
  const needle = `\\${command}`;
  let searchFrom = 0;

  for (;;) {
    const at = text.indexOf(needle, searchFrom);
    if (at === -1) return text;

    let cursor = at + needle.length;
    while (text[cursor] === ' ') cursor += 1;
    const first = readBraceGroup(text, cursor);
    if (!first) {
      searchFrom = at + needle.length;
      continue;
    }
    let secondStart = first[1];
    while (text[secondStart] === ' ') secondStart += 1;
    const second = readBraceGroup(text, secondStart);
    if (!second) {
      searchFrom = at + needle.length;
      continue;
    }
    const innerA = text.slice(cursor + 1, first[1] - 1);
    const innerB = text.slice(secondStart + 1, second[1] - 1);
    // Skip if this occurrence still contains the command (handled by the outer loop).
    if (innerA.includes(needle) || innerB.includes(needle)) {
      searchFrom = at + needle.length;
      continue;
    }
    return `${text.slice(0, at)}${render(innerA, innerB)}${text.slice(second[1])}`;
  }
}

interface QuestionDiagramProps {
  spec: DiagramSpec;
  variables?: Record<string, number>;
  resolvedAnswer?: string | string[];
}

export const QuestionDiagram: React.FC<QuestionDiagramProps> = ({
  spec,
  variables = {},
  resolvedAnswer
}) => {
  const interpolationVars: Record<string, number | string> = {
    ...variables,
    ans: Array.isArray(resolvedAnswer) ? resolvedAnswer[0] || 0 : resolvedAnswer || 0
  };

  const renderTitle = interpolateTemplate(spec.title, interpolationVars);

  const renderFunctionPlot = () => {
    const expr = spec.fnExpression || 'x0 + k * x';
    const [xMin, xMax] = spec.xDomain || [0, 20];
    const [yMin, yMax] = spec.yDomain || [0, 250];
    const width = 460;
    const height = 210;
    const padL = 48;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const toSvgX = (x: number) =>
      padL + ((x - xMin) / Math.max(xMax - xMin, 1e-6)) * plotW;
    const toSvgY = (y: number) =>
      padT + plotH - ((y - yMin) / Math.max(yMax - yMin, 1e-6)) * plotH;

    const points: string[] = [];
    const steps = 60;
    let nonZeroCount = 0;
    for (let i = 0; i <= steps; i++) {
      const xVal = xMin + ((xMax - xMin) * i) / steps;
      const yVal = evaluateFormula(expr, { ...variables, x: xVal, t: xVal });
      if (yVal !== 0 && !isNaN(yVal)) nonZeroCount++;
      const clampedY = Math.max(yMin, Math.min(yMax, yVal));
      points.push(`${toSvgX(xVal).toFixed(1)},${toSvgY(clampedY).toFixed(1)}`);
    }

    // Fallback: If evaluating expr flatlined along axis (0 everywhere) but there is a non-zero resolvedAnswer,
    // construct an illustrative curve scaling towards the computed answer so the graph is not a dead horizontal zero-line
    const numericAns = Number(Array.isArray(resolvedAnswer) ? resolvedAnswer[0] : resolvedAnswer);
    if (nonZeroCount === 0 && Number.isFinite(numericAns) && numericAns > 0) {
      points.length = 0;
      for (let i = 0; i <= steps; i++) {
        const xVal = xMin + ((xMax - xMin) * i) / steps;
        const frac = i / steps;
        const synthY = Math.min(yMax, Math.max(yMin, numericAns * (0.2 + 0.8 * frac)));
        points.push(`${toSvgX(xVal).toFixed(1)},${toSvgY(synthY).toFixed(1)}`);
      }
    }

    const zeroY = yMin <= 0 && yMax >= 0 ? toSvgY(0) : toSvgY(yMin);
    const zeroX = xMin <= 0 && xMax >= 0 ? toSvgX(0) : toSvgX(xMin);

    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full max-w-[480px] h-auto bg-sheet border border-hairline"
        role="img"
        aria-label={renderTitle}
      >
        {/* Subtle Graph Paper Grid Lines */}
        {[0.25, 0.5, 0.75].map((frac) => (
          <React.Fragment key={frac}>
            <line
              x1={padL}
              y1={padT + plotH * frac}
              x2={padL + plotW}
              y2={padT + plotH * frac}
              className="stroke-panel"
              strokeDasharray="3 3"
            />
            <line
              x1={padL + plotW * frac}
              y1={padT}
              x2={padL + plotW * frac}
              y2={padT + plotH}
              className="stroke-panel"
              strokeDasharray="3 3"
            />
          </React.Fragment>
        ))}

        {/* Axes */}
        <line
          x1={padL}
          y1={zeroY}
          x2={padL + plotW}
          y2={zeroY}
          className="stroke-ink"
          strokeWidth={1.5}
        />
        <line
          x1={zeroX}
          y1={padT}
          x2={zeroX}
          y2={padT + plotH}
          className="stroke-ink"
          strokeWidth={1.5}
        />

        {/* Function Curve */}
        <polyline
          fill="none"
          className="stroke-magenta"
          strokeWidth={2.5}
          points={points.join(' ')}
        />

        {/* Highlighted Points with collision avoidance and placeholder cleaning */}
        {(() => {
          const renderedPts: Array<{ cx: number; cy: number; lbl: string }> = [];
          for (const pt of spec.highlightPoints || []) {
            const px = evaluateFormula(pt.xExpr, variables);
            const py = evaluateFormula(pt.yExpr, variables);

            // Clean unreplaced {{...}} template tags
            let lbl = interpolateTemplate(pt.label, interpolationVars);
            lbl = lbl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, '').replace(/\(\s*\)/g, '').trim();
            if (!lbl) continue;

            // If pt.xExpr was not '0' but evaluated to 0 because variables were missing, skip
            if (pt.xExpr !== '0' && px === 0 && !variables[pt.xExpr]) {
              continue;
            }

            const cx = toSvgX(Math.max(xMin, Math.min(xMax, px)));
            const cy = toSvgY(Math.max(yMin, Math.min(yMax, py)));

            // Collision avoidance: if another point is already at this exact cx, cy, skip duplicate
            const duplicate = renderedPts.find(
              (p) => Math.abs(p.cx - cx) < 20 && Math.abs(p.cy - cy) < 15
            );
            if (duplicate) {
              continue;
            }

            renderedPts.push({ cx, cy, lbl });
          }

          return renderedPts.map((p, idx) => (
            <g key={idx}>
              <line
                x1={p.cx}
                y1={zeroY}
                x2={p.cx}
                y2={p.cy}
                className="stroke-amber"
                strokeDasharray="3 2"
                strokeWidth={1}
              />
              <circle
                cx={p.cx}
                cy={p.cy}
                r={4.5}
                className="fill-amber stroke-sheet"
                strokeWidth={1.5}
              />
              <text
                x={Math.min(p.cx + 6, width - 110)}
                y={Math.max(p.cy - 8, padT + 12)}
                className="fill-ink"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
              >
                {formatMathForSvg(p.lbl)}
              </text>
            </g>
          ));
        })()}

        {/* Axis Domain Labels */}
        <text
          x={padL - 6}
          y={padT + 8}
          textAnchor="end"
          className="fill-muted"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          {yMax}
        </text>
        <text
          x={padL - 6}
          y={padT + plotH}
          textAnchor="end"
          className="fill-muted"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          {yMin}
        </text>
        <text
          x={padL}
          y={height - 10}
          className="fill-muted"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          {xMin}
        </text>
        <text
          x={padL + plotW}
          y={height - 10}
          textAnchor="end"
          className="fill-muted"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          {formatMathForSvg(spec.labels?.xAxis || `x = ${xMax}`)}
        </text>

        {spec.labels?.equation && (
          <text
            x={padL + 10}
            y={padT + 14}
            className="fill-magenta"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
          >
            {formatMathForSvg(
              interpolateTemplate(spec.labels.equation, interpolationVars).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, '$1')
            )}
          </text>
        )}
      </svg>
    );
  };

  const renderVectorForces = () => {
    const bodyLabel = formatMathForSvg(
      interpolateTemplate(spec.labels?.body || 'System Mass m', interpolationVars)
    );
    const rightLabel = formatMathForSvg(
      interpolateTemplate(spec.labels?.rightForce || 'F_applied', interpolationVars)
    );
    const leftLabel = formatMathForSvg(
      interpolateTemplate(spec.labels?.leftForce || 'f_damping', interpolationVars)
    );
    const topLabel = formatMathForSvg(
      interpolateTemplate(spec.labels?.topForce || 'N (Normal)', interpolationVars)
    );
    const bottomLabel = formatMathForSvg(
      interpolateTemplate(spec.labels?.bottomForce || 'W = m·g', interpolationVars)
    );

    return (
      <svg
        viewBox="0 0 460 190"
        className="w-full max-w-[480px] h-auto bg-sheet border border-hairline"
        role="img"
        aria-label={renderTitle}
      >
        <defs>
          <marker
            id="arrow-magenta"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" className="fill-magenta" />
          </marker>
          <marker
            id="arrow-ink"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" className="fill-ink" />
          </marker>
        </defs>

        {/* Ground Reference Plane */}
        <line
          x1="50"
          y1="130"
          x2="410"
          y2="130"
          className="stroke-ink"
          strokeWidth="2"
        />

        {/* Central Block / Control Volume */}
        <rect
          x="175"
          y="66"
          width="110"
          height="64"
          className="fill-booklet stroke-ink"
        />
        <text
          x="230"
          y="102"
          textAnchor="middle"
          className="fill-ink"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {bodyLabel.slice(0, 18)}
        </text>

        {/* Right Applied Force Vector */}
        <line
          x1="285"
          y1="96"
          x2="385"
          y2="96"
          className="stroke-magenta"
          strokeWidth="2.5"
          markerEnd="url(#arrow-magenta)"
        />
        <text
          x="335"
          y="86"
          textAnchor="middle"
          className="fill-magenta"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {rightLabel}
        </text>

        {/* Left Resistance Vector */}
        <line
          x1="175"
          y1="96"
          x2="85"
          y2="96"
          className="stroke-ink"
          strokeWidth="2"
          markerEnd="url(#arrow-ink)"
        />
        <text
          x="125"
          y="86"
          textAnchor="middle"
          className="fill-pencil"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          {leftLabel}
        </text>

        {/* Normal Upward Vector */}
        <line
          x1="230"
          y1="66"
          x2="230"
          y2="18"
          className="stroke-ink"
          strokeWidth="2"
          markerEnd="url(#arrow-ink)"
        />
        <text
          x="240"
          y="28"
          className="fill-ink"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          {topLabel}
        </text>

        {/* Gravity Downward Vector */}
        <line
          x1="230"
          y1="130"
          x2="230"
          y2="174"
          className="stroke-ink"
          strokeWidth="2"
          markerEnd="url(#arrow-ink)"
        />
        <text
          x="240"
          y="170"
          className="fill-ink"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          {bottomLabel}
        </text>
      </svg>
    );
  };

  const renderGeometryTriangle = () => {
    const baseLbl = formatMathForSvg(
      interpolateTemplate(spec.labels?.base || 'Adjacent (x)', interpolationVars)
    );
    const heightLbl = formatMathForSvg(
      interpolateTemplate(spec.labels?.height || 'Opposite (y)', interpolationVars)
    );
    const hypLbl = formatMathForSvg(
      interpolateTemplate(spec.labels?.hypotenuse || 'Resultant R', interpolationVars)
    );

    return (
      <svg
        viewBox="0 0 460 185"
        className="w-full max-w-[480px] h-auto bg-sheet border border-hairline"
        role="img"
        aria-label={renderTitle}
      >
        {/* Right-Angle Marker */}
        <rect
          x="306"
          y="131"
          width="14"
          height="14"
          fill="none"
          className="stroke-muted"
          strokeWidth="1.5"
        />

        {/* Triangle Polygon */}
        <polygon
          points="100,145 320,145 320,35"
          className="fill-magenta-tint stroke-ink"
          strokeWidth="2"
        />

        {/* Angle Arc */}
        <path
          d="M 140 145 A 40 40 0 0 0 135 127"
          fill="none"
          className="stroke-magenta"
          strokeWidth="2"
        />
        <text
          x="148"
          y="138"
          className="fill-magenta"
          fontSize="11"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {spec.labels?.angle || 'θ'}
        </text>

        {/* Labels */}
        <text
          x="210"
          y="165"
          textAnchor="middle"
          className="fill-ink"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {baseLbl}
        </text>
        <text
          x="332"
          y="95"
          className="fill-ink"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {heightLbl}
        </text>
        <text
          x="195"
          y="78"
          textAnchor="middle"
          className="fill-magenta"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
        >
          {hypLbl}
        </text>
      </svg>
    );
  };

  const renderNodeGraph = () => {
    const nodes = spec.nodes?.length
      ? spec.nodes
      : [
        { id: 'n1', label: 'Start', x: 75, y: 90 },
        { id: 'n2', label: 'Branch A', x: 220, y: 45 },
        { id: 'n3', label: 'Branch B', x: 220, y: 135 },
        { id: 'n4', label: 'Target', x: 365, y: 90 }
      ];
    const edges = spec.edges?.length
      ? spec.edges
      : [
        { from: 'n1', to: 'n2', label: 'w₁' },
        { from: 'n1', to: 'n3', label: 'w₂' },
        { from: 'n2', to: 'n4', label: 'e₁' },
        { from: 'n3', to: 'n4', label: 'e₂' }
      ];

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    return (
      <svg
        viewBox="0 0 460 180"
        className="w-full max-w-[480px] h-auto bg-sheet border border-hairline"
        role="img"
        aria-label={renderTitle}
      >
        {edges.map((e, i) => {
          const from = nodeMap.get(e.from);
          const to = nodeMap.get(e.to);
          if (!from || !to) return null;
          const fx = from.x ?? 80;
          const fy = from.y ?? 90;
          const tx = to.x ?? 220;
          const ty = to.y ?? 90;
          const midX = (fx + tx) / 2;
          const midY = (fy + ty) / 2;
          return (
            <g key={i}>
              <line
                x1={fx}
                y1={fy}
                x2={tx}
                y2={ty}
                className="stroke-pencil"
                strokeWidth="1.8"
              />
              {e.label && (
                <text
                  x={midX}
                  y={midY - 6}
                  textAnchor="middle"
                  className="fill-magenta"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  {formatMathForSvg(interpolateTemplate(e.label, interpolationVars))}
                </text>
              )}
            </g>
          );
        })}

        {nodes.map((n, idx) => {
          const nx = n.x ?? 80 + idx * 95;
          const ny = n.y ?? 90;
          return (
            <g key={n.id}>
              <rect
                x={nx - 42}
                y={ny - 16}
                width="84"
                height="32"
                className="fill-booklet stroke-ink"
                strokeWidth="1.8"
              />
              <text
                x={nx}
                y={ny + 4}
                textAnchor="middle"
                className="fill-ink"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
              >
                {formatMathForSvg(interpolateTemplate(n.label, interpolationVars)).slice(0, 14)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  };

  const equationSubtitle = spec.labels?.equation
    ? interpolateTemplate(spec.labels.equation, interpolationVars)
    : null;

  // kind 'flow' hands the canvas to the interactive step-walkthrough widget; the SVG kinds
  // keep their static figures. A flow spec without usable steps falls back to a node graph
  // so a truncated diagram never renders an empty card.
  if (spec.kind === 'flow' && (spec.steps?.length ?? 0) >= 2) {
    const flowSpec: StepDiagramSpec = {
      title: renderTitle,
      mode: spec.edges && spec.edges.length > 0 ? 'graph' : 'sequential',
      steps: (spec.steps ?? []).map((s) => ({
        id: s.id,
        label: interpolateTemplate(s.label, interpolationVars),
        detail: s.detail ? interpolateTemplate(s.detail, interpolationVars) : undefined,
        latex: s.latex
      })),
      edges: spec.edges
    };
    return <StepDiagramCard spec={flowSpec} />;
  }

  return (
    <figure className="p-3.5 bg-booklet border-2 border-ink shadow-[3px_3px_0px_#18181B] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="text-xs font-bold text-ink inline-flex items-center gap-1.5 flex-wrap">
          <span className="font-mono-code uppercase tracking-wider text-xs text-muted">FIGURE:</span>
          <MathText text={renderTitle} />
        </figcaption>
        <span className="font-mono-code text-caption px-1.5 py-0.5 bg-sheet border border-hairline text-amber font-bold">
          DIAGRAM
        </span>
      </div>
      {equationSubtitle && (
        <div className="flex items-center gap-2 px-2.5 py-1 bg-sheet border border-hairline text-xs font-mono-code text-magenta">
          <span className="text-caption text-muted uppercase font-bold tracking-wider">Governing Curve:</span>
          <MathText text={equationSubtitle} />
        </div>
      )}
      <div className="flex justify-center">
        {spec.kind === 'vector_forces'
          ? renderVectorForces()
          : spec.kind === 'geometry_triangle'
            ? renderGeometryTriangle()
            : spec.kind === 'node_graph'
              ? renderNodeGraph()
              : renderFunctionPlot()}
      </div>
    </figure>
  );
};
