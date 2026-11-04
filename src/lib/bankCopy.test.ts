import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withFreshBankId } from './bankImport';
import { setFlashNotice, takeFlashNotice } from './flashNotice';

/** Vitest runs in Node — sessionStorage exists only in a browser. */
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

describe('withFreshBankId', () => {
  it('gives the bank and every question a new id, keeping the content', () => {
    const original = {
      bank: { id: 'bank-1', code: 'MATH', title: 'Algebra' } as any,
      questions: [
        { id: 'q-1', bankId: 'bank-1', serialCode: 'Q1' } as any,
        { id: 'q-2', bankId: 'bank-1', serialCode: 'Q2' } as any
      ]
    };
    const copy = withFreshBankId(original);
    expect(copy.bank.id).not.toBe('bank-1');
    expect(copy.bank.title).toBe('Algebra');
    expect(copy.questions.every((q) => q.bankId === copy.bank.id)).toBe(true);
    expect(new Set(copy.questions.map((q) => q.id)).size).toBe(2);
    expect(copy.questions.map((q) => q.serialCode)).toEqual(['Q1', 'Q2']);
    // The original is not mutated.
    expect(original.bank.id).toBe('bank-1');
  });
});

describe('flash notice', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('is readable once and then cleared', () => {
    setFlashNotice({ tone: 'ok', text: 'Saved "X" into your library.' });
    expect(takeFlashNotice()).toEqual({ tone: 'ok', text: 'Saved "X" into your library.' });
    expect(takeFlashNotice()).toBeNull();
  });
  it('returns null when nothing was stored', () => {
    expect(takeFlashNotice()).toBeNull();
  });
});
