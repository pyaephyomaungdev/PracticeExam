import { describe, expect, it } from 'vitest';
import {
  createThread,
  deriveFallbackThreadTitle,
  deriveThreadTitle,
  MAX_THREAD_MESSAGES,
  replayableMessages,
  searchThreads,
  threadToMarkdown,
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

describe('searchThreads', () => {
  const make = (id: string, title: string, contents: string[]) =>
    createThread('bank-1', {
      id,
      title,
      messages: contents.map((content, i) => ({
        id: `${id}-${i}`,
        role: 'user' as const,
        content,
        createdAt: i
      }))
    });

  const threads = [
    make('a', 'Function operations', ['subtract two functions']),
    make('b', 'Like terms', ['what about 3x + 2x?']),
    make('c', 'Calculator', ['graph mode solves it'])
  ];

  it('returns everything when the query is empty', () => {
    expect(searchThreads(threads, '')).toHaveLength(3);
    expect(searchThreads(threads, '   ')).toHaveLength(3);
  });

  it('matches conversation titles', () => {
    const out = searchThreads(threads, 'calculator');
    expect(out).toHaveLength(1);
    expect(out[0].thread.id).toBe('c');
    expect(out[0].snippet).toBeNull();
  });

  it('matches message bodies the title does not mention', () => {
    const out = searchThreads(threads, 'graph mode');
    expect(out.map((r) => r.thread.id)).toEqual(['c']);
    expect(out[0].snippet).toContain('graph mode');
  });

  it('ranks title hits above body hits', () => {
    // "functions" appears in thread a's title and in no body; ensure ordering is title-first.
    const out = searchThreads(threads, 'function');
    expect(out[0].thread.id).toBe('a');
  });

  it('is case insensitive', () => {
    expect(searchThreads(threads, 'CALCULATOR')[0].thread.id).toBe('c');
  });

  it('returns nothing when there is no match', () => {
    expect(searchThreads(threads, 'thermodynamics')).toEqual([]);
  });

  it('shows a snippet window rather than the whole message', () => {
    const long = `${'x '.repeat(200)} needle ${'y '.repeat(200)}`;
    const out = searchThreads([make('d', 'Long', [long])], 'needle');
    expect(out[0].snippet!.length).toBeLessThan(120);
    expect(out[0].snippet).toContain('needle');
  });
});

describe('threadToMarkdown', () => {
  it('writes a heading and alternates speaker labels', () => {
    const thread = createThread('bank-1', {
      title: 'Like terms',
      messages: [
        msg({ id: '1', role: 'user', content: 'what are like terms?' }),
        msg({ id: '2', role: 'assistant', content: 'Terms with the same variable.' })
      ]
    });
    const md = threadToMarkdown(thread, 'MATH 1201');
    expect(md).toContain('# Like terms');
    expect(md).toContain('MATH 1201');
    expect(md).toContain('## You');
    expect(md).toContain('## Tutor');
    expect(md.indexOf('## You')).toBeLessThan(md.indexOf('## Tutor'));
  });

  it('keeps tutor markdown intact, including visual fences', () => {
    const thread = createThread('bank-1', {
      title: 'T',
      messages: [msg({ id: '1', role: 'assistant', content: '```pe:diagram\n{"a":1}\n```' })]
    });
    expect(threadToMarkdown(thread)).toContain('pe:diagram');
  });

  it('marks empty messages instead of leaving a blank gap', () => {
    const thread = createThread('b', { title: 'T', messages: [msg({ id: '1', content: '  ' })] });
    expect(threadToMarkdown(thread)).toContain('_(empty)_');
  });

  it('ends with exactly one trailing newline', () => {
    const thread = createThread('b', { title: 'T', messages: [msg({ id: '1', content: 'hi' })] });
    const md = threadToMarkdown(thread);
    expect(md.endsWith('\n')).toBe(true);
    expect(md.endsWith('\n\n')).toBe(false);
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
