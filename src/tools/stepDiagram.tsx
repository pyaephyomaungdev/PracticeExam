import React, { Suspense, lazy, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, RotateCcw } from 'lucide-react';
import type { StepDiagramSpec } from '../db/database';
import { MathText } from '../components/MathText';

/**
 * Card wrapper around the React Flow step canvas.
 *
 * The canvas itself (`stepFlowCanvas.tsx`, which pulls in @xyflow/react) is lazy-loaded on
 * first render — chat messages stream constantly, so the widget must cost nothing until it
 * actually appears.
 */

const StepFlowCanvas = lazy(() => import('./stepFlowCanvas'));

const CanvasFallback: React.FC = () => (
  <div className="h-[320px] sm:h-[380px] bg-white border border-[#D4D4D8] flex items-center justify-center">
    <span className="font-mono-code text-xs text-[#52525B]">Loading canvas…</span>
  </div>
);

export const StepDiagramCard: React.FC<{ spec: StepDiagramSpec }> = ({ spec }) => {
  // Sequential mode starts with only the first step on the board; graph mode shows all.
  const [revealed, setRevealed] = useState(1);
  const revealedCount = spec.mode === 'graph' ? spec.steps.length : Math.min(revealed, spec.steps.length);

  return (
    <figure className="p-3.5 bg-[#F4F4F6] border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="text-xs font-bold text-[#18181B] inline-flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="font-mono-code uppercase tracking-wider text-xs text-[#52525B]">
            {spec.mode === 'graph' ? 'DIAGRAM:' : 'WALKTHROUGH:'}
          </span>
          <MathText text={spec.title} />
        </figcaption>
        <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-white border border-[#D4D4D8] text-[#B45309] font-bold shrink-0">
          {spec.steps.length} STEP{spec.steps.length === 1 ? '' : 'S'}
        </span>
      </div>

      <Suspense fallback={<CanvasFallback />}>
        <StepFlowCanvas spec={spec} revealedCount={revealedCount} />
      </Suspense>

      {spec.mode === 'sequential' && (
        <div className="flex flex-wrap items-center gap-2">
          {revealedCount < spec.steps.length ? (
            <button
              type="button"
              onClick={() => setRevealed((n) => Math.min(n + 1, spec.steps.length))}
              className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              Reveal step {revealedCount + 1} of {spec.steps.length}
            </button>
          ) : (
            <span className="font-mono-code text-xs font-bold text-[#15803D] inline-flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5" /> Full walkthrough revealed
            </span>
          )}
          <button
            type="button"
            onClick={() => setRevealed(spec.steps.length)}
            className="px-2.5 py-1.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#FDF2F8] inline-flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <ChevronRight className="w-3.5 h-3.5" /> Reveal all
          </button>
          <button
            type="button"
            onClick={() => setRevealed(1)}
            aria-label="Restart the walkthrough"
            className="px-2.5 py-1.5 bg-white border border-[#D4D4D8] font-mono-code text-xs font-bold text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-code text-[11px] text-[#52525B]">
            Try each step yourself before revealing the next one.
          </span>
        </div>
      )}
    </figure>
  );
};
