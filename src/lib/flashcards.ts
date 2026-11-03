/**
 * Study material generators that run on the question bank the student already owns.
 *
 * These are separate from the compile-time artefacts in the worker because they are cheap,
 * local-first things a student needs *while* revising:
 *  - Flashcards are derived from existing questions (no AI call, instant, always available).
 *  - A study guide and an important-notes sheet need the model to summarise, but reuse the same
 *    key policy as the other Forge artefacts.
 *
 * The local flashcard builder is a pure function so it can be tested without a browser.
 */

import type { QuestionRecord } from '../db/database';
import { ensureFlashcards, makeFlashcardRecord } from './flashcardSchedule';

export interface LocalFlashcard {
  id: string;
  topic: string;
  front: string;
  back: string;
  /** `answer` = recall the answer; `concept` = recall the reason. */
  kind: 'answer' | 'concept';
  difficulty: string;
}

/**
 * Builds flashcards directly from the bank.
 *
 * Two cards per question where possible: one to recall the answer, one to recall the reasoning
 * (the first derivation step, which is the principle being tested). Nothing is invented — if a
 * question has no usable step, only the answer card is produced.
 */
export function buildLocalFlashcards(questions: QuestionRecord[], limit = 200): LocalFlashcard[] {
  const cards: LocalFlashcard[] = [];

  for (const q of questions) {
    if (!q.questionText || !q.questionText.trim()) continue;
    // Reported or ungradeable items are not good study material.
    if (q.reported) continue;

    const answer = Array.isArray(q.correctAnswer)
      ? q.correctAnswer.join('; ')
      : String(q.correctAnswer ?? '').trim();
    if (!answer) continue;

    const unitSuffix = q.unit ? ` ${q.unit}` : '';
    cards.push({
      id: `${q.id}-answer`,
      topic: q.topic || 'General',
      front: q.questionText,
      back: `${answer}${unitSuffix}`,
      kind: 'answer',
      difficulty: q.difficulty
    });

    const principle = q.steps?.find((s) => s.explanation?.trim());
    if (principle) {
      cards.push({
        id: `${q.id}-concept`,
        topic: q.topic || 'General',
        front: `What principle or first step solves this? — ${truncate(q.questionText, 180)}`,
        back: `${principle.title ? `${principle.title}: ` : ''}${truncate(principle.explanation, 500)}`,
        kind: 'concept',
        difficulty: q.difficulty
      });
    }

    if (cards.length >= limit) break;
  }

  return cards.slice(0, limit);
}

function truncate(text: string, max: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/** Escapes a field for Anki's HTML-rendering TSV, matching tools/ankiExporter.ts. */
function ankiField(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br>')
    .replace(/\t/g, '    ')
    .trim();
}

/** Serialises local flashcards to an Anki-importable TSV (Front / Back / Deck / Tags). */
export function flashcardsToAnkiTsv(
  cards: LocalFlashcard[],
  deckName = 'PracticeExam Study'
): string {
  const lines = ['#separator:tab', '#html:true', '#deck column:3', '#tags column:4'];
  for (const card of cards) {
    const tags = [card.topic.replace(/[^\w.+-]+/g, '_'), card.kind].join(' ');
    lines.push(`${ankiField(card.front)}\t${ankiField(card.back)}\t${deckName}\t${tags}`);
  }
  return lines.join('\n');
}

/** Groups cards by topic so the study screen can show one topic at a time. */
export function groupByTopic(cards: LocalFlashcard[]): Array<{ topic: string; cards: LocalFlashcard[] }> {
  const map = new Map<string, LocalFlashcard[]>();
  for (const card of cards) {
    const list = map.get(card.topic) ?? [];
    list.push(card);
    map.set(card.topic, list);
  }
  return Array.from(map.entries())
    .map(([topic, list]) => ({ topic, cards: list }))
    .sort((a, b) => b.cards.length - a.cards.length);
}

const SAVED_CHAT_FLASHCARDS_PREFIX = 'pe-chat-flashcards:';

/** Loads flashcards that the student saved from Tutor Q chat into this bank's Study deck. */
export function loadSavedChatFlashcards(bankId?: string): LocalFlashcard[] {
  if (!bankId || typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(`${SAVED_CHAT_FLASHCARDS_PREFIX}${bankId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is LocalFlashcard =>
        c &&
        typeof c.id === 'string' &&
        typeof c.front === 'string' &&
        typeof c.back === 'string'
    );
  } catch {
    return [];
  }
}

/** Saves flashcards from a Tutor Q reply into the bank's Study deck (deduplicated by front+back). */
export function saveChatFlashcardsToDeck(
  bankId: string,
  cards: Array<{ front: string; back: string; topic?: string }>
): LocalFlashcard[] {
  if (!bankId || typeof window === 'undefined' || !window.localStorage) return [];
  const existing = loadSavedChatFlashcards(bankId);
  const seen = new Set(existing.map((c) => `${c.front.trim().toLowerCase()}::${c.back.trim().toLowerCase()}`));
  const additions: LocalFlashcard[] = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (!c?.front?.trim() || !c?.back?.trim()) continue;
    const key = `${c.front.trim().toLowerCase()}::${c.back.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push({
      id: `chat-fc-${Date.now()}-${i}`,
      topic: c.topic?.trim() || 'Tutor Q',
      front: c.front.trim(),
      back: c.back.trim(),
      kind: 'concept',
      difficulty: 'Medium'
    });
  }
  const merged = [...additions, ...existing].slice(0, 300);
  try {
    window.localStorage.setItem(`${SAVED_CHAT_FLASHCARDS_PREFIX}${bankId}`, JSON.stringify(merged));
    window.dispatchEvent(
      new CustomEvent('study-chat-flashcards-saved', {
        detail: { bankId, addedCount: additions.length, totalCount: merged.length }
      })
    );
  } catch {
    // Ignore storage quota errors
  }
  // The scheduled deck lives in Dexie: new cards enter the SM-2 queue due immediately.
  void (async () => {
    try {
      await ensureFlashcards(
        additions.map((c) =>
          makeFlashcardRecord({
            bankId,
            front: c.front,
            back: c.back,
            topic: c.topic,
            source: 'chat'
          })
        )
      );
    } catch {
      /* scheduling is advisory */
    }
  })();
  return merged;
}

