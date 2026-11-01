import React, { useMemo } from 'react';
import { Gauge, ArrowRightLeft, ShieldCheck, ShieldAlert, ShieldQuestion } from 'lucide-react';
import type { UnitAnalysisSpec } from '../db/database';
import { MathText } from '../components/MathText';
import { verifyUnitAnalysis } from '../lib/units';

interface UnitDimensionCardProps {
  spec: UnitAnalysisSpec;
}

const VERDICT_STYLE = {
  verified: {
    icon: ShieldCheck,
    label: 'INDEPENDENTLY VERIFIED',
    className: 'bg-[#F0FDF4] border-[#15803D] text-[#15803D]'
  },
  mismatch: {
    icon: ShieldAlert,
    label: 'MISMATCH DETECTED',
    className: 'bg-[#FEF2F2] border-[#B91C1C] text-[#B91C1C]'
  },
  unverifiable: {
    icon: ShieldQuestion,
    label: 'NOT VERIFIED',
    className: 'bg-[#FFFBEB] border-[#B45309] text-[#B45309]'
  }
} as const;

export const UnitDimensionCard: React.FC<UnitDimensionCardProps> = ({ spec }) => {
  // The AI's unit string is re-derived here rather than displayed on trust.
  const check = useMemo(
    () => verifyUnitAnalysis({ dimension: spec.dimension, siUnit: spec.siUnit }),
    [spec.dimension, spec.siUnit]
  );
  const style = VERDICT_STYLE[check.verdict];
  const VerdictIcon = style.icon;
  return (
    <div className="p-3.5 bg-[#F0FDF4] border-2 border-[#15803D] shadow-[3px_3px_0px_#15803D] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[#15803D]">
          <Gauge className="w-4 h-4 shrink-0" />
          <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
            SI Units & Dimensional Analysis
          </span>
        </div>
        <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-white border border-[#15803D] text-[#15803D] font-bold">
          PHYSICS RIGOR
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <div className="p-2.5 bg-white border border-[#BBF7D0] space-y-1">
          <span className="text-[11px] font-bold text-[#15803D] block font-mono-code">
            Physical Dimension
          </span>
          <div className="font-mono-code text-xs text-[#18181B]">
            <MathText text={spec.dimension} />
          </div>
        </div>

        <div className="p-2.5 bg-white border border-[#BBF7D0] space-y-1">
          <span className="text-[11px] font-bold text-[#15803D] block font-mono-code">
            Standard SI Unit
          </span>
          <div className="font-mono-code text-xs text-[#18181B]">
            <MathText text={spec.siUnit} />
          </div>
        </div>
      </div>

      {/* Verification result — computed from the unit string locally, not taken from the model. */}
      <div className={`p-2.5 border ${style.className} space-y-1`}>
        <div className="flex items-center gap-1.5">
          <VerdictIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="font-mono-code text-[10px] font-bold tracking-wider">
            {style.label}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-[#18181B]">{check.message}</p>
        {check.canonicalUnit && (
          <p className="font-mono-code text-[11px] text-[#3F3F46]">
            Computed SI symbol:{' '}
            <strong className="text-[#15803D]">{check.canonicalUnit}</strong>
          </p>
        )}
      </div>

      {spec.conversions && spec.conversions.length > 0 && (
        <div className="pt-2 border-t border-[#BBF7D0] space-y-1.5">
          <div className="flex items-center gap-1 text-[11px] font-mono-code font-bold text-[#15803D]">
            <ArrowRightLeft className="w-3 h-3" />
            <span>Standard Unit Conversions:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {spec.conversions.map((conv, idx) => (
              <span
                key={idx}
                className="font-mono-code text-xs bg-white px-2 py-0.5 border border-[#BBF7D0] text-[#15803D]"
              >
                <MathText text={conv.formula || `${conv.from} → ${conv.to}`} />
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
