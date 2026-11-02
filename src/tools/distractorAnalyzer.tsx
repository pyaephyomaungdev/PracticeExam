import React from 'react';
import { ShieldAlert, AlertCircle } from 'lucide-react';
import type { DistractorItem } from '../db/database';
import { MathText } from '../components/MathText';
import { sanitizeAcademicBurmeseTone } from './eli5Intuition';

interface DistractorAnalysisCardProps {
  items: DistractorItem[];
  correctAnswer?: string | string[];
}

export const DistractorAnalysisCard: React.FC<DistractorAnalysisCardProps> = ({
  items,
  correctAnswer
}) => {
  if (!items || items.length === 0) return null;

  const correctSet = new Set(
    Array.isArray(correctAnswer) ? correctAnswer : correctAnswer ? [String(correctAnswer)] : []
  );

  return (
    <div className="p-4 bg-[#FEF2F2] border-2 border-[#B91C1C] shadow-[3px_3px_0px_#B91C1C] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[#B91C1C]">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
            Distractor & Misconception Breakdown
          </span>
        </div>
        <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-white border border-[#B91C1C] text-[#B91C1C] font-bold">
          WHY WRONG CHOICES ARE TEMPTING
        </span>
      </div>

      <p className="text-xs text-[#7F1D1D] leading-relaxed">
        Examiners design wrong options based on common student calculation mistakes and false assumptions:
      </p>

      <div className="space-y-2 pt-1">
        {items.map((item, idx) => {
          const isCorrect = correctSet.has(item.option);
          if (isCorrect) return null; // Only show traps/distractors

          const cleanExpl = sanitizeAcademicBurmeseTone(item.explanation);
          const cleanMisc = sanitizeAcademicBurmeseTone(item.misconception);

          return (
            <div
              key={idx}
              className="p-3 bg-white border border-[#D4D4D8] space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-mono-code text-xs font-bold text-[#7F1D1D]">
                  Choice: <MathText text={item.option} />
                </span>
                {cleanMisc && (
                  <span className="inline-flex items-center gap-1 font-mono-code text-[11px] text-[#B91C1C] bg-[#FEF2F2] px-1.5 py-0.5 border border-[#D4D4D8] font-bold">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    Trap: {cleanMisc}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[#18181B] leading-relaxed pl-1">
                <MathText text={cleanExpl} />
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
