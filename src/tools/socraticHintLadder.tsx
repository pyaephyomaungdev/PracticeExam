import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronUp, Sparkles, Key, Compass } from 'lucide-react';
import type { SocraticHintsSpec } from '../db/database';
import { MathText } from '../components/MathText';
import { sanitizeAcademicBurmeseTone } from './eli5Intuition';

interface SocraticHintLadderCardProps {
  hints: SocraticHintsSpec;
}

export const SocraticHintLadderCard: React.FC<SocraticHintLadderCardProps> = ({ hints }) => {
  // Revealed levels: 0 = none, 1 = nudge, 2 = concept clue, 3 = blueprint
  const [unlockedLevel, setUnlockedLevel] = useState<number>(1);
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const cleanNudge = sanitizeAcademicBurmeseTone(hints.nudge);
  const cleanClue = sanitizeAcademicBurmeseTone(hints.conceptClue);
  const cleanBlueprint = sanitizeAcademicBurmeseTone(hints.derivationBlueprint);

  if (!cleanNudge && !cleanClue && !cleanBlueprint) {
    return null;
  }

  return (
    <div className="border-2 border-magenta shadow-tack-3-magenta bg-magenta-tint p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          className="flex items-center gap-2 text-left cursor-pointer group"
        >
          <div className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0">
            <HelpCircle className="w-4 h-4" aria-hidden />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono-code text-xs font-bold text-magenta-deep uppercase tracking-wide group-hover:underline">
                Socratic Hint Ladder
              </span>
              <span className="font-mono-code text-xs px-1.5 py-0.5 bg-sheet border border-magenta text-magenta-deep font-bold">
                {isOpen ? `Hint ${Math.min(unlockedLevel, 3)} of 3 shown` : 'Show hints'}
              </span>
            </div>
            <p className="text-xs text-magenta-deep">
              Solve independently first. Reveal hints progressively instead of jumping to the
              answer.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="min-h-7 min-w-7 inline-flex items-center justify-center p-1 text-magenta-deep hover:bg-magenta-tint transition-colors cursor-pointer"
          aria-label={isOpen ? 'Collapse hints' : 'Expand hints'}
          aria-expanded={isOpen}
        >
          {isOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>
      </div>

      {isOpen && (
        <div className="space-y-3 pt-2 border-t border-magenta/30">
          {/* Level 1: Gentle Nudge */}
          {cleanNudge && (
            <div className="p-3 bg-sheet border border-magenta/40 space-y-1">
              <div className="flex items-center gap-1.5 text-magenta-deep font-mono-code text-xs font-bold">
                <Compass className="w-3.5 h-3.5" />
                <span>Level 1: Gentle Nudge</span>
              </div>
              <div className="text-sm text-ink leading-relaxed pl-5">
                <MathText text={cleanNudge} />
              </div>
            </div>
          )}

          {/* Level 2: Concept Clue & Governing Equation */}
          {cleanClue &&
            (unlockedLevel >= 2 ? (
              <div className="p-3 bg-sheet border border-magenta/40 space-y-1">
                <div className="flex items-center gap-1.5 text-magenta-deep font-mono-code text-xs font-bold">
                  <Key className="w-3.5 h-3.5 text-magenta" />
                  <span>Level 2: Key Concept & Formula Clue</span>
                </div>
                <div className="text-sm text-ink leading-relaxed pl-5">
                  <MathText text={cleanClue} />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setUnlockedLevel(2)}
                className="w-full py-2 px-3 border border-dashed border-magenta bg-magenta-tint/40 text-magenta-deep hover:bg-magenta-tint font-mono-code text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Key className="w-3.5 h-3.5" />
                <span>Unlock Level 2: Key Concept Clue</span>
              </button>
            ))}

          {/* Level 3: Derivation Blueprint */}
          {cleanBlueprint &&
            (unlockedLevel >= 3 ? (
              <div className="p-3 bg-sheet border border-magenta/40 space-y-1">
                <div className="flex items-center gap-1.5 text-magenta-deep font-mono-code text-xs font-bold">
                  <Sparkles className="w-3.5 h-3.5 text-magenta" />
                  <span>Level 3: Solution Derivation Blueprint</span>
                </div>
                <div className="text-sm text-ink leading-relaxed pl-5">
                  <MathText text={cleanBlueprint} />
                </div>
              </div>
            ) : unlockedLevel >= 2 ? (
              <button
                type="button"
                onClick={() => setUnlockedLevel(3)}
                className="w-full py-2 px-3 border border-dashed border-magenta bg-magenta-tint/40 text-magenta-deep hover:bg-magenta-tint font-mono-code text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Unlock Level 3: Derivation Blueprint</span>
              </button>
            ) : null)}
        </div>
      )}
    </div>
  );
};
