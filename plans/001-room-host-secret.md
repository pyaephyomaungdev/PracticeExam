# Plan 001: Require a per-room host secret for room takeover and deletion

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 35ea0a4..HEAD -- worker/ src/components/StudyRoomPanel.tsx`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `35ea0a4`, 2026-11-01

## Why this matters

Study Rooms let a host share a question bank over the local network behind an
optional password. Two authorization checks currently rely on the host's
**display name**, which every member (and anyone with the room code) can read
from the unauthenticated room summary:

1. `POST /api/rooms` with a `preferredCode` of a live room **reuses that room
   when the supplied `hostName` matches** — and on reuse it replaces the bank
   snapshot wholesale and overwrites the password. Anyone who knows the code
   and the host's name can take over the room and serve attacker-chosen bank
   content.
2. `DELETE /api/rooms/:code` accepts an `X-Room-Host` **header containing the
   public display name** as proof of ownership — anyone can destroy the room
   and its bank snapshot.

After this plan, both operations require a random per-room host secret issued
once at creation and stored only as a hash, so the password gate actually
gates access.

## Current state

- `worker/index.ts` — Hono app mounted by `wrangler` (Worker), `functions/api/[[route]].ts` (Pages), and the Vite dev middleware. Room routes live here:
  - Room create/reuse (`POST /api/rooms`), around lines 440–500:
    ```ts
    if (requestedCode && isValidRoomCode(requestedCode)) {
      const existing = await roomStore.get(requestedCode);
      if (!existing || existing.hostName.toLowerCase() === hostName.toLowerCase()) {
        code = requestedCode;
        existingForReuse = existing;
      }
    }
    ...
    const password = rawPassword
      ? await hashRoomPassword(rawPassword)
      : existingForReuse?.password ?? null;
    ...
    const room: StudyRoomRecord = { code, ..., hostName, password, members: ..., bank: { payload: bank.payload, ... } };
    await roomStore.put(room);
    return c.json({ room: toRoomSummary(room) });
    ```
  - Room delete (`DELETE /api/rooms/:code`), around lines 567–583:
    ```ts
    const suppliedName = String(c.req.header('X-Room-Host') || '').trim();
    if (suppliedName.toLowerCase() !== room.hostName.toLowerCase()) {
      throw new HttpError(403, 'Only the host can close this room.');
    }
    await roomStore.delete(code);
    ```
- `worker/tools/studyRoom.ts` — room record/store. `toRoomSummary` (lines 155–170) returns `hostName`, `hasPassword`, `members` — this is publicly readable at `GET /api/rooms/:code`. The store is `MemoryRoomStore` with best-effort edge-cache replication of **full records including the password hash** (`writeToEdgeCache`, lines ~264–279, key `https://study-room.internal/rooms/<code>`). Out of scope here (tracked separately) — but the host secret must survive the same storage path, so it must be stored **hashed**.
- `worker/tools/guards.ts` — `hashRoomPassword` exists for PBKDF2 hashing; reuse it for the host secret (read its signature before using).
- `src/components/StudyRoomPanel.tsx` — client. It keeps a local cache of hosted rooms (`readLocalRoomCache` / `writeLocalRoomCache`, lines ~35–135, entries include `passwordPlain`), rehydrates a dead room by POSTing with `preferredCode` (lines 227–245), and closes rooms with `headers: { 'X-Room-Host': createdRoom.hostName }` (line 339).
- Repo conventions: worker code is plain TypeScript with unit tests colocated as `worker/tools/*.test.ts` (`guards.test.ts` is the exemplar). Client code uses `safeFetchJson` from `src/lib/utils.ts` for API calls.

## Commands you will need

| Purpose   | Command                                  | Expected on success |
|-----------|------------------------------------------|---------------------|
| Install   | `npm install`                            | exit 0              |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json && npx tsc --noEmit -p tsconfig.node.json` | exit 0 |
| Tests     | `npx vitest run`                         | all pass (785+ baseline) |
| Worker tests | `npx vitest run worker`               | all pass            |

## Scope

**In scope** (the only files you should modify):
- `worker/index.ts` (room create + delete routes)
- `worker/tools/studyRoom.ts` (record type + helpers)
- `worker/tools/studyRoom.test.ts` (create/extend)
- `src/components/StudyRoomPanel.tsx` (store + send the host secret)

**Out of scope** (do NOT touch, even though they look related):
- `worker/tools/studyRoom.ts` edge-cache replication and store backend (MemoryRoomStore → Durable Object/KV) — separate finding, separately planned.
- `checkRateLimit` wiring in `worker/tools/guards.ts` — separate finding.
- Any UI copy or layout in `StudyRoomPanel.tsx` — behavior-only changes.

## Git workflow

- Branch: `advisor/001-room-host-secret`
- Commit per step; message style: conventional commits, e.g. `fix(rooms): require host secret for room reuse and deletion`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add a `hostSecretHash` field to the room record

In `worker/tools/studyRoom.ts`: extend `StudyRoomRecord` with `hostSecretHash: string | null` and add an exported `generateHostSecret(): string` helper that returns a `crypto.randomUUID()`-derived random token (at least 128 bits of entropy; e.g. `crypto.randomUUID() + crypto.randomUUID()`), plus `verifyHostSecret(secret, hash)` delegating to the same PBKDF2 helper used by `hashRoomPassword` (read `guards.ts`/`studyRoom.ts` for the existing hash function and mirror its usage).

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0 (type errors expected until step 2 updates route code — if so, proceed to Step 2 and re-run there).

### Step 2: Issue the secret on create; require it on reuse and delete

In `worker/index.ts`:

- On `POST /api/rooms`: when creating a **fresh** room, generate a secret, store `hostSecretHash: await hashRoomPassword(secret)`, and include `hostSecret: secret` **once** in the create response JSON (alongside `room: toRoomSummary(room)`). Never include it in `toRoomSummary`.
- When `existingForReuse` is set: require `body.hostSecret` to verify against `existing.hostSecretHash` (rooms created before this change have no hash — see Step 4 migration note). On failure throw `new HttpError(403, 'This room code is already hosted. Ask the host for their host key, or pick another code.')`.
- On `DELETE /api/rooms/:code`: replace the `X-Room-Host` display-name check with `verifyHostSecret(c.req.header('X-Room-Host') || '', room.hostSecretHash)`; for legacy rooms with `hostSecretHash === null`, fall back to the old name check **only if** the room also has no password, and log a console warning once (legacy migration window).

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0.

### Step 3: Client stores and sends the secret

In `src/components/StudyRoomPanel.tsx`:

- Extend `LocalRoomCacheEntry` with `hostSecret?: string`; write it on successful create (where `passwordPlain` is written, line ~313 area).
- On rehydrate POST (lines ~227–245): send `hostSecret: cached?.hostSecret`.
- On room close (line ~339): send the secret header — keep the header name `X-Room-Host` but now it carries the secret: `'X-Room-Host': cached?.hostSecret ?? ''`.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 4: Tests

In `worker/tools/studyRoom.test.ts` (extend the existing file, mirroring `guards.test.ts` style — plain vitest `describe/it`, no runtime):

- `generateHostSecret` returns different values across calls.
- `verifyHostSecret` round-trips via the hash helper and rejects wrong secrets.

In a new `worker/index.rooms.test.ts` (model after how `guards.test.ts` imports the app): if the Hono `app` can be driven with `app.request()` without a runtime (it can — Hono apps are runtime-agnostic), cover:

- create → response contains `hostSecret` but the room summary does not;
- reuse with wrong secret → 403; reuse with correct secret → 200;
- delete with wrong secret → 403; with correct secret → `{ closed: true }`.

If `app.request()` fails due to environment bindings, STOP and report (see STOP conditions).

**Verify**: `npx vitest run worker` → all pass, including the new tests.

## Test plan

- New: secret generation/uniqueness; hash round-trip; route-level reuse authorization; route-level delete authorization.
- Regression guard: the room summary (`GET /api/rooms/:code`) must NOT contain `hostSecret` or `hostSecretHash` — assert on the response shape.
- Verification: `npx vitest run` → all pass (baseline 785+).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json && npx tsc --noEmit -p tsconfig.node.json` exit 0
- [ ] `npx vitest run` exits 0; new room-secret tests exist and pass
- [ ] `grep -n "hostName.toLowerCase() === hostName.toLowerCase()" worker/index.ts` returns no matches (old reuse check gone)
- [ ] `grep -n "hostSecret" worker/tools/studyRoom.ts` shows the field; `toRoomSummary` does not include it
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- The room code at `worker/index.ts` doesn't match the "Current state" excerpts (drift).
- `hashRoomPassword`'s PBKDF2 helper lives somewhere other than `guards.ts`/`studyRoom.ts` and importing it would create a circular dependency.
- `app.request()` testing is impossible without Cloudflare runtime bindings — report what you tried.
- The client's `LocalRoomCacheEntry` shape has changed such that `passwordPlain` no longer exists.

## Maintenance notes

- When the room store moves to Durable Objects/KV (separate finding), the hash-based secret survives any storage swap — keep it hashed regardless of backend.
- Legacy rooms (pre-secret) only authenticate delete via name while passwordless; after one TTL cycle (~6h) they're gone. Reviewers should check the migration fallback cannot be abused for password-protected rooms.
- The `X-Room-Host` header name is kept for the secret to avoid a second client change; a reviewer may prefer renaming it to `X-Room-Host-Secret` — allowed, but update both ends in the same commit.
