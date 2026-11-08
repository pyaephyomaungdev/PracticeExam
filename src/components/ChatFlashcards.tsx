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
import { scriptAttrs } from '../lib/lang';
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
        <span className="inline-flex items-center gap-1.5 font-mono-code text-xs font-bold text-ink">
          <Layers className="w-3 h-3 text-magenta" aria-hidden /> {title} ({cards.length})
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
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
              className={`min-h-6 px-2 border font-mono-code text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                savedToDeck
                  ? 'bg-booklet text-ink border-hairline cursor-default'
                  : 'bg-white text-ink border-ink hover:bg-magenta-tint cursor-pointer'
              }`}
            >
              {savedToDeck ? (
                <>
                  <Check className="w-3 h-3" aria-hidden /> Saved to your deck
                </>
              ) : (
                <>
                  <BookmarkPlus className="w-3 h-3 text-magenta" aria-hidden /> Save to deck
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportAnki}
            title="Export these flashcards as an Anki (.tsv) deck"
            className="min-h-6 px-2 bg-white hover:bg-booklet border border-ink font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Download className="w-3 h-3" aria-hidden /> Anki (.tsv)
          </button>
          <span className="font-mono-code text-xs text-muted tabular-nums pl-1">
            {index + 1} / {cards.length}
          </span>
        </div>
      </div>

      <div className="p-2.5">
        <div className="[perspective:1200px]">
          {/* The visible face is the accessible name (the hidden face is aria-hidden); an
              aria-label here used to replace the card text entirely for screen readers.
              Both faces share one grid cell, so the card is as tall as its longer face — the
              fixed 180px box made long or Myanmar answers scroll inside a tiny window. */}
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            aria-pressed={flipped}
            className="relative grid w-full cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
          >
            <span className="sr-only">
              {flipped
                ? 'Answer side. Press to show the question. '
                : 'Question side. Press to see the answer. '}
            </span>
            <div
              className="[grid-area:1/1] min-h-[160px] bg-white border border-ink p-3 flex flex-col [backface-visibility:hidden]"
              aria-hidden={flipped}
            >
              <div className="flex items-start justify-between gap-2 mb-1.5">
                <span
                  {...scriptAttrs(current.topic)}
                  className="min-w-0 break-words font-mono-code text-xs font-bold text-muted"
                >
                  {current.topic || 'Question'}
                </span>
                <Rotate3d className="w-3.5 h-3.5 shrink-0 text-magenta" aria-hidden />
              </div>
              <div className="flex-1">
                <div className="text-xs leading-relaxed text-ink break-words">
                  {/* Fill-blank fronts render real gaps (the exam's own splitter) instead of
                  the raw authored [[blank]] markers — the SM-2 review flow got this fix in
                  round 7; this chat-deck renderer had the same defect (mobile sweep find). */}
                  {countFillBlanks(current.front) > 0 ? (
                    splitFillBlankPrompt(current.front).map((part, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && (
                          <span className="inline-block w-16 border-b-2 border-ink align-baseline mx-0.5">
                            <span className="sr-only">blank</span>
                          </span>
                        )}
                        {part ? <ChatMarkdown text={part} compact /> : null}
                      </React.Fragment>
                    ))
                  ) : (
                    <ChatMarkdown text={current.front} compact />
                  )}
                </div>
              </div>
              <div className="pt-1.5 mt-1.5 border-t border-panel text-xs text-muted">
                <span className="pointer-coarse:hidden">Click the card to see the answer</span>
                <span className="hidden pointer-coarse:inline">Tap the card to see the answer</span>
              </div>
            </div>

            <div
              className="[grid-area:1/1] min-h-[160px] bg-emerald-tint border border-emerald p-3 flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)]"
              aria-hidden={!flipped}
            >
              <span className="font-mono-code text-xs font-bold text-emerald mb-1.5">Answer</span>
              <div className="flex-1">
                <div className="text-xs leading-relaxed text-ink break-words">
                  <ChatMarkdown text={current.back} compact />
                </div>
              </div>
            </div>
          </button>
        </div>

        {/* Visible text is part of each name ("Previous card" read "Back" on screen, which
            failed label-in-name). Next is secondary: the reply has its own primary action. */}
        {cards.length > 1 && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goTo(index - 1)}
              aria-label="Previous card"
              className="h-8 px-2 bg-white border border-ink shadow-tack hover:bg-booklet font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden /> Previous
            </button>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              aria-label="Next card"
              className="h-8 px-2 bg-white border border-ink shadow-tack hover:bg-magenta-tint font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              Next <ChevronRight className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
