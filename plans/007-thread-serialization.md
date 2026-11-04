# Plan 007: Serialize chat thread writes (no more lost replies, costs, or renames)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md`. Before reporting, audit every
> claim in your report against an actual tool result from this session. When
> finished, reply with exactly the report format at the end.

## Status

- **Priority**: P1
- **Effort**: S/M
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

Every chat thread mutation is a whole-record read-modify-write, and three
unsynchronized writers race: `persist(...)` (unawaited, fires on every user
turn and stream end), `addThreadCost` (fires after the stream finishes, and
`persist` fires right beside it), and `renameThread`/`nameThread` (the AI
title effect can rename while a save is in flight). Last writer wins on the
full record — a concurrent cost update or rename can revert the just-persisted
tutor reply, so **messages silently disappear after a reload** (data loss),
or a transcript save clobbers a rename/cost.

After this plan, all thread mutations for a given thread are serialized
through one per-thread queue with field-level merges inside the store, so a
save can never resurrect stale messages or drop a cost/rename.

## Current state

- `src/lib/chatStore.ts` — the store. Key functions:
  ```ts
  export async function saveThread(thread: ChatThread): Promise<void> {
    ... tx.objectStore(STORE).put({ ...thread, messages: trimThreadMessages(thread.messages), updatedAt: Date.now() }); ...
  }

  /** Renames a conversation without touching its messages. */
  export async function renameThread(id: string, title: string): Promise<void> {
    const thread = await getThread(id);
    if (!thread) return;
    await saveThread({ ...thread, title: title.trim().slice(0, 80) || 'New conversation' });
  }

  /** Adds a call's cost to a thread's running total. Returns the new total (0 when unreadable). */
  export async function addThreadCost(id: string, costUsd: number): Promise<number> {
    if (!Number.isFinite(costUsd) || costUsd <= 0) return 0;
    const thread = await getThread(id);
    if (!thread) return 0;
    const total = (thread.costUsd ?? 0) + costUsd;
    await saveThread({ ...thread, costUsd: total });
    return total;
  }
  ```
  All use raw IndexedDB (`openDb()`, manual transactions), one `put` per call,
  `trimThreadMessages(thread.messages)` applied on save.
- `src/components/StudyChatPanel.tsx` — `persist(...)` (~line 407) builds
  `updated` from `threadsRef.current` and calls `void saveThread(updated)`
  (unawaited, line ~433); `nameThread` (~line 368) calls
  `applyThreadTitle` → `renameThread`; the send path calls
  `persist(finished, activeId, text)` then `void addThreadCost(...)` almost
  simultaneously (~line 691–704 area; search `addThreadCost`).
- `src/components/StudyChatThreadsRail.tsx` — `renameThread` via
  `commitRename`, `deleteThread` via `remove` (deletes are id-keyed, no RMW race).
- Repo conventions: pure-logic modules in `src/lib` have colocated vitest
  tests (`src/lib/chatStore.test.ts` EXISTS — extend it; it tests pure parts
  with a fake-indexed-db or stubbed `openDb` — read it first and follow its
  setup pattern).

## Commands you will need

| Purpose   | Command                                        | Expected |
|-----------|------------------------------------------------|----------|
| Install   | `npm install`                                  | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json`        | exit 0   |
| Tests     | `npx vitest run src/lib/chatStore.test.ts`     | all pass |
| Suite     | `npx vitest run`                               | all pass |

## Scope

**In scope** (the only files you should modify):
- `src/lib/chatStore.ts` (queue + merge logic)
- `src/lib/chatStore.test.ts` (extend)
- `src/components/StudyChatPanel.tsx` (call-site adjustments only if required by the new API)

**Out of scope** (do NOT touch):
- `src/components/StudyChatThreadsRail.tsx` — its calls work through the same store functions; no change needed there.
- The IndexedDB schema/database name, `trimThreadMessages`, `threadToMarkdown`, event-bus names.
- Any UI/layout.

## Git workflow

- Branch: `advisor/007-thread-serialization`
- Commit per step; style: `fix(chat): serialize thread writes to stop lost replies` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add a per-thread write queue with field-level merge

In `src/lib/chatStore.ts`, add:

```ts
/**
 * Whole-record saves racing (persist vs cost vs rename) were last-writer-wins and could
 * resurrect stale messages or drop a cost/rename. Every mutation funnels through one
 * per-thread queue, and merges are field-level: messages always come from the caller that
 * owns them, cost accumulates, and unrelated fields never overwrite fresher ones.
 */
const threadWriteQueues = new Map<string, Promise<unknown>>();

function enqueueThreadWrite<T>(threadId: string, op: () => Promise<T>): Promise<T> {
  const previous = threadWriteQueues.get(threadId) ?? Promise.resolve();
  const next = previous.then(op, op); // run regardless of the previous op's outcome
  threadWriteQueues.set(threadId, next.catch(() => undefined));
  void next.catch(() => undefined).then(() => {
    if (threadWriteQueues.get(threadId) === next.catch(() => undefined)) {
      // best-effort cleanup; keeping the entry is also harmless
    }
  });
  return next;
}
```

(You may simplify the cleanup — the essential contract is: ops for the same
thread id run strictly in submission order; ops for different threads may run
concurrently.)

Then add a **merge-capable save**:

```ts
export async function saveThreadFields(
  threadId: string,
  fields: Partial<Pick<ChatThread, 'messages' | 'costUsd' | 'title'>> & { messages?: StoredChatMessage[] }
): Promise<void>
```

Semantics inside the queued op:
1. `const current = await getThread(id);`
2. Start from `current ?? <minimal new record>` (mirror the fields `persist` sets today when creating — read `persist` first and match: id, bankId, createdAt, updatedAt).
3. Merge: `messages` — use the caller's array ONLY IF it is at least as long as the current one OR the caller passes `{ replaceMessages: true }`; otherwise keep current (prevents a stale snapshot from trimming a newer transcript). `costUsd` — `(current ?? 0) + delta` when the caller passes `costDelta` instead of an absolute; `title` — only overwrite when the caller explicitly passes it (rename path).
4. Write with the same `trimThreadMessages` + `updatedAt` as `saveThread`.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0 (call sites still use the old API until Step 2; `saveThreadFields` being unused is acceptable only if the tsconfig doesn't error on unused exports — exports are fine).

### Step 2: Route the three racers through it

- `renameThread(id, title)` → `enqueueThreadWrite(id, async () => { merge title only })` — no read-outside-queue.
- `addThreadCost(id, costUsd)` → queued; pass `costDelta: costUsd`; return the new total by having the op return it.
- `src/components/StudyChatPanel.tsx` `persist(...)`: replace `void saveThread(updated)` with
  `void saveThreadFields(updated.id, { messages: updated.messages })` (plus creation fields when
  the thread is new — mirror today's `updated` construction). Keep the event dispatch and
  `activeIdRef` updates unchanged. If `persist` also passed a `title` for NEW threads, pass it
  as `title` (creation path only).
- Keep `saveThread` exported (other callers may exist — grep; if none besides the rail's
  `startNew`, it may stay for whole-record creation).

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass.

### Step 3: Tests

Extend `src/lib/chatStore.test.ts` (read its existing setup — it stubs `openDb`/IndexedDB; follow that pattern):

1. **cost-during-save race**: queue a `saveThreadFields` with 2 messages and an `addThreadCost` concurrently; final record has BOTH the 2 messages and the accumulated cost (old code lost one).
2. **rename-during-save race**: rename lands while a save with older title-less fields is queued; final record keeps the rename AND the newer messages.
3. **short-snapshot guard**: a `saveThreadFields` with a 1-message array after a 3-message record keeps the 3 (stale-trim guard), while an explicit longer array replaces.
4. **ordering**: three queued ops run in submission order (final state = third op's merge on top of the second).

**Verify**: `npx vitest run src/lib/chatStore.test.ts` → all pass, then `npx vitest run` → all pass.

## Test plan

- New: the four race/ordering cases above (these are the regression guards for the data-loss bug).
- Verification: `npx vitest run` → all pass (baseline 778+ plus new).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0 with the 4 new race tests passing
- [ ] `grep -n "void saveThread(updated)" src/components/StudyChatPanel.tsx` returns no matches (persist now uses `saveThreadFields`)
- [ ] `grep -n "enqueueThreadWrite" src/lib/chatStore.ts` shows rename + cost + persist paths funneling through the queue
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- `chatStore.test.ts` has no stubbing pattern for IndexedDB and creating one would require adding a dependency (e.g. fake-indexed-db) — report; adding a devDependency needs reviewer approval.
- `persist`'s thread-creation fields differ structurally from the described minimal record.
- The send path calls `saveThread` from more places than `persist` (grep first) — report the full caller list.

## Maintenance notes

- The queue is module-level and per-thread — it lives per page load, which is fine: the race was between in-page writers.
- Reviewers: confirm `messages` merge cannot resurrect DELETED threads (delete is a separate id-keyed op and queued ops on a deleted id will re-create the record only if a stale save lands after delete — check `getThread` returns null and the op creates; if that resurrection bothers you, a tombstone check inside the op is a one-liner — include it if trivial).
