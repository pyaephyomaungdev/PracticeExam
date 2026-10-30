import React from 'react';
import { Lightbulb, AlertTriangle } from 'lucide-react';
import type { Eli5IntuitionSpec } from '../db/database';
import { MathText } from '../components/MathText';

interface Eli5IntuitionCardProps {
  spec: Eli5IntuitionSpec;
}

export const Eli5IntuitionCard: React.FC<Eli5IntuitionCardProps> = ({
  spec
}) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
      {/* Real-World Beginner Analogy Card */}
      <div className="md:col-span-7 p-4 bg-[#FFFBEB] border border-[#B45309] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Lightbulb className="w-4 h-4 text-[#B45309] shrink-0" />
            <span className="font-mono-code text-xs font-bold text-[#B45309]">
              {spec.analogyTitle || 'ZERO-TO-HERO REAL-WORLD INTUITION'}
            </span>
          </div>
          <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-white border border-[#B45309] text-[#B45309] font-bold">
            BEGINNER FRIENDLY
          </span>
        </div>

        <p className="text-sm text-[#18181B] leading-relaxed">
          <MathText text={spec.analogyBody} />
        </p>

        {spec.mentalModel && (
          <div className="pt-2 border-t border-[#B45309]/30 font-mono-code text-xs text-[#18181B]">
            <strong className="text-[#B45309]">Mental Shortcut:</strong>{' '}
            <MathText text={spec.mentalModel} />
          </div>
        )}
      </div>

      {/* Common Exam Trap Alert Box */}
      <div className="md:col-span-5 p-4 bg-[#FEF2F2] border border-[#B91C1C] space-y-2 flex flex-col justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-[#B91C1C] shrink-0" />
            <span className="font-mono-code text-xs font-bold text-[#B91C1C]">
              COMMON EXAM TRAP ALERT
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#18181B] leading-relaxed">
            <MathText text={spec.commonTrap} />
          </p>
        </div>
        <div className="font-mono-code text-[10px] text-[#B91C1C] font-bold pt-1">
          ✓ DOUBLE-CHECK UNITS & SIGN CONVENTIONS BEFORE SUBMITTING
        </div>
      </div>
    </div>
  );
};
