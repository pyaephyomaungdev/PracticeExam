# Implementation Plan: Student AI study tools

## Overview

Low-data mode and the single flashcard deck come first, because they need nothing from the other
specs. Then trends (once past-paper items exist), the answer check and the full-marks coach (once
the profile and prompt registry exist), the glossary, and finally the toolbelt default, which
waits for harness data.

## Tasks

- [ ] 1. Low-data mode
  - [ ] 1.1 Setting, Save-Data and slow-connection suggestion, and per-reply data estimate
    - _Requirements: 6.1, 6.2, 6.3_
  - [ ] 1.2 Low-data request options for Tutor Q and study aids: text only, lower `max_tokens`,
    cheaper model
    - _Requirements: 6.1_
  - [ ] 1.3 Offline draft with "Send now" when back online
    - _Requirements: 6.4_

- [ ] 2. One deck, one quiz format
  - [ ] 2.1 Route all flashcard entry points to the SM-2 deck
    - _Requirements: 1.4_
  - [ ] 2.2 Render `pe:quiz` and Forge lesson quizzes through `ChatCheckpoint`
    - _Requirements: 1.4_

- [ ] 3. Past-paper topic trends
  - [ ] 3.1 `src/lib/pastPaperTrends.ts` and the rename map
    - _Requirements: 3.1, 3.4_
  - [ ] 3.2 Trends table on the bank page and "Practise the most frequent topics"
    - _Requirements: 3.1, 3.2, 3.3_
  - [ ]* 3.3 Property test for Property 2
    - _Requirements: 3.1, 3.4_

- [ ] 4. On-demand study aids and full-marks coach
  - [ ] 4.1 `/api/study-aid` with registry prompts per kind, including `coach@1`
    - _Requirements: 1.2, 5.2, 5.3_
  - [ ] 4.2 `studyAids` cache (Dexie version 7) with cost preview
    - _Requirements: 1.2, 5.4_
  - [ ] 4.3 "How to get full marks" on the review page; verification gate on coach output
    - _Requirements: 5.1, 5.4_
  - [ ]* 4.4 Property test for Property 3
    - _Requirements: 1.2, 5.4_

- [ ] 5. Check my written answer (beta)
  - [ ] 5.1 `/api/answer-check` (`answer-check@1`), student key only, photo compression and cost
    preview
    - _Requirements: 2.2, 2.3, 2.5_
  - [ ] 5.2 Client checks of the result and the `answerChecks` store; side-by-side view
    - _Requirements: 2.1, 2.3, 2.4_
  - [ ] 5.3 `answer-check` harness suite with consented samples; remove "beta" when it passes
    - _Requirements: 2.6_
  - [ ]* 5.4 Property tests for Properties 1 and 5
    - _Requirements: 2.2, 2.4_

- [ ] 6. Glossary
  - [ ] 6.1 `/api/glossary` (`glossary@1`) and candidate extraction; entries stored on the bank
    - _Requirements: 4.1, 4.4_
  - [ ] 6.2 Edit, add and delete entries; send entries to flashcards
    - _Requirements: 4.2_
  - [ ] 6.3 Pass glossary terms to compile, translation and Tutor Q prompts
    - _Requirements: 4.3_

- [ ] 7. Toolbelt presets
  - [ ] 7.1 Three presets with "Customise" for the existing switches
    - _Requirements: 1.1_
  - [ ] 7.2 `study-aids` harness comparison; switch the default only if it passes
    - _Requirements: 1.3_

- [ ] 8. Checkpoint
  - Run all gates and `npm run eval`
  - Browser checks: phone photo answer check, trends, low-data mode on a throttled connection,
    offline draft
  - Privacy Policy lines for the answer check and glossary

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "3.1", "7.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "3.2", "3.3", "4.1", "6.1"] },
    { "id": 2, "tasks": ["4.2", "5.1", "6.2", "6.3"] },
    { "id": 3, "tasks": ["4.3", "4.4", "5.2", "5.4"] },
    { "id": 4, "tasks": ["5.3", "7.2"] },
    { "id": 5, "tasks": ["8"] }
  ]
}
```

Why tasks wait for each other:

- 3.1 needs past-paper items from `curriculum-aware-past-exams` (task 7.1 there).
- 4.1, 5.1 and 6.1 need the prompt registry (`ai-quality-harness` task 5.1).
- 4.3 needs the verification gate (`ai-quality-harness` task 6).
- 5.3 and 7.2 need the eval scaffolding.
- 1.2 builds on the setting from 1.1.

## Notes

- Tasks marked with `*` are optional.
