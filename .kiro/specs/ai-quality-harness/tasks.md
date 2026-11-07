# Implementation Plan: AI quality harness

## Overview

The eval scaffolding and the first fixtures come first, because specs 1 and 2 need them to tune
their thresholds. Next are the prompt registry and provenance, then the verification gate and
needs-review queue, then the second opinion, the feedback loop and model choice from data.

## Tasks

- [ ] 1. Eval scaffolding
  - [ ] 1.1 `evals/` layout, `vitest.eval.config.ts`, the `npm run eval` script (replay, `fetch`
    stubbed to fail) and the `eval:live` script with a budget guard
    - _Requirements: 6.1, 6.2, 6.3, 13.1_
  - [ ] 1.2 Scorecard writer and schema; baseline handling
    - _Requirements: 7.2, 7.3_
  - [ ] 1.3 Add `npm run eval` to CI after the unit tests
    - _Requirements: 6.2_

- [ ] 2. Fixtures for specs 1 and 2
  - [ ] 2.1 `evals/tools/renderPages.ts`: Myanmar and English pages from known text with OFL fonts,
    plus noise levels
    - _Requirements: 6.4_
  - [ ] 2.2 Zawgyi/Unicode pairs, including Shan and Mon negatives
    - _Requirements: 6.4_
  - [ ] 2.3 Synthetic exam headers per taxonomy system with expected profiles
    - _Requirements: 6.4_
  - [ ] 2.4 Recorded search responses with expected match levels
    - _Requirements: 6.4, 6.5_

- [ ] 3. Suites for specs 1 and 2
  - [ ] 3.1 `ocr-myanmar`, `zawgyi`, `profile-detection` and `research-targeting` suites with
    their metrics
    - _Requirements: 6.1, 7.1_

- [ ] 4. First baseline
  - Live run of the suites from task 3 with the default models
  - Commit the scorecards as the baseline
  - _Requirements: 7.2, 7.3_

- [ ] 5. Prompt registry and provenance
  - [ ] 5.1 Move every system prompt into `worker/prompts/` with id and version; snapshot test
    - _Requirements: 2.1, 2.2_
  - [ ] 5.2 Return `promptRef` from every model call; store `Provenance` on questions, OCR pages,
    translations, artifacts and replies
    - _Requirements: 1.1, 1.2, 2.3_
  - [ ] 5.3 Store `CompileRunSummary` on the bank (last 20)
    - _Requirements: 1.3_

- [ ] 6. Verification gate
  - [ ] 6.1 `src/lib/verify/` modules: parametric, numeric, mcq, duplicates, script, grounding; fix
    the unit check so it can report `mismatch`
    - _Requirements: 3.1, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [ ] 6.2 `evaluateFormula` returns `null`; re-sample or skip; never grade as 0
    - _Requirements: 3.2_
  - [ ] 6.3 Wire `runGate` into `compileRunner.ts`; drop empty stems instead of inventing text;
    count the outcomes
    - _Requirements: 3.9, 3.10_
  - [ ]* 6.4 Property tests for Properties 1, 2, 6 and 7
    - _Requirements: 3.2, 3.6, 3.10, 1.3_

- [ ] 7. Needs-review queue
  - [ ] 7.1 Bank-page list with Accept, Edit and Delete; `reviewStatus` read by
    `isQuestionHealthy`; practice note
    - _Requirements: 5.1, 5.2_

- [ ] 8. Second opinion
  - [ ] 8.1 `/api/verify-answers` route (`verify@1`), student key only, 10 per request
    - _Requirements: 4.1_
  - [ ] 8.2 "Double-check answers" option with cost preview; compare using `answerMatching`;
    disagreements become needs review
    - _Requirements: 4.2, 4.3, 13.2_
  - [ ] 8.3 `generation-quality` suite run with and without the second opinion; set the default
    from the result
    - _Requirements: 4.4, 7.1_

- [ ] 9. Translation and Tutor Q suites
  - [ ] 9.1 `translation` suite (wrong script, structure, untranslated)
    - _Requirements: 6.1, 7.1_
  - [ ] 9.2 `tutor-behaviour` suite with a pinned judge and versioned rubric; human agreement on
    30 items before use
    - _Requirements: 8.1, 8.2, 9.1_

- [ ] 10. Feedback and model choice
  - [ ] 10.1 Report reasons, tutor reply ratings, "Regenerate this question", "Export feedback
    file"
    - _Requirements: 11.1, 11.2, 11.3, 11.4_
  - [ ] 10.2 Language-quality signal in `modelRecommender.ts` from `scorecards/latest.json`
    - _Requirements: 10.1, 10.2_
  - [ ] 10.3 Remove "100% mathematical accuracy" and any other quality claim without a scorecard
    - _Requirements: 12.1, 12.2_

- [ ] 11. Checkpoint
  - Run all gates plus `npm run eval`
  - Compare a live run with the baseline
  - Browser check of the needs-review queue and the double-check option

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "2.3", "2.4", "5.1", "10.3"] },
    { "id": 1, "tasks": ["1.2", "1.3", "3.1", "5.2", "6.1", "6.2"] },
    { "id": 2, "tasks": ["4", "5.3", "6.3", "6.4", "10.1"] },
    { "id": 3, "tasks": ["7.1", "8.1", "9.1"] },
    { "id": 4, "tasks": ["8.2", "9.2", "10.2"] },
    { "id": 5, "tasks": ["8.3"] },
    { "id": 6, "tasks": ["11"] }
  ]
}
```

The waves run in that order for these reasons:

- The suites (task 3) need the scaffolding (1.1) and the fixtures (task 2).
- The baseline (task 4) needs the suites.
- Run summaries (5.3) and gate wiring (6.3) need provenance (5.2) and the gate modules (6.1).
- The second-opinion default (8.3) needs the route (8.1), the option (8.2) and a generation suite.
- The recommender signal (10.2) needs committed scorecards.

## Notes

- Tasks marked with `*` are optional.
- Tasks 1–4 should land before specs 1 and 2 tune their thresholds.
