import React from 'react';
import { Brain, Timer } from 'lucide-react';
import type { ExamStrategySpec, MemoryAidSpec } from '../db/database';
import { MathText } from '../components/MathText';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** AI output is untrusted: keep only well-formed fields, or return undefined when nothing usable. */
export function cleanMemoryAid(spec: unknown): MemoryAidSpec | undefined {
  const s = spec as Partial<MemoryAidSpec> | null | undefined;
  const mnemonic = str(s?.mnemonic).slice(0, 300);
  if (!mnemonic) return undefined;
  return { mnemonic, keyIdea: str(s?.keyIdea).slice(0, 400) };
}

export function cleanExamStrategy(spec: unknown): ExamStrategySpec | undefined {
  const s = spec as Partial<ExamStrategySpec> | null | undefined;
  const shortcut = str(s?.shortcut).slice(0, 400);
  const seconds = Math.round(Number(s?.targetSeconds));
  if (!shortcut && !Number.isFinite(seconds)) return undefined;
  const skipIf = str(s?.skipIf).slice(0, 300);
  return {
    targetSeconds: Number.isFinite(seconds) ? Math.min(Math.max(seconds, 10), 1800) : 0,
    shortcut,
    ...(skipIf ? { skipIf } : {})
  };
}

export const MemoryAidCard: React.FC<{ spec: MemoryAidSpec }> = ({ spec }) => {
  const clean = cleanMemoryAid(spec);
  if (!clean) return null;
  return (
    <div className="p-3.5 bg-magenta-tint border-2 border-magenta shadow-[3px_3px_0px_#BE185D] space-y-1.5">
      <div className="flex items-center gap-1.5 text-magenta">
        <Brain className="w-4 h-4 shrink-0" />
        <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
          Memory Hook
        </span>
      </div>
      <div className="text-sm font-bold text-ink">
        <MathText text={clean.mnemonic} />
      </div>
      {clean.keyIdea && (
        <div className="text-xs text-muted">
          <MathText text={clean.keyIdea} />
        </div>
      )}
    </div>
  );
};

export const ExamStrategyCard: React.FC<{ spec: ExamStrategySpec }> = ({ spec }) => {
  const clean = cleanExamStrategy(spec);
  if (!clean) return null;
  const mins = Math.floor(clean.targetSeconds / 60);
  const secs = clean.targetSeconds % 60;
  const time = mins > 0 ? `${mins}m${secs ? ` ${secs}s` : ''}` : `${secs}s`;
  return (
    <div className="p-3.5 bg-amber-tint border-2 border-amber shadow-[3px_3px_0px_#B45309] space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-amber">
        <span className="flex items-center gap-1.5">
          <Timer className="w-4 h-4 shrink-0" />
          <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
            Exam Strategy
          </span>
        </span>
        {clean.targetSeconds > 0 && (
          <span className="font-mono-code text-caption px-1.5 py-0.5 bg-sheet border border-amber font-bold">
            TARGET {time}
          </span>
        )}
      </div>
      {clean.shortcut && (
        <div className="text-xs text-ink">
          <b>Shortcut:</b> <MathText text={clean.shortcut} />
        </div>
      )}
      {clean.skipIf && (
        <div className="text-xs text-muted">
          <b>Skip if:</b> <MathText text={clean.skipIf} />
        </div>
      )}
    </div>
  );
};
