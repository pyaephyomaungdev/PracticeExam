import { describe, expect, it } from 'vitest';
import {
  createThread,
  deriveFallbackThreadTitle,
  deriveThreadTitle,
  MAX_THREAD_MESSAGES,
  replayableMessages,
  trimThreadMessages,
  type StoredChatMessage
} from './chatStore';

const msg = (over: Partial<StoredChatMessage> = {}): StoredChatMessage => ({
  id: 'm1',
  role: 'user',
  content: 'hello',
  createdAt: 0,
  ...over
});

describe('deriveThreadTitle', () => {
  it('uses the first message as the title', () => {
    expect(deriveThreadTitle('Why is the answer 1820 J?')).toBe('Why is the answer 1820 J?');
  });

  it('truncates long messages with an ellipsis', () => {
    const title = deriveThreadTitle('a '.repeat(80));
    expect(title.length).toBeLessThanOrEqual(48);
    expect(title.endsWith('…')).toBe(true);
  });

  it('falls back for empty input', () => {
    expect(deriveThreadTitle('')).toBe('New conversation');
    expect(deriveThreadTitle('   ')).toBe('New conversation');
  });

  it('collapses newlines into one line', () => {
    expect(deriveThreadTitle('line one\nline two')).toBe('line one line two');
  });
});

describe('deriveFallbackThreadTitle', () => {
  it('names the conversation after the topic the message is about', () => {
    const title = deriveFallbackThreadTitle({
      firstMessage: 'how do I solve the systems of non-linear equations one?',
      topics: ['Systems of Non-Linear Equations', 'Functions'],
      questionTopic: 'Functions',
      subject: 'MATH 1201'
    });
    expect(title).toBe('Systems of Non-Linear Equations');
  });

  it('falls back to the current question topic when no bank topic is named', () => {
    expect(
      deriveFallbackThreadTitle({ firstMessage: 'explain this please', questionTopic: 'Functions' })
    ).toBe('Functions');
  });

  it('falls back to the subject, then to a generic label', () => {
    expect(deriveFallbackThreadTitle({ subject: 'Physics' })).toBe('Physics questions');
    expect(deriveFallbackThreadTitle({})).toBe('General study questions');
  });

  it('never echoes the student sentence', () => {
    const message = 'ကျနော့်ကိုအလွယ်ဆုံး သင်ခန်းစာကနေအရင်သင်ပေးပါလား';
    const title = deriveFallbackThreadTitle({ firstMessage: message, subject: 'MATH 1201' });
    expect(title).not.toBe(message);
    expect(title).toBe('MATH 1201 questions');
  });

  it('prefers the most specific matching topic', () => {
    const title = deriveFallbackThreadTitle({
      firstMessage: 'Non-Linear Equations and Equations in general',
      topics: ['Equations', 'Non-Linear Equations']
    });
    expect(title).toBe('Non-Linear Equations');
  });

  it('caps an over-long topic instead of overflowing the rail', () => {
    const long = 'A'.repeat(90);
    expect(deriveFallbackThreadTitle({ questionTopic: long }).length).toBeLessThanOrEqual(48);
  });
});

describe('trimThreadMessages', () => {
  it('keeps everything under the cap', () => {
    const messages = Array.from({ length: 10 }, (_, i) => msg({ id: `m${i}` }));
    expect(trimThreadMessages(messages)).toHaveLength(10);
  });

  it('keeps the newest messages when over the cap', () => {
    const messages = Array.from({ length: MAX_THREAD_MESSAGES + 20 }, (_, i) =>
      msg({ id: `m${i}`, content: `message ${i}` })
    );
    const trimmed = trimThreadMessages(messages);
    expect(trimmed).toHaveLength(MAX_THREAD_MESSAGES);
    expect(trimmed[trimmed.length - 1].content).toBe(`message ${MAX_THREAD_MESSAGES + 19}`);
    // The oldest were dropped, not the newest.
    expect(trimmed[0].content).toBe('message 20');
  });
});

describe('createThread', () => {
  it('creates an empty thread scoped to the bank', () => {
    const t = createThread('bank-1');
    expect(t.bankId).toBe('bank-1');
    expect(t.messages).toEqual([]);
    expect(t.title).toBe('New conversation');
    expect(t.id).toMatch(/^thread-/);
  });

  it('accepts metadata (question anchoring)', () => {
    const t = createThread('b', { questionId: 'q1', questionLabel: 'Q-301-P01 · Work-Energy' });
    expect(t.questionId).toBe('q1');
    expect(t.questionLabel).toContain('Work-Energy');
  });

  it('gives each thread a distinct id', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createThread('b').id));
    expect(ids.size).toBe(50);
  });
});

describe('replayableMessages', () => {
  it('drops error bubbles so a failure is not sent back to the model', () => {
    const out = replayableMessages([
      msg({ id: '1', role: 'user', content: 'question' }),
      msg({ id: '2', role: 'assistant', content: 'failed', error: true }),
      msg({ id: '3', role: 'assistant', content: 'answer' })
    ]);
    expect(out).toEqual([
      { role: 'user', content: 'question' },
      { role: 'assistant', content: 'answer' }
    ]);
  });

  it('drops empty content', () => {
    const out = replayableMessages([
      msg({ id: '1', content: 'real' }),
      msg({ id: '2', content: '   ' })
    ]);
    expect(out).toEqual([{ role: 'user', content: 'real' }]);
  });

  it('limits how much history is replayed', () => {
    const messages = Array.from({ length: 40 }, (_, i) =>
      msg({ id: `m${i}`, role: i % 2 === 0 ? 'user' : 'assistant', content: `c${i}` })
    );
    const out = replayableMessages(messages, 6);
    expect(out).toHaveLength(6);
    expect(out[out.length - 1].content).toBe('c39');
  });

  it('preserves order', () => {
    const out = replayableMessages([
      msg({ id: '1', role: 'user', content: 'a' }),
      msg({ id: '2', role: 'assistant', content: 'b' }),
      msg({ id: '3', role: 'user', content: 'c' })
    ]);
    expect(out.map((m) => m.content)).toEqual(['a', 'b', 'c']);
  });

  it('returns an empty list for an empty thread', () => {
    expect(replayableMessages([])).toEqual([]);
  });
});
