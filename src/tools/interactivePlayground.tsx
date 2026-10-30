import React, { useEffect, useState } from 'react';
import { Sliders, RotateCcw } from 'lucide-react';
import type { InteractivePlaygroundSpec } from '../db/database';
import { evaluateFormula } from '../lib/parametricEngine';

interface InteractivePlaygroundCanvasProps {
  spec: InteractivePlaygroundSpec;
  initialVariables?: Record<string, number>;
}

export const InteractivePlaygroundCanvas: React.FC<
  InteractivePlaygroundCanvasProps
> = ({ spec, initialVariables }) => {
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

  useEffect(() => {
    setValues(buildDefaultMap());
  }, [spec, initialVariables]);

  const computedResult = evaluateFormula(spec.outputFormula, values);
  const formattedResult = Number(computedResult.toFixed(2));

  const graphExpr = spec.graphExpression || spec.outputFormula || 'a * x';
  const width = 460;
  const height = 185;
  const padL = 44;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const samplePoints: Array<{ x: number; y: number }> = [];
  const xMin = 0;
  const xMax = 20;
  for (let i = 0; i <= 50; i++) {
    const xVal = xMin + ((xMax - xMin) * i) / 50;
    const yVal = evaluateFormula(graphExpr, { ...values, x: xVal, t: xVal });
    samplePoints.push({ x: xVal, y: yVal });
  }

  const yValues = samplePoints.map((p) => p.y);
  const rawYMin = Math.min(0, ...yValues);
  const rawYMax = Math.max(10, ...yValues, formattedResult * 1.15);
  const ySpan = Math.max(rawYMax - rawYMin, 1);

  const toSvgX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const toSvgY = (y: number) => padT + plotH - ((y - rawYMin) / ySpan) * plotH;

  const polylineStr = samplePoints
    .map((p) => `${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`)
    .join(' ');

  const activeT =
    values.t !== undefined
      ? Math.max(xMin, Math.min(xMax, values.t))
      : 10;
  const activeY = evaluateFormula(graphExpr, { ...values, x: activeT, t: activeT });

  return (
    <div className="border-2 border-[#18181B] bg-white">
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-[#18181B] text-[#F4F4F6] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#F472B6]" />
          <span className="font-mono-code text-xs font-bold">
            {spec.title || 'GEMINI CANVAS — INTERACTIVE CONCEPT PLAYGROUND'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setValues(buildDefaultMap())}
          className="px-2 py-0.5 bg-[#3F3F46] hover:bg-[#52525B] text-white font-mono-code text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reset Sliders
        </button>
      </div>

      <div className="p-4 space-y-4">
        <p className="text-xs text-[#3F3F46] leading-relaxed">
          {spec.description}
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Left: Parameter Sliders */}
          <div className="lg:col-span-5 space-y-3 bg-[#F4F4F6] p-3.5 border border-[#D4D4D8]">
            {spec.sliders.map((slider) => {
              const currentVal = values[slider.key] ?? slider.defaultValue;
              return (
                <div key={slider.key} className="space-y-1">
                  <div className="flex items-center justify-between font-mono-code text-xs">
                    <label
                      htmlFor={`playground-slider-${slider.key}`}
                      className="font-bold text-[#18181B]"
                    >
                      {slider.label.replace(/\bParaneter\b/gi, 'Parameter')}
                    </label>
                    <span className="px-1.5 py-0.5 bg-white border border-[#18181B] text-[#B45309] font-bold tabular-nums">
                      {currentVal}
                      {slider.unit ? ` ${slider.unit}` : ''}
                    </span>
                  </div>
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
                    className="w-full accent-[#BE185D] cursor-pointer"
                  />
                  <div className="flex justify-between font-mono-code text-[10px] text-[#52525B]">
                    <span>{slider.min}</span>
                    <span>{slider.max}</span>
                  </div>
                </div>
              );
            })}

            {/* Live Computed Formula Box */}
            <div className="pt-2 border-t border-[#D4D4D8] flex items-center justify-between">
              <span className="font-mono-code text-xs font-bold text-[#3F3F46]">
                {spec.outputLabel}:
              </span>
              <span className="font-mono-code text-sm font-bold px-2.5 py-1 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] tabular-nums">
                {formattedResult} {spec.outputUnit || ''}
              </span>
            </div>
          </div>

          {/* Right: 60fps Live Visual Canvas */}
          <div className="lg:col-span-7 flex flex-col items-center">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full h-auto bg-white border border-[#18181B]"
              role="img"
              aria-label="Interactive simulation curve"
            >
              {[0.25, 0.5, 0.75].map((f) => (
                <line
                  key={f}
                  x1={padL}
                  y1={padT + plotH * f}
                  x2={padL + plotW}
                  y2={padT + plotH * f}
                  stroke="#E4E4E7"
                  strokeDasharray="3 3"
                />
              ))}

              {/* Axes */}
              <line
                x1={padL}
                y1={padT + plotH}
                x2={padL + plotW}
                y2={padT + plotH}
                stroke="#18181B"
                strokeWidth="1.5"
              />
              <line
                x1={padL}
                y1={padT}
                x2={padL}
                y2={padT + plotH}
                stroke="#18181B"
                strokeWidth="1.5"
              />

              {/* Live Curve */}
              <polyline
                fill="none"
                stroke="#BE185D"
                strokeWidth="2.5"
                points={polylineStr}
              />

              {/* Active Operating Point */}
              <line
                x1={toSvgX(activeT)}
                y1={padT + plotH}
                x2={toSvgX(activeT)}
                y2={toSvgY(activeY)}
                stroke="#B45309"
                strokeDasharray="3 2"
              />
              <circle
                cx={toSvgX(activeT)}
                cy={toSvgY(activeY)}
                r="5"
                fill="#B45309"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
              <text
                x={Math.min(toSvgX(activeT) + 8, width - 115)}
                y={Math.max(toSvgY(activeY) - 8, padT + 12)}
                fill="#18181B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
              >
                Output = {formattedResult}
              </text>

              <text
                x={padL - 5}
                y={padT + 8}
                textAnchor="end"
                fill="#52525B"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {Math.round(rawYMax)}
              </text>
              <text
                x={padL - 5}
                y={padT + plotH}
                textAnchor="end"
                fill="#52525B"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {Math.round(rawYMin)}
              </text>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};
