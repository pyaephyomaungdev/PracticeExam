import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  Rotate3d
} from 'lucide-react';
import type { FlashcardItem } from '../../worker/tools/studyForge';
import { ChatMarkdown } from './ChatMarkdown';
import { countFillBlanks, splitFillBlankPrompt } from '../lib/answerMatching';
import { ScrollArea } from '@/components/ui/scroll-area';
import { downloadTextFile } from '../lib/download';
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
    downloadTextFile(
      `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'flashcards'}-anki.tsv`,
      tsv,
      'text/tab-separated-values;charset=utf-8'
    );
  };

  return (
    <div className="border-2 border-ink shadow-tack-3 bg-white">
      <div className="px-2.5 py-1.5 bg-panel border-b border-ink flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-caption font-bold text-ink">
          <Layers className="w-3 h-3 text-magenta" /> {title} ({cards.length})
        </span>
        <div className="flex items-center gap-1.5">
          {bankId && (
            <button
              type="button"
              onClick={handleSaveToDeck}
              disabled={savedToDeck}
              title={
                savedToDeck
                  ? 'Saved to your Study flashcard deck'
                  : 'Save these cards to your Study flashcard deck'
              }
              className={`h-6 px-2 border border-ink font-mono-code text-caption font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                savedToDeck
                  ? 'bg-emerald-tint text-emerald border-emerald cursor-default'
                  : 'bg-white text-ink hover:bg-magenta-tint'
              }`}
            >
              {savedToDeck ? (
                <>
                  <Check className="w-3 h-3" /> Saved to deck
                </>
              ) : (
                <>
                  <BookmarkPlus className="w-3 h-3 text-magenta" /> Save to deck
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportAnki}
            title="Export these flashcards as an Anki (.tsv) deck"
            className="h-6 px-2 bg-white hover:bg-booklet border border-ink font-mono-code text-caption font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Download className="w-3 h-3" /> Anki (.tsv)
          </button>
          <span className="font-mono-code text-caption text-muted tabular-nums pl-1">
            {index + 1} / {cards.length}
          </span>
        </div>
      </div>

      <div className="p-2.5">
        <div className="[perspective:1200px]">
          {/* The visible face is the accessible name (the hidden face is aria-hidden); an
              aria-label here used to replace the card text entirely for screen readers. */}
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            aria-pressed={flipped}
            className="relative block w-full h-[180px] cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
          >
            <span className="sr-only">
              {flipped ? 'Answer side. Press to show the prompt. ' : 'Prompt side. Press to flip. '}
            </span>
            <div
              className="absolute inset-0 bg-white border border-ink p-3 flex flex-col [backface-visibility:hidden]"
              aria-hidden={flipped}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="font-mono-code text-caption font-bold text-muted">
                  {current.topic ? current.topic.toUpperCase() : 'PROMPT'}
                </span>
                <Rotate3d className="w-3 h-3 text-magenta" />
              </div>
              <ScrollArea className="flex-1 min-h-0 pr-1">
                <div className="text-xs leading-relaxed text-ink">
                  {/* Fill-blank fronts render real gaps (the exam's own splitter) instead of
                  the raw authored [[blank]] markers — the SM-2 review flow got this fix in
                  round 7; this chat-deck renderer had the same defect (mobile sweep find). */}
                  {countFillBlanks(current.front) > 0 ? (
                    splitFillBlankPrompt(current.front).map((part, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && (
                          <span
                            className="inline-block w-16 border-b-2 border-ink align-baseline mx-0.5"
                            aria-label="blank"
                          />
                        )}
                        {part ? <ChatMarkdown text={part} compact /> : null}
                      </React.Fragment>
                    ))
                  ) : (
                    <ChatMarkdown text={current.front} compact />
                  )}
                </div>
              </ScrollArea>
              <div className="pt-1.5 border-t border-panel font-mono-code text-caption text-muted">
                Tap to flip
              </div>
            </div>

            <div
              className="absolute inset-0 bg-emerald-tint border border-emerald p-3 flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)]"
              aria-hidden={!flipped}
            >
              <span className="font-mono-code text-caption font-bold text-emerald mb-1.5">
                ANSWER
              </span>
              <ScrollArea className="flex-1 min-h-0 pr-1">
                <div className="text-xs leading-relaxed text-ink">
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
              className="h-8 px-2 bg-white border border-ink shadow-tack hover:bg-booklet font-mono-code text-caption font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              aria-label="Next card"
              className="h-8 px-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack font-mono-code text-caption font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
