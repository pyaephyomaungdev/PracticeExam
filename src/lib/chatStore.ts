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
  /**
   * The message this one replies to. Undefined on legacy linear transcripts (treated as a
   * plain chain in stored order); set on every message created after branching shipped, so
   * edits and regenerations become siblings instead of destroying the other branch.
   */
  parentId?: string;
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
  /**
   * Tool calls the assistant made on this turn, with the client's results merged back in.
   * Persisted on the assistant message itself (not as separate rows) so replay can reconstruct
   * the assistant-tool_calls + tool-result message pairs the API expects.
   */
  toolCalls?: Array<{
    id: string;
    name: string;
    argsJson: string;
    resultJson?: string;
    summary?: string;
  }>;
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
  /** Leaf of the currently-visible branch (tree mode). Undefined = the linear stored order. */
  activeLeafId?: string;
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

/**
 * Per-thread write serialization.
 *
 * Every thread mutation is a whole-record read-modify-write, and several unsynchronized writers
 * race: the panel's `persist` (on every user turn and stream end), `addThreadCost` (fires right
 * beside a persist), and `renameThread` (the AI title effect can rename mid-save). Because each
 * write replaces the full record, a concurrent cost update or rename could revert the just-persisted
 * tutor reply, and a save could clobber a rename or cost. Queueing the writers per thread id makes
 * them run strictly in submission order; different threads stay independent.
 *
 * The map holds one settled promise per thread ever written — bounded by the thread count, so no
 * entry cleanup is needed.
 */
const threadWriteQueues = new Map<string, Promise<unknown>>();

function enqueueThreadWrite<T>(threadId: string, op: () => Promise<T>): Promise<T> {
  const previous = threadWriteQueues.get(threadId) ?? Promise.resolve();
  const next = previous.then(op, op);
  // Swallow the rejection for the queue chain so one failed write cannot poison later writes;
  // the caller still observes the failure through the returned promise.
  threadWriteQueues.set(
    threadId,
    next.catch(() => undefined)
  );
  return next;
}

/** Field-level update for {@link saveThreadFields}. Only the given fields are touched. */
export interface ThreadFieldsUpdate {
  /** Full transcript to store. Subject to the stale-trim guard unless `replaceMessages`. */
  messages?: StoredChatMessage[];
  /** Leaf of the visible branch, saved alongside `messages` so a reload reopens it. */
  activeLeafId?: string;
  /** Amount to add to the thread's running cost (`costUsd += costDelta`). */
  costDelta?: number;
  /** New title. Applied only when explicitly passed, so a save never clobbers a rename. */
  title?: string;
  /** Store `messages` verbatim instead of applying the stale-trim guard. */
  replaceMessages?: boolean;
  /**
   * Fields for first-time creation of the record — mirrors what the panel's `persist` sets when
   * it creates a thread (id comes from `threadId`; title starts as the neutral placeholder).
   */
  create?: {
    bankId: string;
    createdAt: number;
    questionId?: string;
    questionLabel?: string;
  };
}

/**
 * Read-modify-write one thread's fields. Not exported and not self-queuing: callers go through
 * {@link saveThreadFields} (queued), or run inside a queue slot themselves (`addThreadCost`).
 *
 * Returns the record as written, or null when there was nothing to write — the record does not
 * exist and no creation fields were given (a rename or cost for a thread that never existed must
 * not conjure an orphan row the rail cannot list) — or the write failed. Failures are logged, not
 * thrown, matching `saveThread`'s behaviour: persistence must never break a chat turn.
 */
async function writeThreadFields(
  threadId: string,
  fields: ThreadFieldsUpdate
): Promise<ChatThread | null> {
  try {
    const current = await getThread(threadId);
    // No record and no creation fields: nothing to merge into. A rename or cost for a thread
    // that never existed must not conjure an orphan row the rail cannot list.
    if (!current && !fields.create) return null;

    const create = fields.create;
    const base: ChatThread = current ?? {
      id: threadId,
      bankId: create!.bankId,
      title: 'New conversation',
      messages: [],
      createdAt: create!.createdAt,
      // Overwritten just below with the write's timestamp, but the record is complete from birth.
      updatedAt: Date.now(),
      ...(create!.questionId !== undefined ? { questionId: create!.questionId } : {}),
      ...(create!.questionLabel !== undefined ? { questionLabel: create!.questionLabel } : {})
    };

    /**
     * Stale-trim guard: a lagging writer holding an older, shorter transcript must not truncate
     * the newer record. Callers that own the whole transcript (the panel's persist, which may
     * deliberately re-save an equal-length reply or shrink it when a stopped bubble is dropped)
     * bypass the guard with `replaceMessages`.
     */
    let messages = base.messages;
    if (fields.messages && (fields.replaceMessages || fields.messages.length > messages.length)) {
      messages = fields.messages;
    }
    const activeLeafId =
      fields.activeLeafId !== undefined ? fields.activeLeafId : base.activeLeafId;

    const next: ChatThread = {
      ...base,
      messages: trimThreadMessages(messages),
      activeLeafId,
      updatedAt: Date.now()
    };
    // Title and cost merge on top of the base, so a transcript save queued ahead of a rename (or
    // a cost update) keeps whichever field that writer owns.
    if (fields.title !== undefined) next.title = fields.title;
    if (fields.costDelta !== undefined) next.costUsd = (base.costUsd ?? 0) + fields.costDelta;

    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(next);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return next;
  } catch (err) {
    console.warn('[chatStore] save failed:', err);
    return null;
  }
}

/**
 * Queued, field-level thread write: merges `fields` into the stored record instead of replacing
 * it, and runs in the thread's write queue (see `threadWriteQueues`). This is what stops
 * concurrent writers from clobbering each other — a cost update landing during a transcript save
 * now keeps both the messages and the accumulated cost.
 */
export async function saveThreadFields(
  threadId: string,
  fields: ThreadFieldsUpdate
): Promise<void> {
  await enqueueThreadWrite(threadId, () => writeThreadFields(threadId, fields));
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

/** Renames a conversation without touching its messages. Queued, so it cannot clobber a save. */
export async function renameThread(id: string, title: string): Promise<void> {
  const normalized = title.trim().slice(0, 80) || 'New conversation';
  await saveThreadFields(id, { title: normalized });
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

/**
 * Adds a call's cost to a thread's running total. Returns the new total (0 when unreadable).
 * Queued, so a cost landing mid-save accumulates on top of the just-persisted messages instead of
 * reverting them with a whole-record write.
 */
export async function addThreadCost(id: string, costUsd: number): Promise<number> {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return 0;
  const written = await enqueueThreadWrite(id, () => writeThreadFields(id, { costDelta: costUsd }));
  return written ? (written.costUsd ?? 0) : 0;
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
 * Replay for the tool-calling loop.
 *
 * Assistant messages carrying tool calls are expanded into the message pair the API expects —
 * the assistant turn with its `tool_calls`, then one `tool` result per call — so the model can
 * continue from where it left off. The window may start one message earlier so an assistant
 * turn is never split from the tool results that answer it.
 */
export function replayableToolAwareMessages(
  messages: StoredChatMessage[],
  limit = 14
): Array<{
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: Array<{ id: string; name: string; argsJson: string }>;
  toolCallId?: string;
}> {
  interface ToolResultMessage {
    role: 'tool';
    content: string;
    toolCallId: string;
    createdAt: number;
  }
  type Flat = StoredChatMessage | ToolResultMessage;

  const flat: Flat[] = [];
  for (const m of messages) {
    if (m.error) continue;
    if (m.toolCalls && m.toolCalls.length > 0) {
      flat.push(m);
      for (const call of m.toolCalls) {
        flat.push({
          role: 'tool',
          content: call.resultJson ?? '{"error":"no result recorded"}',
          toolCallId: call.id,
          createdAt: m.createdAt
        });
      }
      continue;
    }
    if (m.content.trim()) flat.push(m);
  }

  let window = flat.slice(-limit);
  // A tool result at the very start of the window has no parent assistant turn to answer —
  // trim it (and any orphan siblings) so the replay stays a conversation the API accepts.
  let startIdx = 0;
  while (startIdx < window.length && window[startIdx].role === 'tool') startIdx += 1;
  if (startIdx > 0) window = window.slice(startIdx);

  return window.map((m) => {
    if (m.role === 'tool') {
      const tool = m as ToolResultMessage;
      return { role: 'tool' as const, content: tool.content, toolCallId: tool.toolCallId };
    }
    const stored = m as StoredChatMessage;
    return {
      role: stored.role,
      content: stored.content,
      ...(stored.toolCalls && stored.toolCalls.length > 0
        ? {
            toolCalls: stored.toolCalls.map((c) => ({
              id: c.id,
              name: c.name,
              argsJson: c.argsJson
            }))
          }
        : {})
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Conversation branching                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The visible transcript of a thread.
 *
 * Legacy threads (no parentId anywhere, no activeLeafId) pass straight through — the stored
 * order IS the path. Branched threads walk parents from the active leaf, so switching a branch
 * rewrites the visible path without ever deleting the other one.
 */
export function resolveActivePath(
  messages: StoredChatMessage[],
  activeLeafId?: string
): StoredChatMessage[] {
  const isTree = Boolean(activeLeafId) || messages.some((m) => m.parentId !== undefined);
  if (!isTree) return messages;

  const byId = new Map(messages.map((m) => [m.id, m]));
  const leafId = activeLeafId && byId.has(activeLeafId) ? activeLeafId : deepestNodeId(messages);
  const path: StoredChatMessage[] = [];
  let cursor = leafId ? byId.get(leafId) : undefined;
  const guard = new Set<string>();
  while (cursor && !guard.has(cursor.id)) {
    guard.add(cursor.id);
    path.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return path;
}

/** A node nothing replies to — the natural leaf of the whole tree. */
function deepestNodeId(messages: StoredChatMessage[]): string | undefined {
  const parents = new Set(messages.map((m) => m.parentId).filter(Boolean) as string[]);
  const leaves = messages.filter((m) => !parents.has(m.id));
  if (leaves.length === 0) return messages[messages.length - 1]?.id;
  // Most recently created leaf — matches how the thread was last used.
  return leaves.reduce((a, b) => (b.createdAt >= a.createdAt ? b : a)).id;
}

/**
 * The visible path after switching to one sibling branch.
 *
 * The path always INCLUDES the chosen sibling, then follows its subtree downward — preferring
 * whatever continuation the student was just reading (a node on the previous path), else the
 * newest child — which is exactly how the branch arrows behave in ChatGPT.
 */
export function pathAfterSwitchingBranch(
  messages: StoredChatMessage[],
  siblingId: string,
  previousLeafId?: string
): StoredChatMessage[] {
  const previousPath = previousLeafId ? resolveActivePath(messages, previousLeafId) : [];
  let cursor = siblingId;
  const guard = new Set<string>();
  for (;;) {
    if (guard.has(cursor)) break;
    guard.add(cursor);
    const kids = messages.filter((m) => m.parentId === cursor);
    if (kids.length === 0) break;
    const onPreviousPath = kids.find((k) => previousPath.some((p) => p.id === k.id));
    const next = onPreviousPath ?? kids.reduce((a, b) => (b.createdAt >= a.createdAt ? b : a));
    cursor = next.id;
  }
  return resolveActivePath(messages, cursor);
}

/**
 * Merges a visible path into the full node tree: new nodes join, existing ids are replaced
 * (streaming updates), and nothing off-path is dropped. Order is stable by creation time.
 */
export function mergePathIntoTree(
  tree: StoredChatMessage[],
  path: StoredChatMessage[]
): StoredChatMessage[] {
  const byId = new Map(tree.map((m) => [m.id, m]));
  for (const m of path) byId.set(m.id, m);
  return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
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
