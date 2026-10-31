/**
 * Persistence for Study Chat conversations.
 *
 * Previously the transcript lived only in component state, so navigating away (or switching tools)
 * discarded it — the student lost a conversation they may have been working through. Threads are
 * now stored per bank, in a dedicated database so they never collide with Dexie's schema versions.
 *
 * Threads are kept unbounded in count but bounded in size: a long-running conversation is trimmed to
 * the most recent messages, which is also what gets replayed to the model.
 */

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** True when the message records a failure, so it is shown but never replayed to the model. */
  error?: boolean;
  createdAt: number;
}

export interface ChatThread {
  id: string;
  bankId: string;
  title: string;
  messages: StoredChatMessage[];
  createdAt: number;
  updatedAt: number;
  /** The question the thread was started from, so the conversation stays anchored. */
  questionId?: string;
  questionLabel?: string;
}

const DB_NAME = 'PracticeExamStudyChat';
const STORE = 'threads';
const DB_VERSION = 1;

/** Messages retained per thread. Older turns are dropped from storage and from the model context. */
export const MAX_THREAD_MESSAGES = 120;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('bankId', 'bankId', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Derives a readable thread title from the first user message. */
export function deriveThreadTitle(firstMessage: string): string {
  const clean = String(firstMessage ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New conversation';
  return clean.length <= 48 ? clean : `${clean.slice(0, 47)}…`;
}

/**
 * Names a conversation when the model could not (no key, offline, unusable reply).
 *
 * Deliberately does NOT reuse the student's sentence — that is the behaviour the tutor was asked
 * to replace. It picks the most specific thing we already know instead: the matching bank topic
 * if the message mentions one, then the current question's topic, then the subject, then a plain
 * generic label.
 */
export function deriveFallbackThreadTitle(args: {
  firstMessage?: string;
  topics?: string[];
  subject?: string;
  questionTopic?: string;
}): string {
  const message = String(args.firstMessage ?? '').toLowerCase();

  if (message) {
    // Longest match wins, so "Non-Linear Equations" beats a bare "Equations" sibling.
    const mentioned = (args.topics ?? [])
      .filter((t) => t && message.includes(t.toLowerCase()))
      .sort((a, b) => b.length - a.length)[0];
    if (mentioned) return capTitle(mentioned);
  }

  const questionTopic = args.questionTopic?.trim();
  if (questionTopic) return capTitle(questionTopic);

  const subject = args.subject?.trim();
  if (subject) return `${capTitle(subject)} questions`;

  return 'General study questions';
}

function capTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= 48 ? clean : `${clean.slice(0, 47)}…`;
}

/** Keeps the newest messages, preserving order. */
export function trimThreadMessages(messages: StoredChatMessage[]): StoredChatMessage[] {
  if (messages.length <= MAX_THREAD_MESSAGES) return messages;
  return messages.slice(messages.length - MAX_THREAD_MESSAGES);
}

export function createThread(bankId: string, meta?: Partial<ChatThread>): ChatThread {
  const now = Date.now();
  return {
    id: makeId('thread'),
    bankId,
    title: 'New conversation',
    messages: [],
    createdAt: now,
    updatedAt: now,
    ...meta
  };
}

export async function listThreads(bankId: string): Promise<ChatThread[]> {
  try {
    const db = await openDb();
    const threads = await new Promise<ChatThread[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).index('bankId').getAll(IDBKeyRange.only(bankId));
      req.onsuccess = () => resolve((req.result as ChatThread[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    // Newest first, so the conversation the student just used is at the top.
    return threads.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    console.warn('[chatStore] list failed:', err);
    return [];
  }
}

export async function getThread(id: string): Promise<ChatThread | null> {
  try {
    const db = await openDb();
    const record = await new Promise<ChatThread | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result as ChatThread | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record ?? null;
  } catch (err) {
    console.warn('[chatStore] get failed:', err);
    return null;
  }
}

export async function saveThread(thread: ChatThread): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({
        ...thread,
        messages: trimThreadMessages(thread.messages),
        updatedAt: Date.now()
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[chatStore] save failed:', err);
  }
}

export async function deleteThread(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[chatStore] delete failed:', err);
  }
}

/** Renames a conversation without touching its messages. */
export async function renameThread(id: string, title: string): Promise<void> {
  const thread = await getThread(id);
  if (!thread) return;
  await saveThread({ ...thread, title: title.trim().slice(0, 80) || 'New conversation' });
}

/** Removes every thread for a bank (called when the bank is deleted). */
export async function deleteThreadsForBank(bankId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const index = tx.objectStore(STORE).index('bankId');
      const req = index.openKeyCursor(IDBKeyRange.only(bankId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        tx.objectStore(STORE).delete(cursor.primaryKey);
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[chatStore] deleteBank failed:', err);
  }
}

/** Messages safe to replay to the model: no error bubbles, trimmed to the recent window. */
export function replayableMessages(
  messages: StoredChatMessage[],
  limit = 12
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return messages
    .filter((m) => !m.error && m.content.trim())
    .slice(-limit)
    .map((m) => ({ role: m.role, content: m.content }));
}
