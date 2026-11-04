# Plan 002: Fix on-demand translation option-order corruption and retry marking

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 35ea0a4..HEAD -- src/components/ExamSessionView.tsx src/lib/parametricEngine.ts src/db/database.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S/M
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `35ea0a4`, 2026-11-01

## Why this matters

The app can translate exam questions on demand into the student's language
(e.g. Burmese). The translation request sends each item's **shuffled** option
order, but the server's response is persisted **wholesale** into
`db.questions.translations[lang].options`, whose type contract says the array
is in **original** option order. Every later read maps the persisted array
against the original order — so after one translated attempt, any future exam
where the shuffle differs attaches translated option labels to the **wrong
options**, permanently. Students reading Burmese see option A's translation
under option B while grading still uses the English text. The corruption
re-compounds on each re-translation.

Second bug in the same effect: translation items are marked "attempted"
**before** the request runs, and transient network failures are swallowed —
so one flaky request silently disables translation for those items for the
whole session, with no retry and no indication.

## Current state

- `src/components/ExamSessionView.tsx` — the on-demand translation effect (inside `ExamSessionView`, roughly lines 400–520; find it by searching `attemptedTranslationIdsRef`):
  ```ts
  // Collect up to 4 items starting from currentIndex that lack this translation
  const batchToTranslate = items
    .slice(currentIndex, currentIndex + 4)
    .filter((it) => { ... });
  if (batchToTranslate.length === 0) return;
  batchToTranslate.forEach((it) => attemptedTranslationIdsRef.current.add(`${it.questionId}:${targetCode}`)); // ← marked BEFORE the request
  ...
  body: JSON.stringify({
    targetLanguageCode: targetCode,
    ...
    items: batchToTranslate.map((it) => ({
      id: it.questionId,
      questionText: it.renderedQuestionText,
      options: it.shuffledOptions,          // ← shuffled order sent
      steps: ..., answerRemark: it.answerRemark
    }))
  })
  ...
  if (cancelled || !ok || !data?.translationsById) return;   // ← early return, marks stay
  ...
  // Also persist the newly generated translations back into IndexedDB questions table
  for (const [qId, tr] of Object.entries(trMap)) {
    const existingQ = await db.questions.get(qId);
    if (existingQ) {
      await db.questions.put({ ...existingQ, translations: { ...(existingQ.translations || {}), [targetCode]: tr } });
    }
  }
  ...
  } catch {
    // ignore transient network errors           // ← swallow, marks stay
  }
  ```
  The in-session mapping (a few lines above the persistence loop) maps `tr.options[i]` back onto `it.shuffledOptions[i]` for the current attempt only — that part is correct for the current session.
- `src/lib/parametricEngine.ts` — `buildRenderedTranslations` (around lines 160–170) maps persisted translations against the **original** order:
  ```ts
  if (Array.isArray(tr.options) && q.options?.length) {
    optionLabels = {};
    q.options.forEach((opt, i) => {
      if (tr.options?.[i]) optionLabels![opt] = tr.options[i];
    });
  }
  ```
- `src/db/database.ts` — the type contract (around lines 163–168):
  ```ts
  export interface QuestionTranslation {
    questionText?: string;
    /** Same length/order as QuestionRecord.options */
    options?: string[];
  ```
- Server side confirms echo-in-input-order: `worker/tools/orchestrator.ts` translation sub-agent validates `options` against the array it was sent (search `runQuestionTranslationSubAgent`).
- Repo conventions: pure logic gets colocated vitest tests (see `src/lib/answerMatching.test.ts` for style: table-driven `describe/it`). Dexie access is awaited inline.

## Commands you will need

| Purpose   | Command | Expected on success |
|-----------|---------|---------------------|
| Install   | `npm install` | exit 0 |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| Tests     | `npx vitest run` | all pass (785+ baseline) |

## Scope

**In scope** (the only files you should modify):
- `src/components/ExamSessionView.tsx` (the on-demand translation effect only)
- `src/lib/parametricEngine.ts` (read-side sanity check + new pure helper)
- `src/lib/parametricEngine.translation.test.ts` (create)

**Out of scope** (do NOT touch, even though they look related):
- `worker/tools/orchestrator.ts` (server translation sub-agent) — it correctly echoes input order; the bug is what the client sends/persists.
- The compile-time translation path in `GeneratorStudioView.tsx` — separate surface; if you find it sends `shuffledOptions` too, STOP and report (do not expand scope).
- `src/lib/chatStore.ts` and any chat code.

## Git workflow

- Branch: `advisor/002-translation-option-order`
- Commit per step; style: `fix(exam): persist translations in original option order` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Send original-order options in the translation request

In the translation effect in `src/components/ExamSessionView.tsx`, the effect body has access to the normalized question record. Each item `it` carries `it.questionId`; the effect already computes a normalized record `normQ` for the batch elsewhere in the same component (search `normalizeQuestionRecord(`). Simplest correct source: `db.questions.get(it.questionId)` gives `q.options` in original order — but the effect builds items from `batchToTranslate`. Change the request mapping to fetch the original order:

```ts
items: await Promise.all(batchToTranslate.map(async (it) => {
  const q = await db.questions.get(it.questionId);
  return {
    id: it.questionId,
    questionText: it.renderedQuestionText,
    options: (q?.options && q.options.length === it.shuffledOptions.length)
      ? q.options
      : it.shuffledOptions,
    steps: ..., // unchanged
    answerRemark: it.answerRemark
  };
}))
```

(Keep the `steps`/`answerRemark` fields exactly as they are today.)

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 2: Keep the in-session label mapping working for the current shuffle

The effect currently maps `tr.options[i]` onto `it.shuffledOptions[i]` for the live attempt. That mapping is only correct when the request order equals the shuffle order. After Step 1 the request order is the **original** order, so the in-session mapping must go through original order too: build `optionLabels` as `original[i] → tr.options[i]`, then look up labels by the shuffled option's text (the shuffled options are members of the original set, so a text-keyed map works):

```ts
const originalOptions = /* the array sent in the request */;
const byOriginalText = new Map<string, string>();
originalOptions.forEach((opt, i) => { if (tr.options?.[i]) byOriginalText.set(opt, tr.options[i]); });
// then per item: it.shuffledOptions.forEach(opt => { const label = byOriginalText.get(opt); ... })
```

Match the existing `optionLabels[opt] = ...` result shape used downstream.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 3: Mark attempted only on success; surface transient failures

In the same effect:

- Move `batchToTranslate.forEach((it) => attemptedTranslationIdsRef.current.add(...))` from before the request to **after** a successful `ok && data?.translationsById` check (mark only ids present in `trMap`, plus treat definitive 4xx as attempted).
- In the `catch {}` branch: leave the marks out (so a later effect run can retry) and set a module-scope-safe state `setTranslationNotice('Translation is temporarily unavailable — will retry.')` (new local state rendered as a one-line muted notice near the existing "Translating via Sub-Agent…" chip; plain text, no styling system changes).
- Fix the in-flight indicator: keep a counter (`translationInFlightRef`) and only `setIsTranslatingOnDemand(false)` when it reaches zero, so overlapping effect runs don't clear the chip early.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 4: Read-side sanity check + tests

In `src/lib/parametricEngine.ts`, export a pure helper:

```ts
/** Detects persisted translations whose options array is misaligned with the
 *  question's original options (a historical bug persisted shuffled order). */
export function translationOptionsLookMisaligned(
  questionOptions: string[] | undefined,
  translationOptions: string[] | undefined
): boolean
```

Semantics: return `false` unless both arrays exist with equal length > 1 and no element of `translationOptions` matches any element of `questionOptions` (a correct translation of English options shares no strings with the English originals; a misaligned-by-shuffle persistence is impossible to detect when sets overlap, so only flag total disjointness). Then, in `buildRenderedTranslations`, when the helper returns `true`, skip applying `optionLabels` (labels would be wrong; the English text still renders).

In `src/lib/parametricEngine.translation.test.ts` (new file, table-driven like `src/lib/answerMatching.test.ts`): cover the helper (aligned/disjoint/short/undefined cases) and one `buildRenderedTranslations` case asserting labels are skipped when misaligned.

**Verify**: `npx vitest run src/lib/parametricEngine.translation.test.ts` → all pass.

## Test plan

- New: helper truth table; labels-skip behavior; (manual note in PR description: request now carries original order).
- Verification: `npx vitest run` → all pass (baseline 785+ plus new tests).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0 with new tests passing
- [ ] `grep -n "options: it.shuffledOptions" src/components/ExamSessionView.tsx` returns no matches
- [ ] `attemptedTranslationIdsRef.current.add` no longer appears before the fetch call in the translation effect
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- The translation effect in `ExamSessionView.tsx` no longer matches the excerpts (drift or a prior fix landed).
- `buildRenderedTranslations` no longer maps `tr.options` against `q.options` (the read-side contract changed).
- You find the compile-time path in `GeneratorStudioView.tsx` persisting shuffled-order options too — report it; it needs the same class of fix but is out of scope here.
- The `normQ`/`db.questions.get` plumbing doesn't give access to original-order options inside the effect.

## Maintenance notes

- Previously persisted misaligned translations stay misaligned in IndexedDB; the read-side check neutralizes the worst effect (wrong labels). A future migration could re-translate flagged questions — deliberately deferred here.
- If the server's translation sub-agent ever starts returning options in a canonical (non-input) order, both the send and map sides need revisiting — the `QuestionTranslation` doc comment is the contract.
