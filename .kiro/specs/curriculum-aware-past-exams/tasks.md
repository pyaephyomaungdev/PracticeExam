# Implementation Plan: Curriculum-aware past exams

## Overview

The honest-research fixes go first, because they stop international papers leaking in even
before detection exists. Then the profile (taxonomy, rules, card), then research and generation
wired to it, then past papers, provenance and Tutor Q.

## Tasks

- [ ] 1. Stop the international leak
  - [ ] 1.1 Keep letters in every script in `webSearchTool.ts` (no ASCII strip), and stop dropping
    "exam" and "university" from queries
    - _Requirements: 5.2_
  - [ ] 1.2 `verifyCitedUrls`: drop model-supplied URLs that are not in citations or public results
    - _Requirements: 6.2_
  - [ ] 1.3 Respect a 0% blend (`?? 50`); don't present the fallback digest as research; remove
    index-based `past_exam_web` labels and round-robin references in `compileRunner.ts`
    - _Requirements: 7.2, 7.3, 7.4_
  - [ ] 1.4 Reset the cached digest when the materials or settings change
    - _Requirements: 7.5_

- [ ] 2. Profile model and taxonomy
  - [ ] 2.1 `src/lib/curriculum/taxonomy.ts` with the Myanmar, international and generic systems
    and the cue seeds from the design
    - _Requirements: 12.1, 12.2, 12.3_
  - [ ] 2.2 `src/lib/curriculum/profile.ts`: types, rule stage, `mergeProfiles`
    - _Requirements: 1.1, 1.2, 1.4_
  - [ ]* 2.3 Property tests for Properties 1, 2 and 7
    - _Requirements: 1.1, 1.4, 2.3_
  - [ ] 2.4 Document-role detection
    - _Requirements: 3.1, 3.2_

- [ ] 3. AI classification
  - [ ] 3.1 `/api/source-profile` route with prompt `source-profile@1`, limits and sanitizer
    - _Requirements: 1.3, 13.2_
  - [ ] 3.2 Client call when the rules leave key fields unknown or conflicting; excerpt notice
    - _Requirements: 1.3, 13.3_

- [ ] 4. Studio profile card
  - [ ] 4.1 `SourceProfileCard`: summary, Edit, Confirm, conflict list, required confirmation below
    0.7
    - _Requirements: 2.1, 2.2, 2.3_
  - [ ] 4.2 Store the profile on the bank; edit it in bank details; include it in export and import
    (`bankImport.ts`)
    - _Requirements: 2.4, 13.4_

- [ ] 5. Profile-aware research
  - [ ] 5.1 `profile` field in types and guards; `buildResearchQueries`; Wikipedia host by
    language; course-code catalog only on an institution match
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [ ] 5.2 Research prompt with profile and per-source classification; `user_location`;
    trusted-sites `allowed_domains`
    - _Requirements: 5.5, 5.6, 6.1_
  - [ ] 5.3 `classifyMatch`, strict mode, `matchSummary`, "Include other countries" with a 20% cap,
    match badges
    - _Requirements: 6.3, 6.4, 6.5, 6.6_
  - [ ] 5.4 Honest no-match notice
    - _Requirements: 7.1_
  - [ ]* 5.5 Property tests for Properties 3, 4 and 5
    - _Requirements: 5.2, 6.2, 6.4_

- [ ] 6. Profile-aware generation
  - [ ] 6.1 `buildContextBlock` and a persona chosen by stage in `orchestrator.ts`; terminology rule;
    no "official" claims without official papers
    - _Requirements: 8.1, 8.3, 8.4_
  - [ ] 6.2 Default the output language from the language of instruction
    - _Requirements: 8.2_
  - [ ]* 6.3 Property test for Property 6
    - _Requirements: 7.1, 7.2, 7.4_

- [ ] 7. Past papers
  - [ ] 7.1 `segmentPastPaper` and the item editor
    - _Requirements: 4.1_
  - [ ] 7.2 Items as style examples in generation; topic-by-year data
    - _Requirements: 4.2, 4.3_
  - [ ] 7.3 Opt-in import with attribution and verified worked solutions; copyright reminder for
    Study Rooms
    - _Requirements: 4.4, 4.5_
  - [ ] 7.4 `deriveBlueprintFromPastPapers` in Exam Setup
    - _Requirements: 9.1, 9.2_

- [ ] 8. Provenance and Tutor Q
  - [ ] 8.1 `QuestionRecord.sourceRef`, required in generation, shown in review
    - _Requirements: 10.1, 10.2_
  - [ ] 8.2 Profile in the Tutor Q context and prompt; `web_search` keeps Burmese and sends hints
    - _Requirements: 11.1, 11.2, 11.3_

- [ ] 9. Checkpoint
  - Run all gates
  - Harness suites: profile detection, research targeting, sourceRef coverage (spec 3)
  - Browser check with a Myanmar Grade 12 sample and a university sample
  - Privacy Policy line for profile classification
  - _Requirements: 13.4_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4", "2.1"] },
    { "id": 1, "tasks": ["2.2", "2.4", "3.1"] },
    { "id": 2, "tasks": ["2.3", "3.2", "4.1", "5.1"] },
    { "id": 3, "tasks": ["4.2", "5.2", "6.1", "6.2", "7.1"] },
    { "id": 4, "tasks": ["5.3", "5.5", "6.3", "7.2", "8.1"] },
    { "id": 5, "tasks": ["5.4", "7.3", "7.4", "8.2"] },
    { "id": 6, "tasks": ["9"] }
  ]
}
```

Notes on the order:

- Task 2.2 needs the taxonomy (2.1).
- Tasks 3.2 and 4.1 need the profile type.
- Research (5.x) and generation (6.x) need the profile wire format from 5.1.
- Past-paper import (7.3) needs the harness verification gate.
- Tutor Q (8.2) needs the stored profile (4.2).

## Notes

- Tasks marked with `*` are optional.
- Text input comes normalized from `myanmar-scanned-pdf-ingestion` task 1.1.
