# Implementation Plan: Privacy and landing data claims (audit finding 4)

## Overview

Verify each data fact in the code first, then rewrite the copy from those facts. The project rule
for this change was no new test files and no commits, so verification uses the existing gates and
the change is left in the working tree of `fix/ui-ux-audit-2026-11-07`.

## Tasks

- [x] 1. Verify the data facts in the code
  - [x] 1.1 Study Rooms: stored fields, 6-hour TTL, alarm and close path, visibility by code, bank
    payload contents
    - `worker/tools/studyRoom.ts`, `worker/tools/roomStore.do.ts`, `worker/index.ts`,
      `src/components/StudyRoomPanel.tsx`, `src/components/BankView.tsx`
    - _Requirements: 2.1, 2.2, 2.3, 2.4_
  - [x] 1.2 AI routes, what each sends, and which need an own key; exam-time AI calls
    - `worker/index.ts`, `StudyChatPanel.tsx`, `ForgeStudioPanel.tsx`, `useOnDemandTranslations.ts`,
      `ExamSessionView.tsx`, `src/lib/learnerMemory.ts`
    - _Requirements: 1.2, 1.3, 1.4_
  - [x] 1.3 The proxy keeps no AI traffic (no KV, D1, R2 or cache outside rooms)
    - _Requirements: 1.1_
  - [x] 1.4 Rate limiting: buckets, IP key, binding window, `shared: false` skips
    - `worker/tools/guards.ts`, `wrangler.toml`
    - _Requirements: 4.1, 4.2, 4.3_
  - [x] 1.5 Direct browser calls: OpenRouter key check and model list, Google sign-in and Drive,
    chat embeds; fonts and KaTeX self-hosted; no analytics or cookies
    - _Requirements: 3.1, 3.2, 3.3, 5.5_
  - [x] 1.6 Backups: folder auto-export, safety copy, Drive upload contents, no encryption,
    disconnect behaviour
    - _Requirements: 5.3_

- [x] 2. Rewrite `src/components/PrivacyView.tsx`
  - [x] 2.1 Summary: three ways material leaves the device; grading local; AI in exams only with an
    own key
    - _Requirements: 1.1, 1.3, 1.5_
  - [x] 2.2 Device list: Study Mode content, Study Room details, Google sign-in token
    - _Requirements: 5.4_
  - [x] 2.3 AI section: compile inputs, other AI features, exam-time AI actions, no storage
    - _Requirements: 1.2, 1.4_
  - [x] 2.4 New Study Rooms section
    - _Requirements: 2.1, 2.2, 2.3, 2.4_
  - [x] 2.5 API key section: direct key check, shared key only for compiling
    - _Requirements: 5.2_
  - [x] 2.6 Web tools section: Tutor Q's tools
    - _Requirements: 3.1_
  - [x] 2.7 New Backups section
    - _Requirements: 5.3_
  - [x] 2.8 Third parties: add Google and embeds, remove Google Fonts and jsDelivr
    - _Requirements: 3.1, 3.2, 3.3_
  - [x] 2.9 Rate limiting, cookies, choices and young-user sections
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.1, 5.5_

- [x] 3. Correct the data statements in `src/components/LandingView.tsx`
  - [x] 3.1 Benefit 3, both FAQ answers and the ownership paragraph
    - _Requirements: 6.1, 6.2_
  - [x] 3.2 The two ownership cards, keeping their markup and item count
    - _Requirements: 6.1, 6.2, 6.3_

- [x] 4. Check `TermsView.tsx` and `FeaturesView.tsx` for repeated wrong data claims
  - None found; both files unchanged
  - _Requirements: 7.3_

- [x] 5. Set `LEGAL_UPDATED` to `'November 7, 2026'` in `src/lib/legal.ts`
  - _Requirements: 7.1, 7.2_

- [x] 6. Checkpoint: run the gates
  - `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`
  - _Requirements: 8.1, 8.2_

- [ ] 7. Follow-ups outside this change
  - [ ] 7.1 Owner or legal review of the new wording before release
    - _Requirements: 1.1, 2.1, 3.1_
  - [ ] 7.2 Align the other surfaces listed under Known limits in design.md (Settings backup text
    and switch, room panel note, PRODUCT.md, README, FeaturesView seat count)
    - _Requirements: 6.1_
  - [ ] 7.3* Add wiring tests for Properties 1–5 in design.md once new test files are allowed
    - _Requirements: 1.2, 2.1, 2.2, 3.1, 4.2_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4", "1.5", "1.6"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "3.1", "3.2", "4", "5"] },
    { "id": 2, "tasks": ["6"] },
    { "id": 3, "tasks": ["7.1", "7.2", "7.3"] }
  ]
}
```

The copy in tasks 2–5 is written from the facts verified in task 1. The checkpoint (6) runs after
all edits. The follow-ups (7) need the owner and fall outside the files this change may edit.

## Notes

- Tasks marked with `*` are optional.
- No commits were made.
