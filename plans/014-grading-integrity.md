# Plan 014 — Parametric sampling, NaN answers, and multi-select grading integrity

Written by improve audit 2026-11-03 against commit `52b012f`. Status: TODO

## Why this matters

Three independent defects let broken questions reach students and grade honest answers wrong:
(a) parametric variables can sample **outside** their declared `[min, max]` (physically impossible
numbers, formula domain errors); (b) a parametric formula that fails or produces NaN silently
becomes the **correct answer "0"**; (c) `mcq_multi` correct answers are never validated against the
options, so a stale/typo'd token silently grades every attempt wrong.

## Current state (verified)

- `src/lib/parametricEngine.ts:223-228` —
  ```ts
  const totalSteps = Math.max(Math.round((range.max - range.min) / step), 1);
  const randomStep = Math.floor(Math.random() * (totalSteps + 1));
  const rawVal = range.min + randomStep * step;
  ```
  `Math.round` overshoots (min=0, max=1, step=0.4 → round(2.5)=3 → value 1.2 > max); `max === min`
  forces totalSteps=1 → value min+step. Sampling happens in the mutation path used by retries and
  previews.
- `src/lib/parametricEngine.ts:37-42` — `evaluateFormula` returns `tryEvaluateFormula(...) ?? 0`;
  the mutation path (`:231-233`) then formats the 0 into `resolvedCorrectAnswer`. Health check
  (`src/lib/questionQuality.ts:651-685`) verifies syntax/variables but never evaluates with sample
  values.
- `src/lib/questionQuality.ts:621-628` — the `mcq_single` branch pushes a fatal issue when
  `q.correctAnswer` matches no option (`normalizeOptionText` comparison). The `mcq_multi` branch
  (`:630-641`) checks option count, placeholder text, and non-empty `correctAnswer` — but never
  that each element of `q.correctAnswer` (an array) matches an option.
- `src/lib/answerMatching.ts:295` — `resolveCorrectAnswerToOption` returns unresolvable strings
  unchanged; `gradeMultiSelectAnswer` (`:375-385`) requires exact set equality, so an unresolved
  element can never match.

## Steps

1. **Clamp sampling** (parametricEngine.ts:224): replace the two lines with
   ```ts
   const totalSteps = Math.max(Math.floor((range.max - range.min) / step + 1e-9), 1);
   const randomStep = Math.floor(Math.random() * (totalSteps + 1));
   const rawVal = Math.min(range.min + randomStep * step, range.max);
   ```
   (`floor + 1e-9` guards float error; the `Math.min` belt-and-suspenders covers `max === min`.)
   Keep the existing `decimals` rounding.
2. **Evaluate formulas with sample values in the health check** (questionQuality.ts parametric
   section ~:651): after the existing syntax/variable checks, evaluate
   `evaluateFormula(spec.answerFormula, midRangeSampleValues)` where each variable takes
   `min + (max-min)/2` (clamped per step as in step 1). If the result is not finite, push a fatal
   issue: `Parametric formula evaluates to NaN at sample values (var=...)`. Import `evaluateFormula`
   from `./parametricEngine` (check for import cycles — questionQuality ↔ parametricEngine; if
   circular, put the sample-eval helper in questionQuality itself using `tryEvaluateFormula`).
3. **Validate mcq_multi answers** (questionQuality.ts mcq_multi branch, after the empty check):
   for each element of `q.correctAnswer`, if no option matches via `normalizeOptionText`, push
   fatal: `Multi-select correct answer "X" does not match any of the provided options.` Mirror the
   mcq_single wording.
4. **Tests** — extend `src/lib/parametricEngine.test.ts` (or parametricEngine.translation.test.ts
   neighborhood, new file `parametricEngine.sampling.test.ts`): (a) sample 2,000 draws for
   min=0/max=1/step=0.4 — all values ≤ 1; (b) min=5/max=5/step=1 → only 5; (c) existing translation
   tests stay green. Extend `src/lib/questionQuality.test.ts`: (d) mcq_multi with stale option
   label → unhealthy; (e) all-valid multi → healthy; (f) formula `sqrt(m-n)` with sample m<n →
   unhealthy NaN issue.
5. **Verify**: `npx tsc -b`; `npm test`; `npm run build`. Note: stricter health may newly surface
   existing junk questions in Bank Health Audit — intended (same note as plan 003).

## Done criteria

- Sampling property tests pass; NaN formulas and unmatched mcq_multi answers are fatal issues.
- All existing tests still pass.

## Out of scope

Reworking `gradeMultiSelectAnswer` matching (set-equality is the documented contract); unit
conversion in numeric grading (product decision, recorded as not-a-defect).

## Escape hatch

If mid-range sample evaluation throws for legitimate formulas that use conditional logic on
variables (check the spec grammar in parametricEngine first), STOP and report — the health check
should flag genuinely broken math, not reject expressive templates.
