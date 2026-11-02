import React, { useState } from 'react';
import { BookmarkPlus, Check, ChevronLeft, ChevronRight, Download, Layers, Rotate3d } from 'lucide-react';
import type { FlashcardItem } from '../../worker/tools/studyForge';
import { ChatMarkdown } from './ChatMarkdown';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  flashcardsToAnkiTsv,
  saveChatFlashcardsToDeck,
  type LocalFlashcard
} from '../lib/flashcards';

/**
 * Flashcards embedded in a tutor reply.
 *
 * Uses the same flip-card treatment as Study mode so a card produced mid-conversation behaves
 * exactly like one from the bank — the student does not have to learn two different interactions.
 */
export const ChatFlashcards: React.FC<{
  cards: FlashcardItem[];
  title?: string;
  bankId?: string;
  bankTitle?: string;
}> = ({ cards, title = 'Flashcards', bankId, bankTitle }) => {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [savedToDeck, setSavedToDeck] = useState(false);

  if (cards.length === 0) return null;

  const current = cards[Math.min(index, cards.length - 1)];

  const goTo = (next: number) => {
    setFlipped(false);
    setIndex((next + cards.length) % cards.length);
  };

  const handleSaveToDeck = () => {
    if (!bankId) return;
    saveChatFlashcardsToDeck(bankId, cards);
    setSavedToDeck(true);
  };

  const handleExportAnki = () => {
    const localCards: LocalFlashcard[] = cards.map((c, i) => ({
      id: `chat-anki-${i}`,
      topic: c.topic || title || 'Tutor Q',
      front: c.front,
      back: c.back,
      kind: 'concept',
      difficulty: 'Medium'
    }));
    const deckName = bankTitle ? `${bankTitle} — ${title}` : `PracticeExam — ${title}`;
    const tsv = flashcardsToAnkiTsv(localCards, deckName);
    const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'flashcards'}-anki.tsv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-2.5 py-1.5 bg-[#E4E4E7] border-b border-[#18181B] flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-[11px] font-bold text-[#18181B]">
          <Layers className="w-3 h-3 text-[#BE185D]" /> {title} ({cards.length})
        </span>
        <div className="flex items-center gap-1.5">
          {bankId && (
            <button
              type="button"
              onClick={handleSaveToDeck}
              disabled={savedToDeck}
              title={savedToDeck ? 'Saved to your Study flashcard deck' : 'Save these cards to your Study flashcard deck'}
              className={`h-6 px-2 border border-[#18181B] font-mono-code text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                savedToDeck
                  ? 'bg-[#F0FDF4] text-[#15803D] border-[#15803D] cursor-default'
                  : 'bg-white text-[#18181B] hover:bg-[#FDF2F8]'
              }`}
            >
              {savedToDeck ? (
                <>
                  <Check className="w-3 h-3" /> Saved to deck
                </>
              ) : (
                <>
                  <BookmarkPlus className="w-3 h-3 text-[#BE185D]" /> Save to deck
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportAnki}
            title="Export these flashcards as an Anki (.tsv) deck"
            className="h-6 px-2 bg-white hover:bg-[#F4F4F6] border border-[#18181B] font-mono-code text-[11px] font-bold text-[#18181B] inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Download className="w-3 h-3" /> Anki (.tsv)
          </button>
          <span className="font-mono-code text-[11px] text-[#52525B] tabular-nums pl-1">
            {index + 1} / {cards.length}
          </span>
        </div>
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
                <span className="font-mono-code text-[11px] font-bold text-[#52525B]">
                  {current.topic ? current.topic.toUpperCase() : 'PROMPT'}
                </span>
                <Rotate3d className="w-3 h-3 text-[#BE185D]" />
              </div>
              <ScrollArea className="flex-1 min-h-0 pr-1">
                <div className="text-[12px] leading-relaxed text-[#18181B]">
                  <ChatMarkdown text={current.front} compact />
                </div>
              </ScrollArea>
              <div className="pt-1.5 border-t border-[#E4E4E7] font-mono-code text-[11px] text-[#71717A]">
                Tap to flip
              </div>
            </div>

            <div
              className="absolute inset-0 bg-[#F0FDF4] border border-[#15803D] p-3 flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)]"
              aria-hidden={!flipped}
            >
              <span className="font-mono-code text-[11px] font-bold text-[#15803D] mb-1.5">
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
              className="h-8 px-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#F4F4F6] font-mono-code text-[11px] font-bold text-[#18181B] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              aria-label="Next card"
              className="h-8 px-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-[11px] font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
