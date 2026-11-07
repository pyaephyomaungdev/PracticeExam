# Implementation Plan: Student experience, round 2

## Overview

Exam correctness first (it changes what scores mean), then backups and data safety, then the
student features and Tutor Q, then copy. Each task names the files it touched. The rule for this
round was no new test files, so verification uses the existing gates and browser checks.

## Tasks

- [x] 1. Keep scoring fields on a re-roll
  - [x] 1.1 Copy marks, penalty, section fields and flag onto the re-rolled item in
    `runMutateCurrentParametric` (`ExamSessionView.tsx`)
    - _Requirements: 1.1, 1.2_

- [x] 2. Make retakes reuse the paper definition
  - [x] 2.1 Add optional `topics` to `ExamSessionRecord` and write it in `ExamSetupView.start()`
    - _Requirements: 2.1_
  - [x] 2.2 Pass `topics` to `selectQuestionsForExam` in `handleRetake`; clear `briefedAt` and
    `itemDwellSec` on the retake (`App.tsx`)
    - _Requirements: 2.2, 2.3_

- [x] 3. Keep per-item time across a resume
  - [x] 3.1 Seed `dwellMapRef` from `session.itemDwellSec` and add a dwell snapshot to the
    autosave payload (`ExamSessionView.tsx`)
    - _Requirements: 3.1, 3.2, 3.3_

- [x] 4. Retry exactly what was missed
  - [x] 4.1 Add `'retry_missed'` to `SelectionStrategy` and its label
    - _Requirements: 4.2_
  - [x] 4.2 Add `handleRetryMissed` in `ExamReviewRoute` (`App.tsx`)
    - _Requirements: 4.2, 4.3_
  - [x] 4.3 Add the primary "Retry the N I missed" button and route it through the shared busy
    flag and error line (`ExamReviewView.tsx`)
    - _Requirements: 4.1, 4.3_

- [x] 5. Make the backup switches real
  - [x] 5.1 Add `backgroundSyncToDrive`, `isCloudAutoSyncEnabled` and the constants
    (`googleDriveSync.ts`)
    - _Requirements: 5.2, 5.3_
  - [x] 5.2 Read the folder config and the switch in `Coordinator.flush`, then run the Drive step
    without letting it fail the folder result (`autoBackupCoordinator.ts`)
    - _Requirements: 5.1, 5.2, 5.4_
  - [x] 5.3 Replace the two folder switches with one, relabel the Drive switch with its limits,
    and correct the "encrypted" copy (`SettingsView.tsx`)
    - _Requirements: 5.1, 5.2, 5.5_

- [x] 6. Never lose data silently on restore or import
  - [x] 6.1 Stop an overwrite restore when the safety copy fails (`RestoreModal.tsx`)
    - _Requirements: 6.1_
  - [x] 6.2 Fresh ids for bundles whose question ids belong to another bank; send full backups
    to the restore dialog; list up to 10 import reasons (`HomeView.tsx`)
    - _Requirements: 6.2, 6.3, 6.4_

- [x] 7. Tutor Q
  - [x] 7.1 Enforce the spend cap and the offline check inside `handleSend`; show the offline
    notice (`StudyChatPanel.tsx`)
    - _Requirements: 7.1, 7.2_
  - [x] 7.2 Report checkpoint completion from an effect (`ChatCheckpoint.tsx`)
    - _Requirements: 7.3_
  - [x] 7.3 "Ask Tutor Q about this bank" in Bank Actions; Back returns to the previous page;
    drawer uses `useDialogFocusTrap` (`BankView.tsx`, `App.tsx`, `ChatFullscreenView.tsx`)
    - _Requirements: 7.4, 7.5_

- [x] 8. Faster, simpler pages
  - [x] 8.1 `MIN_LOGO_LOAD_MS` 1,500 → 450 ms (`useUIPrimitives.ts`)
    - _Requirements: 8.1_
  - [x] 8.2 Remove the duplicate CTA and add "Show all N attempts" (`BankView.tsx`)
    - _Requirements: 8.2, 8.3_
  - [x] 8.3 30-second refresh for live countdowns on the Resume card (`ResumeExamCard.tsx`)
    - _Requirements: 8.4_

- [x] 9. Copy matches the code
  - [x] 9.1 README (stack, dev server, CI, Study Rooms deploy note), PRODUCT.md (Study Rooms),
    FeaturesView seat count, Study Room panel note
    - _Requirements: 9.1_

- [x] 10. Checkpoint: gates and browser checks
  - `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`, `npx vite build`,
    `check:tokens`, `check:size`, `check:offline`, `npm audit --omit=dev --audit-level=high`
  - Browser: re-roll marks, retry-missed paper, Tutor Q entry and Back, Settings switches

- [ ] 11. Follow-ups
  - [ ] 11.1 Live check of background Drive sync with a real Google client id
    - _Requirements: 5.2, 5.3_
  - [ ] 11.2 Decide the deploy topology for Study Rooms (bind `ROOM_DO` to Pages, or move the SPA
    onto the Worker with static assets and no `_redirects`); see README
    - _Requirements: 9.1_
  - [ ] 11.3* Property tests for Properties 1–6 in design.md once new test files are allowed
    - _Requirements: 1.1, 4.2, 5.1, 5.3, 6.1, 7.1_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "4.1", "5.1", "6.1", "7.2", "8.1", "9.1"] },
    { "id": 1, "tasks": ["2.2", "4.2", "5.2", "6.2", "7.1", "8.2", "8.3"] },
    { "id": 2, "tasks": ["4.3", "5.3", "7.3"] },
    { "id": 3, "tasks": ["10"] },
    { "id": 4, "tasks": ["11.1", "11.2", "11.3"] }
  ]
}
```

Task 2.2 reads the `topics` field from 2.1, and 4.2 uses the strategy added in 4.1. Task 5.2
calls the helper from 5.1, and 5.3 relabels the switches the Coordinator now reads. Task 7.3
adds the bank-page entry that `App.tsx` wires to the chat route.

## Notes

- Tasks marked with `*` are optional.

