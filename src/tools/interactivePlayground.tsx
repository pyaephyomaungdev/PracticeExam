import React, { useEffect, useRef, useState } from 'react';
import { Sliders, RotateCcw, Minus, Plus, Crosshair, BarChart3, TrendingUp } from 'lucide-react';
import type { InteractivePlaygroundSpec } from '../db/database';
import { evaluateFormula } from '../lib/parametricEngine';
import { MathText } from '../components/MathText';
import { formatMathForSvg } from './diagramGenerator';

interface InteractivePlaygroundCanvasProps {
  spec: InteractivePlaygroundSpec;
  initialVariables?: Record<string, number>;
}

export const InteractivePlaygroundCanvas: React.FC<InteractivePlaygroundCanvasProps> = ({
  spec,
  initialVariables
}) => {
  const buildDefaultMap = () => {
    const map: Record<string, number> = {};
    for (const s of spec.sliders) {
      map[s.key] =
        initialVariables && initialVariables[s.key] !== undefined
          ? initialVariables[s.key]
          : s.defaultValue;
    }
    return map;
  };

  const [values, setValues] = useState<Record<string, number>>(buildDefaultMap);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [activeVisualMode, setActiveVisualMode] = useState<'function_curve' | 'bar_comparison'>(
    spec.visualMode === 'bar_comparison' ? 'bar_comparison' : 'function_curve'
  );
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Depend on the *content* of the spec, never on object identity. Localized items are rebuilt
  // on every render, so an identity dependency here would reset the sliders (or loop) while the
  // student is dragging them.
  const specSignature = JSON.stringify({
    keys: spec.sliders.map((s) => [s.key, s.min, s.max, s.step, s.defaultValue]),
    formula: spec.outputFormula,
    graph: spec.graphExpression,
    mode: spec.visualMode
  });
  const variablesSignature = JSON.stringify(initialVariables || {});

  useEffect(() => {
    setValues(buildDefaultMap());
    setActiveVisualMode(spec.visualMode === 'bar_comparison' ? 'bar_comparison' : 'function_curve');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- content-signature deps by design (see comment above): buildDefaultMap and spec are re-created every render, and spec.visualMode is folded into specSignature
  }, [specSignature, variablesSignature]);

  const fmtAxis = (n: number) =>
    Math.abs(n) >= 100 || Number.isInteger(n)
      ? String(Math.round(n))
      : String(Number(n.toFixed(2)));

  const computedResult = evaluateFormula(spec.outputFormula, values);
  const formattedResult = Number(computedResult.toFixed(2));

  const graphExpr = spec.graphExpression || spec.outputFormula || 'a * x';
  const width = 500;
  const height = 210;
  const padL = 48;
  const padR = 24;
  const padT = 24;
  const padB = 32;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  // Determine domain adaptively
  const validDomain = (d?: [number, number]): d is [number, number] =>
    Array.isArray(d) &&
    d.length === 2 &&
    Number.isFinite(d[0]) &&
    Number.isFinite(d[1]) &&
    d[0] < d[1];
  const fixedX = validDomain(spec.xDomain) ? spec.xDomain : null;
  const fixedY = validDomain(spec.yDomain) ? spec.yDomain : null;
  const targetRoot = Math.abs(computedResult);
  const xMinBase = 0;
  const xMax = fixedX
    ? fixedX[1]
    : Math.max(20, Math.ceil(targetRoot > 0 && targetRoot < 100 ? targetRoot * 1.6 : 20));

  // Check singularity at 0 (e.g. division by x or x^2)
  const yAtZero = evaluateFormula(graphExpr, { ...values, x: 0.0001, t: 0.0001 });
  const hasZeroSingularity = !Number.isFinite(yAtZero) || Math.abs(yAtZero) > 5000;
  const xMin = fixedX
    ? fixedX[0]
    : hasZeroSingularity
      ? Math.max(0.2, (xMax - xMinBase) * 0.015)
      : xMinBase;

  // High-resolution sampling (120 points)
  const sampleSteps = 120;
  const rawSamples: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= sampleSteps; i++) {
    const xVal = xMin + ((xMax - xMin) * i) / sampleSteps;
    const yVal = evaluateFormula(graphExpr, { ...values, x: xVal, t: xVal });
    if (Number.isFinite(yVal) && Math.abs(yVal) < 1e7) {
      rawSamples.push({ x: xVal, y: yVal });
    }
  }

  // Determine healthy visual Y-range without singularity blowouts
  const finiteY = rawSamples.map((p) => p.y);
  let rawYMin = finiteY.length > 0 ? Math.min(...finiteY) : 0;
  let rawYMax = finiteY.length > 0 ? Math.max(...finiteY) : 10;

  // Robust percentile clipping for rational functions with asymptotes
  if (!fixedY && finiteY.length >= 10) {
    const sorted = [...finiteY].sort((a, b) => a - b);
    const p05 = sorted[Math.floor(sorted.length * 0.05)];
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    // Cap visual bounds so the slope around the root is visible
    rawYMin = Math.max(rawYMin, Math.min(p05, -10));
    rawYMax = Math.min(rawYMax, Math.max(p90 * 1.5, 30));
  }

  // Ensure 0 is visible if near the bounds
  if (fixedY) {
    rawYMin = fixedY[0];
    rawYMax = fixedY[1];
  }
  if (!fixedY && rawYMin > 0 && rawYMin < 5) rawYMin = 0;
  if (!fixedY && rawYMax < 0 && rawYMax > -5) rawYMax = 0;
  const ySpan = Math.max(rawYMax - rawYMin, 1e-4);

  const toSvgX = (x: number) =>
    padL + ((Math.max(xMin, Math.min(xMax, x)) - xMin) / (xMax - xMin)) * plotW;
  const toSvgY = (y: number) => {
    const clampedY = Math.max(rawYMin, Math.min(rawYMax, y));
    return padT + plotH - ((clampedY - rawYMin) / ySpan) * plotH;
  };

  const zeroY = rawYMin <= 0 && rawYMax >= 0 ? toSvgY(0) : null;
  const zeroX = xMin <= 0 && xMax >= 0 ? toSvgX(0) : toSvgX(xMin);

  // Split polyline segments at clamped boundaries to avoid vertical jumps
  const polylineSegments: string[] = [];
  let currentSegment: string[] = [];
  for (const p of rawSamples) {
    if (p.y > rawYMax || p.y < rawYMin) {
      if (currentSegment.length > 0) {
        polylineSegments.push(currentSegment.join(' '));
        currentSegment = [];
      }
    } else {
      currentSegment.push(`${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`);
    }
  }
  if (currentSegment.length > 0) {
    polylineSegments.push(currentSegment.join(' '));
  }

  // Active Operating / Critical Point
  const activeX =
    values.t !== undefined && values.t >= xMin && values.t <= xMax
      ? values.t
      : values.x !== undefined && values.x >= xMin && values.x <= xMax
        ? values.x
        : computedResult >= xMin && computedResult <= xMax
          ? computedResult
          : (xMin + xMax) / 2;

  const activeY = evaluateFormula(graphExpr, { ...values, x: activeX, t: activeX });

  // Hover Probe Calculation
  const hoverY =
    hoverX !== null ? evaluateFormula(graphExpr, { ...values, x: hoverX, t: hoverX }) : null;

  // Bars mode: compare the output against its own range across the slider extremes, so the bar
  // shows where the current result sits between the smallest and largest value it can take.
  const outputExtremes = (() => {
    const corners: number[] = [];
    const keys = spec.sliders.map((s) => s.key);
    const total = 1 << Math.min(keys.length, 4);
    for (let mask = 0; mask < total; mask++) {
      const vars: Record<string, number> = { ...values };
      keys.slice(0, 4).forEach((k, i) => {
        const s = spec.sliders[i];
        vars[k] = mask & (1 << i) ? s.max : s.min;
      });
      const v = evaluateFormula(spec.outputFormula, vars);
      if (Number.isFinite(v)) corners.push(v);
    }
    return corners.length
      ? { lo: Math.min(...corners), hi: Math.max(...corners) }
      : { lo: 0, hi: 1 };
  })();
  const barOutputPct =
    outputExtremes.hi - outputExtremes.lo < 1e-9
      ? 50
      : Math.max(
          3,
          Math.min(
            100,
            Math.round(
              ((computedResult - outputExtremes.lo) / (outputExtremes.hi - outputExtremes.lo)) * 100
            )
          )
        );

  const hasDirectDragKey = spec.sliders.some((s) => s.key === 'x' || s.key === 't');

  const handleSvgPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const mousePixelX = e.clientX - rect.left;
    const normX = (mousePixelX / rect.width) * width;
    if (normX >= padL && normX <= padL + plotW) {
      const frac = (normX - padL) / plotW;
      const dataX = Number((xMin + frac * (xMax - xMin)).toFixed(2));
      setHoverX(dataX);
      if (e.buttons === 1) {
        if (spec.sliders.some((s) => s.key === 'x')) {
          setValues((prev) => ({ ...prev, x: dataX }));
        } else if (spec.sliders.some((s) => s.key === 't')) {
          setValues((prev) => ({ ...prev, t: dataX }));
        }
      }
    } else {
      setHoverX(null);
    }
  };

  return (
    <div className="border-2 border-ink shadow-lift bg-sheet">
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-ink text-booklet flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Sliders className="w-3.5 h-3.5" />
          </span>
          <span className="font-mono-code text-xs font-bold tracking-wider">
            <MathText text={spec.title || 'Interactive playground'} />
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* View mode toggle between Curve and Bar Comparison */}
          <div className="inline-flex items-center border border-sheet/20 bg-ink-raised p-0.5">
            <button
              type="button"
              onClick={() => setActiveVisualMode('function_curve')}
              aria-pressed={activeVisualMode === 'function_curve'}
              className={`min-h-6 px-2 py-0.5 font-mono-code text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                activeVisualMode === 'function_curve'
                  ? 'bg-magenta text-sheet shadow-press'
                  : 'text-border hover:text-sheet'
              }`}
            >
              <TrendingUp className="w-3 h-3" aria-hidden />
              <span>Curve</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveVisualMode('bar_comparison')}
              aria-pressed={activeVisualMode === 'bar_comparison'}
              className={`min-h-6 px-2 py-0.5 font-mono-code text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                activeVisualMode === 'bar_comparison'
                  ? 'bg-magenta text-sheet shadow-press'
                  : 'text-border hover:text-sheet'
              }`}
            >
              <BarChart3 className="w-3 h-3" aria-hidden />
              <span>Bars</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setValues(buildDefaultMap());
              setHoverX(null);
            }}
            className="min-h-6 px-2.5 py-1 bg-pencil hover:bg-muted border border-sheet/25 shadow-tack text-sheet font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3 h-3" aria-hidden />
            Reset sliders
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* KaTeX Parsed Description */}
        <div className="text-xs text-pencil leading-relaxed border-l-2 border-magenta pl-3 py-0.5">
          <MathText text={spec.description} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left: Parameter Sliders */}
          <div className="lg:col-span-5 flex flex-col justify-between space-y-3 bg-booklet p-3.5 border border-hairline">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-hairline pb-1.5">
                <span className="font-mono-code text-xs font-bold text-ink uppercase tracking-wider">
                  Controls
                </span>
              </div>

              {spec.sliders.map((slider) => {
                const currentVal = values[slider.key] ?? slider.defaultValue;
                return (
                  <div key={slider.key} className="space-y-1.5 bg-sheet p-2.5 border border-panel">
                    <div className="flex items-center justify-between font-mono-code text-xs">
                      <label
                        htmlFor={`playground-slider-${slider.key}`}
                        className="font-bold text-ink"
                      >
                        {slider.label.replace(/\bParaneter\b/gi, 'Parameter')}
                      </label>
                      <span className="px-2 py-0.5 bg-magenta-tint border border-magenta text-magenta font-bold tabular-nums">
                        {currentVal}
                        {slider.unit ? ` ${slider.unit}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Decrement ${slider.label}`}
                        onClick={() => {
                          const next = Math.max(
                            slider.min,
                            Number((currentVal - slider.step).toFixed(4))
                          );
                          setValues((prev) => ({ ...prev, [slider.key]: next }));
                        }}
                        className="min-h-7 min-w-7 inline-flex items-center justify-center border border-hairline hover:bg-booklet cursor-pointer text-ink"
                      >
                        <Minus className="w-3 h-3" aria-hidden />
                      </button>

                      <input
                        id={`playground-slider-${slider.key}`}
                        type="range"
                        min={slider.min}
                        max={slider.max}
                        step={slider.step}
                        value={currentVal}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setValues((prev) => ({ ...prev, [slider.key]: next }));
                        }}
                        className="flex-1 accent-magenta cursor-pointer"
                      />

                      <button
                        type="button"
                        aria-label={`Increment ${slider.label}`}
                        onClick={() => {
                          const next = Math.min(
                            slider.max,
                            Number((currentVal + slider.step).toFixed(4))
                          );
                          setValues((prev) => ({ ...prev, [slider.key]: next }));
                        }}
                        className="min-h-7 min-w-7 inline-flex items-center justify-center border border-hairline hover:bg-booklet cursor-pointer text-ink"
                      >
                        <Plus className="w-3 h-3" aria-hidden />
                      </button>
                    </div>

                    <div className="flex justify-between font-mono-code text-xs text-muted tabular-nums">
                      <span>min: {slider.min}</span>
                      <span>max: {slider.max}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Computed Output Card */}
            <div className="pt-3 border-t border-hairline space-y-1.5">
              <div className="flex items-center justify-between font-mono-code">
                <span className="text-xs font-bold text-pencil">{spec.outputLabel}:</span>
                <span className="text-sm font-bold px-3 py-1 bg-magenta-tint border border-magenta text-magenta tabular-nums">
                  {formattedResult} {spec.outputUnit || ''}
                </span>
              </div>
              {computedResult !== null && Number.isFinite(computedResult) && (
                <div className="font-mono-code text-xs text-muted bg-sheet px-2 py-1 border border-panel flex items-center justify-between gap-2">
                  <span>Critical value</span>
                  <span className="font-bold text-amber">x* = {formattedResult}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: High-Resolution Live Visual Canvas */}
          <div className="lg:col-span-7 flex flex-col items-center justify-center space-y-2">
            {activeVisualMode === 'function_curve' ? (
              <div className="w-full relative">
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${width} ${height}`}
                  className="w-full h-auto bg-sheet border border-ink cursor-crosshair select-none"
                  role="img"
                  aria-label="Interactive simulation curve"
                  onPointerMove={handleSvgPointer}
                  onPointerDown={handleSvgPointer}
                  onPointerLeave={() => setHoverX(null)}
                  style={{ touchAction: 'pan-y' }}
                >
                  {/* Background Grid */}
                  {[0.25, 0.5, 0.75].map((f) => (
                    <React.Fragment key={f}>
                      <line
                        x1={padL}
                        y1={padT + plotH * f}
                        x2={padL + plotW}
                        y2={padT + plotH * f}
                        className="stroke-panel"
                        strokeDasharray="3 3"
                      />
                      <line
                        x1={padL + plotW * f}
                        y1={padT}
                        x2={padL + plotW * f}
                        y2={padT + plotH}
                        className="stroke-panel"
                        strokeDasharray="3 3"
                      />
                    </React.Fragment>
                  ))}

                  {/* Zero Reference Line (y = 0) */}
                  {zeroY !== null && (
                    <line
                      x1={padL}
                      y1={zeroY}
                      x2={padL + plotW}
                      y2={zeroY}
                      className="stroke-ink"
                      strokeWidth={1.5}
                    />
                  )}

                  {/* Y-Axis */}
                  <line
                    x1={zeroX}
                    y1={padT}
                    x2={zeroX}
                    y2={padT + plotH}
                    className="stroke-ink"
                    strokeWidth={1.5}
                  />

                  {/* Live Curve Segments */}
                  {polylineSegments.map((pts, idx) => (
                    <polyline
                      key={idx}
                      fill="none"
                      className="stroke-magenta"
                      strokeWidth={2.5}
                      points={pts}
                    />
                  ))}

                  {/* Critical Point / Solution Marker */}
                  {Number.isFinite(activeX) && Number.isFinite(activeY) && (
                    <g>
                      <line
                        x1={toSvgX(activeX)}
                        y1={zeroY !== null ? zeroY : padT + plotH}
                        x2={toSvgX(activeX)}
                        y2={toSvgY(activeY)}
                        className="stroke-amber"
                        strokeDasharray="3 2"
                        strokeWidth={1.2}
                      />
                      <circle
                        cx={toSvgX(activeX)}
                        cy={toSvgY(activeY)}
                        r={5}
                        className="fill-amber stroke-sheet"
                        strokeWidth={1.5}
                      />
                      <text
                        x={Math.min(toSvgX(activeX) + 8, width - 120)}
                        y={Math.max(toSvgY(activeY) - 8, padT + 12)}
                        className="fill-ink"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight="700"
                      >
                        Output = {formattedResult}
                      </text>
                    </g>
                  )}

                  {/* Interactive Hover Crosshair */}
                  {hoverX !== null && hoverY !== null && Number.isFinite(hoverY) && (
                    <g>
                      <line
                        x1={toSvgX(hoverX)}
                        y1={padT}
                        x2={toSvgX(hoverX)}
                        y2={padT + plotH}
                        className="stroke-pencil"
                        strokeDasharray="2 2"
                        strokeWidth={1}
                      />
                      {/* Pencil-ink tokens instead of an off-palette teal hex. */}
                      <circle
                        cx={toSvgX(hoverX)}
                        cy={toSvgY(hoverY)}
                        r={4}
                        className="fill-pencil stroke-sheet"
                        strokeWidth={1.5}
                      />
                    </g>
                  )}

                  {/* Axis Value Labels */}
                  <text
                    x={padL - 6}
                    y={padT + 8}
                    textAnchor="end"
                    className="fill-muted"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtAxis(rawYMax)}
                  </text>
                  <text
                    x={padL - 6}
                    y={padT + plotH}
                    textAnchor="end"
                    className="fill-muted"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtAxis(rawYMin)}
                  </text>
                  <text
                    x={padL}
                    y={height - 10}
                    className="fill-muted"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtAxis(xMin)}
                  </text>
                  <text
                    x={padL + plotW}
                    y={height - 10}
                    textAnchor="end"
                    className="fill-muted"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    x = {fmtAxis(xMax)}
                  </text>
                </svg>

                {/* Hover Live Coordinates Badge */}
                {hoverX !== null && hoverY !== null && Number.isFinite(hoverY) && (
                  <div className="absolute top-2 right-2 bg-ink text-sheet px-2 py-0.5 font-mono-code text-xs font-bold border border-sheet/20 tabular-nums pointer-events-none">
                    x: {hoverX.toFixed(2)} | y: {hoverY.toFixed(2)}
                  </div>
                )}
              </div>
            ) : (
              /* Bar Comparison Mode View */
              <div className="w-full h-full min-h-[210px] p-3.5 bg-sheet border border-ink flex flex-col justify-between space-y-3">
                <div className="flex items-center justify-between border-b border-panel pb-1.5 font-mono-code text-xs text-muted">
                  <span className="font-bold text-ink flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-magenta" />
                    Comparative Parameter Impact
                  </span>
                  <span className="text-xs text-muted">Values vs max</span>
                </div>

                <div className="space-y-2.5 py-1">
                  {spec.sliders.map((s) => {
                    const val = values[s.key] ?? s.defaultValue;
                    const range = Math.max(s.max - s.min, 1);
                    const pct = Math.max(
                      0,
                      Math.min(100, Math.round(((val - s.min) / range) * 100))
                    );
                    return (
                      <div key={s.key} className="space-y-1">
                        <div className="flex items-center justify-between font-mono-code text-xs">
                          <span className="text-pencil">
                            {s.label} ({s.key})
                          </span>
                          <span className="font-bold text-ink tabular-nums">
                            {val} {s.unit || ''}
                          </span>
                        </div>
                        <div className="w-full h-3 bg-booklet border border-hairline overflow-hidden">
                          <div
                            className="h-full bg-pencil transition-[width] duration-150 motion-reduce:transition-none"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {/* Output Result Bar */}
                  <div className="pt-2 border-t border-panel space-y-1">
                    <div className="flex items-center justify-between font-mono-code text-xs">
                      <span className="font-bold text-magenta">{spec.outputLabel} (Output)</span>
                      <span className="font-bold text-magenta tabular-nums">
                        {formattedResult} {spec.outputUnit || ''}
                      </span>
                    </div>
                    <div className="w-full h-4 bg-magenta-tint border border-magenta overflow-hidden">
                      <div
                        className="h-full bg-magenta transition-[width] duration-150"
                        style={{
                          width: `${barOutputPct}%`
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="text-xs font-mono-code text-muted text-right [overflow-wrap:anywhere]">
                  Formula: {spec.outputFormula}
                </div>
              </div>
            )}

            {/* Bottom Curve Indicator & Tip */}
            <div className="w-full flex flex-wrap items-center justify-between gap-1 font-mono-code text-xs px-1 text-muted">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="w-3 h-0.5 bg-magenta inline-block shrink-0" aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  f(x) = {formatMathForSvg(graphExpr)}
                </span>
              </span>
              {/* Touch has no hover: say "tap" there. */}
              <span className="inline-flex items-center gap-1 text-xs text-muted">
                <Crosshair className="w-3 h-3 text-pencil" aria-hidden />
                <span className="pointer-coarse:hidden">
                  {hasDirectDragKey
                    ? 'Hover to read values • Drag the graph to change x'
                    : 'Hover over the graph to read values'}
                </span>
                <span className="hidden pointer-coarse:inline">
                  {hasDirectDragKey
                    ? 'Tap to read values • Drag the graph to change x'
                    : 'Tap the graph to read values'}
                </span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
