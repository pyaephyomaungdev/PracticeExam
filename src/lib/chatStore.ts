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

import { compactFileAttachmentsInMessage } from './chatAttachments';

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** True when the message records a failure, so it is shown but never replayed to the model. */
  error?: boolean;
  /** True when the stream was cut off mid-reply by a network error, preserving partial text. */
  interrupted?: boolean;
  /** Error detail when an interrupted message preserved partial streamed text. */
  errorMessage?: string;
  /** True when the model stopped with finish_reason === 'length'. */
  truncated?: boolean;
  /** Cost of this assistant turn in USD, when reported by OpenRouter. */
  costUsd?: number;
  /** Model ID that generated this assistant turn. */
  modelUsed?: string;
  /** Recorded checkpoint score on this assistant message, if the student completed it. */
  checkpointResult?: {
    correct: number;
    total: number;
    missed: string[];
    completedAt: number;
  };
  createdAt: number;
  /**
   * Attachment chips worth showing under the bubble after a reload.
   *
   * Images are re-sent to the model only on the turn they were attached, so `dataUrl` is kept for
   * display only. `replayableMessages` deliberately drops it — replaying a screenshot on every
   * later turn would re-bill the student for the same pixels.
   */
  attachments?: StoredChatAttachment[];
}

export interface StoredChatAttachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  /** Thumbnail for images. Absent for files, whose text is already inside `content`. */
  dataUrl?: string;
  size: number;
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
  /**
   * Running spend for this conversation, in USD.
   *
   * The bank already keeps a total, but that cannot answer "which conversation is eating my
   * credit" — the question students ask when a free model starts charging.
   */
  costUsd?: number;
  /**
   * Rolling summary of earlier turns beyond the live 12-turn replay window, so the tutor does not
   * silently lose memory of what the student worked on earlier in the thread.
   */
  rollingSummary?: string;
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

/**
 * Filters conversations by a free-text query.
 *
 * Searches the title and the message bodies, because the topic a student remembers ("like terms")
 * is usually inside the transcript, not in the generated title. Title hits rank first, and the
 * matched message is returned so the rail can show *why* a result matched.
 */
export function searchThreads(
  threads: ChatThread[],
  query: string
): Array<{ thread: ChatThread; snippet: string | null }> {
  const needle = query.trim().toLowerCase();
  if (!needle) return threads.map((thread) => ({ thread, snippet: null }));

  const results: Array<{ thread: ChatThread; snippet: string | null; titleHit: boolean }> = [];

  for (const thread of threads) {
    if (thread.title.toLowerCase().includes(needle)) {
      results.push({ thread, snippet: null, titleHit: true });
      continue;
    }
    const hit = thread.messages.find((m) => m.content.toLowerCase().includes(needle));
    if (!hit) continue;
    results.push({ thread, snippet: snippetAround(hit.content, needle), titleHit: false });
  }

  return results
    .sort((a, b) => Number(b.titleHit) - Number(a.titleHit))
    .map(({ thread, snippet }) => ({ thread, snippet }));
}

/** A short window of text around the match, so the row can show the reason it matched. */
function snippetAround(text: string, needle: string, radius = 40): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = flat.toLowerCase().indexOf(needle);
  if (at < 0) return flat.slice(0, radius * 2);
  const start = Math.max(0, at - radius);
  const end = Math.min(flat.length, at + needle.length + radius);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** Adds a call's cost to a thread's running total. Returns the new total (0 when unreadable). */export async function addThreadCost(id: string, costUsd: number): Promise<number> {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return 0;
  const thread = await getThread(id);
  if (!thread) return 0;
  const total = (thread.costUsd ?? 0) + costUsd;
  await saveThread({ ...thread, costUsd: total });
  return total;
}

/**
 * Renders a conversation as Markdown for saving or sharing.
 *
 * Deliberately plain: headings, who-said-what, and the message text untouched. Tutor answers may
 * contain `pe:` visual fences, which are left in place — they are meaningful to whoever reads the
 * file back, and stripping them would delete a playground or diagram without replacement.
 */
export function threadToMarkdown(thread: ChatThread, bankTitle?: string): string {
  const when = new Date(thread.createdAt).toISOString().slice(0, 10);
  const lines: string[] = [`# ${thread.title}`, ''];

  const meta = [bankTitle, when].filter(Boolean).join(' · ');
  if (meta) lines.push(`_${meta}_`, '');

  if (thread.questionLabel) lines.push(`**Question:** ${thread.questionLabel}`, '');

  for (const message of thread.messages) {
    const who = message.role === 'user' ? 'You' : 'Tutor';
    lines.push(`## ${who}`, '', message.content.trim() || '_(empty)_', '');
  }

  return lines.join('\n').trimEnd() + '\n';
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
  // Attachments are intentionally not replayed: file text is kept in full only on the newest user
  // turn and compacted to `[file out of context]` on older turns, and an image's data URL would be
  // re-sent (and re-billed) on every later turn.
  const valid = messages.filter((m) => !m.error && m.content.trim()).slice(-limit);
  let lastUserIdx = -1;
  for (let i = valid.length - 1; i >= 0; i -= 1) {
    if (valid[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  return valid.map((m, idx) => ({
    role: m.role,
    content:
      m.role === 'user' && idx !== lastUserIdx
        ? compactFileAttachmentsInMessage(m.content)
        : m.content
  }));
}

/**
 * Builds a concise rolling summary of turns that have aged out of the 12-turn replay window.
 *
 * Keeps the student's earlier questions, key formulas/headings from the tutor's answers, and any
 * checkpoint outcomes so the tutor remembers the start of a long study session without replaying
 * every full message.
 */
export function buildRollingSummary(
  messages: StoredChatMessage[],
  replayLimit = 12,
  maxChars = 1600
): string | undefined {
  const valid = messages.filter((m) => !m.error && m.content.trim());
  if (valid.length <= replayLimit) return undefined;

  const older = valid.slice(0, valid.length - replayLimit);
  const bullets: string[] = [];

  for (const m of older) {
    const clean = compactFileAttachmentsInMessage(m.content)
      .replace(/```pe:[a-z_]+[\s\S]*?```/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) continue;

    if (m.role === 'user') {
      const snippet = clean.length <= 140 ? clean : `${clean.slice(0, 139)}…`;
      bullets.push(`- Student asked: ${snippet}`);
    } else {
      const snippet = clean.length <= 160 ? clean : `${clean.slice(0, 159)}…`;
      const checkNote = m.checkpointResult
        ? ` (Checkpoint: ${m.checkpointResult.correct}/${m.checkpointResult.total} correct)`
        : '';
      bullets.push(`- Tutor explained: ${snippet}${checkNote}`);
    }
  }

  if (bullets.length === 0) return undefined;

  // Keep the most recent summary bullets within maxChars.
  const kept: string[] = [];
  let total = 0;
  for (let i = bullets.length - 1; i >= 0; i -= 1) {
    const line = bullets[i];
    if (total + line.length + 1 > maxChars) break;
    kept.unshift(line);
    total += line.length + 1;
  }

  return kept.length > 0
    ? `Earlier in this conversation (${older.length} older messages):\n${kept.join('\n')}`
    : undefined;
}
