import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Layers, Rotate3d } from 'lucide-react';
import type { FlashcardItem } from '../../worker/tools/studyForge';
import { ChatMarkdown } from './ChatMarkdown';
import { ScrollArea } from '@/components/ui/scroll-area';

/**
 * Flashcards embedded in a tutor reply.
 *
 * Uses the same flip-card treatment as Study mode so a card produced mid-conversation behaves
 * exactly like one from the bank — the student does not have to learn two different interactions.
 */
export const ChatFlashcards: React.FC<{ cards: FlashcardItem[]; title?: string }> = ({
  cards,
  title = 'Flashcards'
}) => {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  if (cards.length === 0) return null;

  const current = cards[Math.min(index, cards.length - 1)];

  const goTo = (next: number) => {
    setFlipped(false);
    setIndex((next + cards.length) % cards.length);
  };

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-2.5 py-1.5 bg-[#E4E4E7] border-b border-[#18181B] flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-[10px] font-bold text-[#18181B]">
          <Layers className="w-3 h-3 text-[#BE185D]" /> {title} ({cards.length})
        </span>
        <span className="font-mono-code text-[10px] text-[#52525B] tabular-nums">
          {index + 1} / {cards.length}
        </span>
      </div>

      <div className="p-2.5">
        <div className="[perspective:1200px]">
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            aria-label={flipped ? 'Show the prompt again' : 'Flip to reveal the answer'}
            className="relative block w-full h-[180px] cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
          >
            <div
              className="absolute inset-0 bg-white border border-[#18181B] p-3 flex flex-col [backface-visibility:hidden]"
              aria-hidden={flipped}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="font-mono-code text-[10px] font-bold text-[#52525B]">
                  {current.topic ? current.topic.toUpperCase() : 'PROMPT'}
                </span>
                <Rotate3d className="w-3 h-3 text-[#BE185D]" />
              </div>
              <ScrollArea className="flex-1 min-h-0 pr-1">
                <div className="text-[12px] leading-relaxed text-[#18181B]">
                  <ChatMarkdown text={current.front} compact />
                </div>
              </ScrollArea>
              <div className="pt-1.5 border-t border-[#E4E4E7] font-mono-code text-[10px] text-[#71717A]">
                Tap to flip
              </div>
            </div>

            <div
              className="absolute inset-0 bg-[#F0FDF4] border border-[#15803D] p-3 flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)]"
              aria-hidden={!flipped}
            >
              <span className="font-mono-code text-[10px] font-bold text-[#15803D] mb-1.5">
                ANSWER
              </span>
              <ScrollArea className="flex-1 min-h-0 pr-1">
                <div className="text-[12px] leading-relaxed text-[#18181B]">
                  <ChatMarkdown text={current.back} compact />
                </div>
              </ScrollArea>
            </div>
          </button>
        </div>

        {cards.length > 1 && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goTo(index - 1)}
              aria-label="Previous card"
              className="h-8 px-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#F4F4F6] font-mono-code text-[10px] font-bold text-[#18181B] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              aria-label="Next card"
              className="h-8 px-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-[10px] font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
