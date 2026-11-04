import { describe, expect, it } from 'vitest';
import {
  applyFlashcardResult,
  dueFlashcards,
  flashcardId,
  makeFlashcardRecord
} from './flashcardSchedule';
import { DAY_MS, REVIEW_GRADUATION_INTERVAL_DAYS, SM2_INITIAL_EASE } from './reviewQueue';

const NOW = 1_700_000_000_000;

describe('flashcardId', () => {
  it('is deterministic per bank + content and ignores casing/whitespace', () => {
    const a = flashcardId('bank1', 'What is 2+2?', '4');
    const b = flashcardId('bank1', '  what is 2+2?  ', '4');
    const c = flashcardId('bank2', 'What is 2+2?', '4');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('makeFlashcardRecord', () => {
  it('starts due immediately at the initial ease', () => {
    const card = makeFlashcardRecord({
      bankId: 'bank1',
      front: 'Q',
      back: 'A',
      topic: 'Algebra',
      source: 'chat',
      now: NOW
    });
    expect(card.dueAt).toBe(NOW);
    expect(card.ease).toBe(SM2_INITIAL_EASE);
    expect(card.repetitions).toBe(0);
    expect(card.lastResult).toBeNull();
  });
});

describe('applyFlashcardResult', () => {
  it('walks the same SM-2 ladder as questions', () => {
    let card = makeFlashcardRecord({
      bankId: 'b',
      front: 'f',
      back: 'x',
      source: 'chat',
      now: NOW
    });
    card = applyFlashcardResult(card, true, NOW + DAY_MS);
    expect(card.repetitions).toBe(1);
    expect(card.intervalDays).toBe(1);
    card = applyFlashcardResult(card, true, NOW + 2 * DAY_MS);
    expect(card.intervalDays).toBe(6);
  });

  it('resets a miss to tomorrow without losing the card content', () => {
    const card = makeFlashcardRecord({
      bankId: 'b',
      front: 'Front text',
      back: 'Back text',
      topic: 'T',
      source: 'manual',
      now: NOW
    });
    const advanced = applyFlashcardResult(card, true, NOW);
    const missed = applyFlashcardResult(advanced, false, NOW + DAY_MS);
    expect(missed.front).toBe('Front text');
    expect(missed.back).toBe('Back text');
    expect(missed.topic).toBe('T');
    expect(missed.source).toBe('manual');
    expect(missed.repetitions).toBe(0);
    expect(missed.dueAt).toBe(NOW + DAY_MS + DAY_MS);
  });

  it('never graduates: a mastered card caps at the horizon and stays in the deck', () => {
    let card = makeFlashcardRecord({
      bankId: 'b',
      front: 'f',
      back: 'x',
      source: 'bank',
      now: NOW
    });
    for (let i = 0; i < 8; i++) {
      card = applyFlashcardResult(card, true, NOW + i * DAY_MS);
    }
    expect(card.intervalDays).toBeLessThanOrEqual(REVIEW_GRADUATION_INTERVAL_DAYS);
    expect(card.dueAt).toBeGreaterThan(NOW);
  });
});

describe('dueFlashcards', () => {
  it('returns only due cards, most overdue first', () => {
    const a = makeFlashcardRecord({ bankId: 'b', front: 'a', back: 'x', source: 'chat', now: NOW });
    const b = makeFlashcardRecord({ bankId: 'b', front: 'b', back: 'x', source: 'chat', now: NOW });
    const c = makeFlashcardRecord({ bankId: 'b', front: 'c', back: 'x', source: 'chat', now: NOW });
    const scheduled = [
      { ...a, dueAt: NOW - 2 * DAY_MS },
      { ...b, dueAt: NOW - DAY_MS },
      { ...c, dueAt: NOW + DAY_MS }
    ];
    expect(dueFlashcards(scheduled, NOW).map((card) => card.front)).toEqual(['a', 'b']);
  });
});
