import { beforeEach, describe, expect, it } from 'vitest';
import {
  addThreadCost,
  createThread,
  deriveFallbackThreadTitle,
  deriveThreadTitle,
  getThread,
  MAX_THREAD_MESSAGES,
  renameThread,
  replayableMessages,
  saveThread,
  saveThreadFields,
  searchThreads,
  threadToMarkdown,
  trimThreadMessages,
  type ChatThread,
  type StoredChatMessage,
  mergePathIntoTree,
  pathAfterSwitchingBranch,
  resolveActivePath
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

/**
 * Minimal in-memory IndexedDB stub covering exactly the surface `chatStore` touches: open (the
 * database is always treated as upgraded), object-store get/put/delete, and transaction
 * completion. Requests settle on microtasks, so concurrent callers genuinely interleave — which
 * is what the race tests below need. Hand-rolled so no new dev dependency (fake-indexed-db) is
 * required for this narrow surface.
 */
function installFakeIndexedDb(): { written: ChatThread[] } {
  const threads = new Map<string, ChatThread>();
  // Every record handed to put(), in write order — lets the ordering test see the accumulation.
  const written: ChatThread[] = [];

  const makeRequest = <T>(produce: () => T): IDBRequest => {
    const req = {} as IDBRequest;
    const slot = req as unknown as { result?: T; error: Error | null };
    queueMicrotask(() => {
      try {
        slot.result = produce();
        (req.onsuccess as unknown as (() => void) | null)?.();
      } catch (err) {
        slot.error = err instanceof Error ? err : new Error(String(err));
        (req.onerror as unknown as (() => void) | null)?.();
      }
    });
    return req;
  };

  const store = {
    get: (id: string) => makeRequest(() => threads.get(id)),
    put: (record: ChatThread) => {
      written.push(record);
      return makeRequest(() => {
        threads.set(record.id, record);
        return record.id;
      });
    },
    delete: (id: string) =>
      makeRequest(() => {
        threads.delete(id);
        return undefined;
      })
  };

  const transaction = (): IDBTransaction => {
    const tx = {
      objectStore: () => store,
      oncomplete: null as unknown,
      onerror: null as unknown
    };
    // Completes one microtask after the store requests, which were scheduled synchronously inside
    // the transaction body (microtasks run FIFO), so results are applied before completion.
    queueMicrotask(() => (tx.oncomplete as unknown as (() => void) | null)?.());
    return tx as unknown as IDBTransaction;
  };

  const db = {
    objectStoreNames: { contains: (name: string) => name === 'threads' },
    createObjectStore: () => ({ createIndex: () => undefined }),
    transaction: (_names: string | string[], _mode?: IDBTransactionMode) => transaction(),
    close: () => undefined
  };

  const open = (): IDBOpenDBRequest => {
    const req = { result: db } as unknown as IDBOpenDBRequest;
    queueMicrotask(() => (req.onsuccess as unknown as (() => void) | null)?.());
    return req;
  };

  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = {
    open
  } as unknown as IDBFactory;
  return { written };
}

describe('queued thread writes', () => {
  let written: ChatThread[];

  const seedThread = async (over: Partial<ChatThread> = {}): Promise<ChatThread> => {
    const thread: ChatThread = {
      id: 't-race',
      bankId: 'bank-1',
      title: 'Old title',
      messages: [msg({ id: 'm1', content: 'first' })],
      createdAt: 1000,
      updatedAt: 1000,
      ...over
    };
    await saveThread(thread);
    return thread;
  };

  beforeEach(() => {
    ({ written } = installFakeIndexedDb());
  });

  it('keeps both the messages and the accumulated cost when a cost lands mid-save', async () => {
    await seedThread({ costUsd: 0.5 });

    // Fired together, exactly like the send path's persist() beside addThreadCost().
    await Promise.all([
      saveThreadFields('t-race', {
        messages: [
          msg({ id: 'm1', content: 'first' }),
          msg({ id: 'm2', role: 'assistant', content: 'answer' })
        ],
        replaceMessages: true
      }),
      addThreadCost('t-race', 0.25)
    ]);

    const final = await getThread('t-race');
    expect(final?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(final?.costUsd).toBe(0.75);
  });

  it('keeps the rename and the newer messages when a rename queues behind a save', async () => {
    await seedThread();

    await Promise.all([
      saveThreadFields('t-race', {
        messages: [
          msg({ id: 'm1', content: 'first' }),
          msg({ id: 'm2', role: 'assistant', content: 'answer' })
        ],
        replaceMessages: true
      }),
      renameThread('t-race', 'Better title')
    ]);

    const final = await getThread('t-race');
    expect(final?.title).toBe('Better title');
    expect(final?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('rejects a stale shorter transcript, but accepts longer ones and explicit replaces', async () => {
    const three = ['a', 'b', 'c'].map((content, i) => msg({ id: `m${i}`, content }));
    await seedThread({ messages: three });

    // A lagging writer holding a one-message transcript must not truncate the record.
    await saveThreadFields('t-race', { messages: [msg({ id: 'stale', content: 'stale' })] });
    expect((await getThread('t-race'))?.messages.map((m) => m.id)).toEqual(['m0', 'm1', 'm2']);

    // An explicit replace bypasses the guard (persist owns the transcript, even to shrink it).
    await saveThreadFields('t-race', {
      messages: [...three, msg({ id: 'm3', content: 'd' })],
      replaceMessages: true
    });
    expect((await getThread('t-race'))?.messages.map((m) => m.id)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3'
    ]);

    // A longer array replaces on its own merits, no flag needed.
    await saveThreadFields('t-race', {
      messages: [
        ...three,
        msg({ id: 'm3', content: 'd' }),
        msg({ id: 'm4', role: 'assistant', content: 'e' })
      ]
    });
    expect((await getThread('t-race'))?.messages.map((m) => m.id)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
      'm4'
    ]);
  });

  it('applies queued writes strictly in submission order', async () => {
    await seedThread({ messages: [], costUsd: 0 });

    const totals = await Promise.all([
      addThreadCost('t-race', 1),
      addThreadCost('t-race', 2),
      addThreadCost('t-race', 3)
    ]);

    // Each call sees the previous one's write: 1, then 1+2, then 1+2+3.
    expect(totals).toEqual([1, 3, 6]);
    expect((await getThread('t-race'))?.costUsd).toBe(6);
    // And the underlying writes show the same accumulation, in submission order. The log also
    // holds the seed's own write, so only the last three (the queued ops) are compared.
    expect(written.slice(-3).map((r) => r.costUsd)).toEqual([1, 3, 6]);
  });

  it('creates a record from the creation fields when none exists yet', async () => {
    await saveThreadFields('t-new', {
      messages: [msg({ id: 'm1' })],
      replaceMessages: true,
      title: 'Fresh',
      create: { bankId: 'bank-9', createdAt: 1234, questionId: 'q1', questionLabel: 'Q-1 · Topic' }
    });

    const final = await getThread('t-new');
    expect(final?.bankId).toBe('bank-9');
    expect(final?.createdAt).toBe(1234);
    expect(final?.title).toBe('Fresh');
    expect(final?.questionId).toBe('q1');
    expect(final?.questionLabel).toBe('Q-1 · Topic');
    expect(final?.messages.map((m) => m.id)).toEqual(['m1']);
  });

  it('does not conjure an unlistable record for a thread that does not exist', async () => {
    expect(await addThreadCost('ghost', 1)).toBe(0);
    await renameThread('ghost', 'X');
    await saveThreadFields('ghost', {
      messages: [msg({ id: 'm1' })],
      replaceMessages: true
    });
    expect(await getThread('ghost')).toBeNull();
  });
});

describe('conversation branching', () => {
  const msg = (id: string, parentId?: string, createdAt = 0): StoredChatMessage => ({
    id,
    role: id.startsWith('u') ? 'user' : 'assistant',
    content: `content of ${id}`,
    createdAt,
    ...(parentId ? { parentId } : {})
  });

  it('passes legacy linear threads straight through', () => {
    const linear = [msg('u1'), msg('a1', 'u1'), msg('u2', 'a1')];
    expect(resolveActivePath(linear)).toStrictEqual(linear);
  });

  it('walks parents from the active leaf in tree mode', () => {
    // u1 → a1 → u2 → a2  and a SIBLING answer a1b under u1
    const tree = [
      msg('u1'),
      msg('a1', 'u1'),
      msg('a1b', 'u1', 5),
      msg('u2', 'a1'),
      msg('a2', 'u2')
    ];
    expect(resolveActivePath(tree, 'a1b').map((m) => m.id)).toEqual(['u1', 'a1b']);
    expect(resolveActivePath(tree, 'a2').map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2']);
  });

  it('falls back to the newest leaf when no leaf is recorded', () => {
    const tree = [msg('u1'), msg('a1', 'u1', 1), msg('a1b', 'u1', 9)];
    expect(resolveActivePath(tree).map((m) => m.id)).toEqual(['u1', 'a1b']);
  });

  it('switching a sibling shows its newest continuation', () => {
    // u1 → a1 → u2 → a2 ; sibling answer a1b under u1
    const tree = [
      msg('u1'),
      msg('a1', 'u1'),
      msg('u2', 'a1'),
      msg('a2', 'u2', 8),
      msg('a1b', 'u1', 6)
    ];
    // Reading a2, switch a1's branch to a1b: no deeper context exists there → the sibling itself.
    const switched = pathAfterSwitchingBranch(tree, 'a1b', 'a2');
    expect(switched.map((m) => m.id)).toEqual(['u1', 'a1b']);
  });

  it('switching back follows the continuation the student was just reading', () => {
    // u1 → a1 → { u2 → a2 | u2b → a2b } — two user-turn siblings under a1.
    const tree = [
      msg('u1'),
      msg('a1', 'u1'),
      msg('u2', 'a1'),
      msg('a2', 'u2', 8),
      msg('u2b', 'a1', 6),
      msg('a2b', 'u2b', 7)
    ];
    // Reading a2b (the u2b branch), switch u2b's sibling back to u2: u2's own newest
    // continuation (a2) is shown, and the path includes u2 itself.
    const switched = pathAfterSwitchingBranch(tree, 'u2', 'a2b');
    expect(switched.map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2']);
    // And the reverse: from a2, switching to u2b follows the previously-read nodes because
    // they sit on the previous path? No — a2b is under u2b's own subtree only, so its newest
    // leaf chain applies.
    const other = pathAfterSwitchingBranch(tree, 'u2b', 'a2');
    expect(other.map((m) => m.id)).toEqual(['u1', 'a1', 'u2b', 'a2b']);
  });

  it('merges a path into the tree without dropping off-branch nodes', () => {
    const tree = [msg('u1'), msg('a1', 'u1')];
    const sibling = { ...msg('a1b', 'u1', 5), content: 'regenerated' };
    const merged = mergePathIntoTree(tree, [msg('u1'), sibling]);
    expect(merged.map((m) => m.id)).toEqual(['u1', 'a1', 'a1b']);
    // Streaming update to an existing node replaces it in place.
    const updated = mergePathIntoTree(merged, [{ ...sibling, content: 'streaming…' }]);
    expect(updated.find((m) => m.id === 'a1b')?.content).toBe('streaming…');
  });
});
