# Plan 009: Distinguish "no key" from "unreadable key" everywhere

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md`. Before reporting, audit every
> claim in your report against an actual tool result from this session. When
> finished, reply with exactly the report format at the end.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

`decryptOpenRouterKey` catches everything and returns `''`, and
`getDecryptedOpenRouterApiKey` propagates `''` indistinguishably from "no key
saved". If the non-extractable CryptoKey record is lost/unreadable while the
`settings` record survives (Safari eviction quirks, partial restores), every AI
feature (tutor gate, forge, compile, translation) tells the student to "add a
key" — while Settings still shows a saved key with a masked preview. Nothing
tells them the stored key is unrecoverable and must be re-entered; the
workaround (re-enter) is undiscoverable.

After this plan, key resolution returns a **status**, Settings explains the
unreadable state with a re-entry path, and AI callers keep their existing
"treat as no key" behavior (no behavior change beyond messaging).

## Current state

- `src/lib/secretVault.ts` ~lines 78–100:
  ```ts
  export async function decryptOpenRouterKey(
    envelope?: EncryptedApiKeyEnvelope | null
  ): Promise<string> {
    if (!envelope || !envelope.ivBase64 || !envelope.ciphertextBase64) return '';
    try {
      const masterKey = await getOrCreateNonExtractableMasterKey();
      ...
      return new TextDecoder().decode(decryptedBuffer);
    } catch {
      return '';      // ← unreadable == none
    }
  }
  ```
- `src/db/database.ts` ~lines 389–394:
  ```ts
  export async function getDecryptedOpenRouterApiKey(): Promise<string> {
    const settings = await getOrCreateSettings();
    if (!settings.encryptedOpenRouterKey) return '';
    const { decryptOpenRouterKey } = await import('../lib/secretVault');
    return decryptOpenRouterKey(settings.encryptedOpenRouterKey);
  }
  ```
- Callers of `getDecryptedOpenRouterApiKey`: `SettingsView.tsx` (persistence
  check), `GeneratorStudioView.tsx` (inline key state + compile requests +
  forge), `ExamSessionView.tsx` (translation), `StudyChatPanel.tsx` (gate +
  send). Grep to confirm the full list.
- The tutor key gate (`StudyChatPanel.tsx`, search `Add your OpenRouter key to
  start`) and `SettingsView.tsx` key field UI are the two places that need the
  new message. SettingsView shows `settings.encryptedOpenRouterKey.maskedPreview`
  for a saved key — that's the misleading state.
- Repo conventions: `src/db/database.ts` hosts `getOrCreateSettings` style
  helpers; `src/lib/secretVault.ts` is crypto-only. Tests: `src/lib` colocated
  vitest; `secretVault` uses `window.crypto` — existing tests for it, if any,
  will show the stubbing pattern (grep `secretVault.test`); if none, do NOT
  create crypto tests (jsdom/WebCrypto stubbing is out of scope) — test only
  the pure status-derivation helper if you extract one.

## Commands you will need

| Purpose   | Command                                 | Expected |
|-----------|-----------------------------------------|----------|
| Install   | `npm install`                           | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0   |
| Tests     | `npx vitest run`                        | all pass |

## Scope

**In scope** (the only files you should modify):
- `src/lib/secretVault.ts` (typed decrypt result)
- `src/db/database.ts` (status-aware helper)
- `src/components/SettingsView.tsx` (unreadable-key message + re-entry hint)
- `src/components/StudyChatPanel.tsx` (gate copy when unreadable — one conditional line)

**Out of scope** (do NOT touch):
- Any crypto implementation (AES-GCM, key generation) — the envelope format is unchanged.
- The inline key entry in `GeneratorStudioView` — it already writes through `encryptOpenRouterKey`, which fixes the state naturally.
- Worker code.

## Git workflow

- Branch: `advisor/009-key-status`
- Commit per step; style: `fix(keys): surface unreadable stored keys instead of pretending none exist` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Typed decrypt result

In `src/lib/secretVault.ts`, add:

```ts
export type OpenRouterKeyStatus = 'none' | 'ok' | 'unreadable';

export async function resolveOpenRouterKeyStatus(
  envelope?: EncryptedApiKeyEnvelope | null
): Promise<{ status: OpenRouterKeyStatus; key: string }> {
  if (!envelope || !envelope.ivBase64 || !envelope.ciphertextBase64) {
    return { status: 'none', key: '' };
  }
  try {
    const masterKey = await getOrCreateNonExtractableMasterKey();
    const iv = base64ToBytes(envelope.ivBase64);
    const ciphertext = base64ToBytes(envelope.ciphertextBase64);
    const decryptedBuffer = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, masterKey, ciphertext);
    const key = new TextDecoder().decode(decryptedBuffer);
    return key ? { status: 'ok', key } : { status: 'unreadable', key: '' };
  } catch {
    return { status: 'unreadable', key: '' };
  }
}
```

Leave `decryptOpenRouterKey` as-is (callers unchanged).

### Step 2: Status-aware database helper

In `src/db/database.ts`, add next to the existing helper:

```ts
export async function getOpenRouterKeyStatus(): Promise<{
  status: 'none' | 'ok' | 'unreadable';
  key: string;
}> {
  const settings = await getOrCreateSettings();
  const { resolveOpenRouterKeyStatus } = await import('../lib/secretVault');
  return resolveOpenRouterKeyStatus(settings.encryptedOpenRouterKey);
}
```

Keep `getDecryptedOpenRouterApiKey` unchanged (all existing callers keep working).

### Step 3: Settings explains the state

In `src/components/SettingsView.tsx`, find where the saved key's masked
preview renders (grep `maskedPreview`). When the key status is
`'unreadable'`, render beneath it a one-line warning: "This saved key could
not be decrypted on this device — re-enter it below to restore AI features."
(reuse the existing amber warning styling used elsewhere in the file:
`bg-[#FFFBEB] border border-[#B45309] text-[#B45309]`). To get the status,
add a small effect: `getOpenRouterKeyStatus().then(setKeyStatus)` alongside
where `settings` loads. Do not change the save/clear logic.

### Step 4: The tutor gate mentions it

In `src/components/StudyChatPanel.tsx`, the gate (search `Add your OpenRouter
key to start`) currently assumes no key. Load the status where `hasKey` is set
(search `setHasKey(Boolean(key))` — switch that effect to
`getOpenRouterKeyStatus()` and store the status instead of/in addition to the
boolean, keeping `hasKey` semantics identical: `status === 'ok'`). When
`status === 'unreadable'`, the gate's second line becomes: "Your saved key
could not be decrypted on this device — re-enter it in Settings to restore AI
features." (one conditional string; do not restructure the gate).

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass.

## Test plan

- If a pure helper was extracted, table-test it; otherwise the change is integration-messaging only — no new tests (WebCrypto stubbing out of scope).
- Verification: `npx vitest run` → all pass (baseline 778+).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0
- [ ] `grep -n "resolveOpenRouterKeyStatus" src/lib/secretVault.ts src/db/database.ts` matches both files
- [ ] `grep -n "could not be decrypted" src/components/SettingsView.tsx src/components/StudyChatPanel.tsx` matches both
- [ ] `grep -n "getDecryptedOpenRouterApiKey" src/` still shows the original callers unchanged
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- `getDecryptedOpenRouterApiKey` has callers that behave differently with an empty string vs missing envelope (grep the call sites and check 2–3) — report them.
- SettingsView's masked preview is rendered somewhere other than the component file (report where).
- The tutor gate structure differs from the described conditional (a prior plan may have changed it).

## Maintenance notes

- Future AI features should use `getOpenRouterKeyStatus()` when they need to explain state, and the plain helper when they only need the key.
- The unreadable state is expected after OS-level storage eviction of the cryptoKeys table; re-entering the key is the only recovery — that's why the copy says so.
