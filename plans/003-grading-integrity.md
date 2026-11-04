# Plan 003: Make ungradeable MCQs fatal, fix %-tolerance inversion, reject empty imports

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 35ea0a4..HEAD -- src/lib/answerMatching.ts src/lib/questionQuality.ts src/lib/bankImport.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `35ea0a4`, 2026-11-01

## Why this matters

Three independent defects let silently-broken questions into exams and grade
them wrongly:

1. **Ungradeable answer keys pass validation.** A question whose
   `correctAnswer` matches none of its options renders normally but marks
   *every* selection wrong — corrupting scores and per-question stats. The
   validator even detects this case ("Correct answer ... does not match any of
   the provided options") but does not treat it as fatal, so
   `isQuestionHealthy` returns true.
2. **An empty answer key silently makes option A correct.** The answer
   normalizer resolves an empty `correctAnswer` to `options[0]`, which then
   passes validation cleanly.
3. **String tolerances containing `%` grade at the wrong scale — inverted.**
   `clampTolerance("0.5%")` currently yields 0.5, i.e. a **50%** relative
   tolerance; the author asked for 0.5%. The tighter the requested tolerance,
   the looser the grading. (Whole numbers like `"5"` → 0.05 already work; only
   a literal `%` suffix ≤ 1 is broken.)
4. **An empty JSON array import "succeeds"** and creates a zero-question bank
   whose audit report claims one bank was imported.

After this plan, broken answer keys and empty tolerances are fatal (dropped at
import / repaired with a visible report), `%` tolerances parse to their true
value, and empty imports are reported as errors instead of creating junk banks.

## Current state

- `src/lib/questionQuality.ts` — issue detection at line ~620:
  ```ts
  issues.push(`Correct answer "${q.correctAnswer}" does not match any of the provided options.`);
  ```
  and the fatal filter at lines ~691–700:
  ```ts
  const fatalIssues = issues.filter(
    (i) =>
      i.includes('cannot be parsed') ||
      i.includes('invalid mathematical syntax') ||
      i.includes('missing parametricSpec') ||
      i.includes('Parametric formula is missing') ||
      i.includes('Question prompt is empty') ||
      i.includes('corrupted [object Object]') ||
      i.includes('must have at least 2 options')
  );
  const healthy = fatalIssues.length === 0;
  ```
  → add a `does not match any of the provided options` clause.
- `src/lib/answerMatching.ts` — empty-key default at lines ~236–237 (inside the
  option-resolution helper used by `normalizeQuestionRecord`):
  ```ts
  const rawStr = String(correctAnswer ?? '').trim();
  if (!rawStr) return options[0] || '';
  ```
  and `clampTolerance` at lines ~152–178:
  ```ts
  } else if (typeof rawTolerance === 'string') {
    tol = parseNumericAnswer(rawTolerance);   // strips a trailing '%' as a unit
  }
  ...
  // Guard against AI whole-percentage tolerances (e.g. 5 instead of 0.05)
  if (tol > 1) {
    tol = tol / 100;
  }
  ```
- `src/lib/bankImport.ts` — Case 4 (array input) at lines ~87–102:
  ```ts
  else if (Array.isArray(parsed)) {
    const isQuestionList = parsed.every(
      (item) => item && typeof item === 'object' && (item.questionText || item.prompt || item.stem)
    );
    if (isQuestionList) {
      ...
      rawBundles.push({ bankRaw: { ... title: `Imported Question Set (${parsed.length} items)` ... }, questionsRaw: parsed });
  ```
  `parsed.every(...)` is vacuously true for `[]`, so an empty file becomes a
  bank bundle with 0 questions.
- Repo conventions: pure logic tests are colocated, table-driven — see
  `src/lib/answerMatching.test.ts` and `src/lib/questionQuality.test.ts` for
  style. `bankImport` has no test file yet; this plan adds a minimal one.

## Commands you will need

| Purpose   | Command | Expected on success |
|-----------|---------|---------------------|
| Install   | `npm install` | exit 0 |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| Tests     | `npx vitest run` | all pass (785+ baseline) |
| Focused   | `npx vitest run src/lib/answerMatching.test.ts src/lib/questionQuality.test.ts src/lib/bankImport.test.ts` | all pass |

## Scope

**In scope** (the only files you should modify):
- `src/lib/answerMatching.ts` (clampTolerance `%` handling; empty-key behavior)
- `src/lib/questionQuality.ts` (fatal-issue filter)
- `src/lib/bankImport.ts` (empty-input guard)
- `src/lib/answerMatching.test.ts`, `src/lib/questionQuality.test.ts` (extend)
- `src/lib/bankImport.test.ts` (create)

**Out of scope** (do NOT touch, even though they look related):
- The grading functions themselves (`gradeMcqAnswer`, `gradeExamItem`) — their logic is correct once inputs are valid.
- `src/lib/parametricEngine.ts` — separate plans cover it.
- Any UI: the import report modal and health-audit banner already render `report`/health data; they need no change.
- Tolerances **without** `%` (numeric 5 → 0.05 convention) — the existing `> 1` heuristic stays for those.

## Git workflow

- Branch: `advisor/003-grading-integrity`
- Commit per step; style: `fix(grading): treat unmatched answer keys as fatal` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: `%` tolerances parse to their true value

In `clampTolerance` (`src/lib/answerMatching.ts`), detect a literal `%` suffix
on the string **before** parsing and divide by 100 unconditionally in that
case:

```ts
} else if (typeof rawTolerance === 'string') {
  const raw = rawTolerance.trim();
  const hasPercentSuffix = raw.endsWith('%');
  tol = parseNumericAnswer(raw);
  if (hasPercentSuffix && tol !== null) tol = tol / 100;
}
```

Keep the existing `> 1` whole-number heuristic for non-`%` strings and numbers.
`"0.5%"` → 0.005; `"5%"` → 0.05; `"5"` → 0.05 (unchanged); `5` → 0.05 (unchanged).

**Verify**: `npx vitest run src/lib/answerMatching.test.ts` → all pass (new tests from Step 4 included if written first; otherwise add tests in Step 4 and re-run).

### Step 2: Empty answer keys stop silently becoming option A

In the option-resolution helper in `src/lib/answerMatching.ts` (lines ~232–237):
replace `if (!rawStr) return options[0] || '';` with returning the raw empty
string (i.e. `return rawStr;`). This makes the question's `correctAnswer` stay
empty, which then trips the validator's "does not match any of the provided
options" issue (an empty string matches no non-empty option) — and Step 3
makes that fatal. Grep for other callers of this helper to confirm none relied
on the option-A default; if one did, STOP and report.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 3: Make unmatched answer keys fatal

In `src/lib/questionQuality.ts`, add to the `fatalIssues` filter:

```ts
i.includes('does not match any of the provided options') ||
```

Note the effect on `normalizeQuestionRecord`: questions with drifted keys now
fail `isQuestionHealthy` and get dropped/reported by `bankImport` (which
already itemizes dropped questions) and flagged by the Bank Health Audit —
both intended outcomes.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 4: Reject empty question-list imports

In `src/lib/bankImport.ts` Case 4: when `parsed.length === 0`, do not push a
bundle; instead push to the report's errors (read how `report.errors` is built
for other invalid cases in the same file and mirror it), e.g.:
`"The file contains an empty question list."`. Guard the `isQuestionList`
branch with `parsed.length > 0 && parsed.every(...)`.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 5: Tests

Extend `src/lib/answerMatching.test.ts`:
- `clampTolerance('0.5%') === 0.005`; `clampTolerance('5%') === 0.05`; `clampTolerance('0.1%') === 0.001`; `clampTolerance('5') === 0.05` and `clampTolerance(5) === 0.05` (unchanged behaviors); floor/clamp boundaries unchanged.

Extend `src/lib/questionQuality.test.ts`:
- a question whose `correctAnswer` is not among its options → `isQuestionHealthy === false` and the issue text present;
- an empty-string `correctAnswer` with options → `isQuestionHealthy === false`.

Create `src/lib/bankImport.test.ts` (first test file for this module; keep it
minimal and table-driven):
- `parseBankImportJson('[]')` → `bundles.length === 0` and the report contains an error mentioning an empty question list;
- a valid single-question array still imports (guard against over-rejection).

**Verify**: `npx vitest run src/lib/answerMatching.test.ts src/lib/questionQuality.test.ts src/lib/bankImport.test.ts` → all pass.

## Test plan

- New: `%` tolerance table; unmatched-key fatality; empty-key fatality; empty-import rejection; valid-import still works.
- Verification: `npx vitest run` → all pass (baseline 785+ plus ~8 new tests).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0 with the new tests passing
- [ ] `grep -n "does not match any of the provided options" src/lib/questionQuality.ts` shows the string in both the issue push AND the fatal filter
- [ ] `grep -n "return options\[0\] || ''" src/lib/answerMatching.ts` returns no matches
- [ ] `grep -n "parsed.every" src/lib/bankImport.ts` shows `parsed.length > 0 && parsed.every(...)`
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- The `clampTolerance` / fatal-filter excerpts no longer match the live code (drift).
- Another caller of the option-resolution helper depends on the option-A default (Step 2 grep finds one) — report the caller; the default's removal may need a coordinated change.
- After Step 3, the **existing** test suite shows import-rejection regressions beyond the two new cases (e.g. fixture banks in seed data relied on lenient keys) — report the failing fixtures; seed data may need a coordinated fix that is out of scope here.
- `report.errors` in `bankImport.ts` doesn't exist or works differently than described.

## Maintenance notes

- Stricter health means banks compiled before this fix may show new health-audit warnings on first open — that is the audit working as designed; the auto-fix flow already offers repair/drop.
- If a future feature lets authors edit a question's answer key in-app, run it through `isQuestionHealthy` on save.
- The `> 1` whole-number heuristic only applies to non-`%` inputs; keep that distinction in any refactor of `clampTolerance`.
