# Design Document

## Overview

Client-only changes, each made in the file that owns the behaviour. No IndexedDB schema version
changes: the two new `ExamSessionRecord` fields are optional and not indexed.

| Requirement | Files |
|---|---|
| 1 Re-roll marks | `src/components/ExamSessionView.tsx` |
| 2 Retake definition | `src/db/database.ts`, `src/components/ExamSetupView.tsx`, `src/App.tsx` |
| 3 Dwell on resume | `src/components/ExamSessionView.tsx` |
| 4 Retry missed | `src/App.tsx`, `src/components/ExamReviewView.tsx`, `src/db/database.ts`, `src/lib/labels.ts` |
| 5 Backup switches | `src/lib/backup/autoBackupCoordinator.ts`, `src/lib/backup/googleDriveSync.ts`, `src/components/SettingsView.tsx` |
| 6 Restore/import | `src/components/backup/RestoreModal.tsx`, `src/components/HomeView.tsx` |
| 7 Tutor Q | `src/components/StudyChatPanel.tsx`, `src/components/ChatCheckpoint.tsx`, `src/components/ChatFullscreenView.tsx`, `src/components/BankView.tsx`, `src/App.tsx` |
| 8 Pages | `src/hooks/useUIPrimitives.ts`, `src/components/BankView.tsx`, `src/components/ResumeExamCard.tsx` |
| 9 Copy | `README.md`, `PRODUCT.md`, `src/components/FeaturesView.tsx`, `src/components/StudyRoomPanel.tsx` |

## Architecture

### After a paper

```mermaid
flowchart LR
  Review[Review page] -->|Retry the N I missed| RM[handleRetryMissed]
  Review -->|New + missed first / New exam / Drill weak topics| RT[handleRetake]
  RM -->|bulkGet missed ids, instantiate, keep marks| P1[Practice paper, retry_missed]
  RT -->|selectQuestionsForExam with topics + blueprint| P2[New paper, briefedAt cleared]
  P1 --> Briefing
  P2 --> Briefing[Briefing card: clock waits for Begin]
```

### Automatic backups

```mermaid
flowchart TD
  Change[Dexie table hook / heartbeat / tab hidden] --> Flush[Coordinator.flush]
  Flush --> Payload[createFullBackupPayload]
  Payload --> Folder{Folder configured and switch on?}
  Folder -->|yes, permission granted| FW[exportBackupToDirectory]
  Folder -->|no| Skip[skip folder]
  Payload --> Drive[backgroundSyncToDrive]
  Drive -->|disabled / not connected / offline / throttled| NoOp
  Drive -->|token near expiry| Reconnect[status: reconnect needed, no popup]
  Drive -->|token fresh| Upload[uploadBackupToDrive with stored token]
```

## Components and Interfaces

- `ExamSessionRecord.topics?: string[]` — written by setup, read by retakes and retry-missed.
- `SelectionStrategy` gains `'retry_missed'`, labelled "Questions you missed".
- `ExamReviewView` prop `onRetryMissed?: () => void | Promise<void>`; the retake buttons share
  one busy flag and one inline error line.
- `backgroundSyncToDrive(payload, { force? })` in `googleDriveSync.ts` returns
  `'synced' | 'disabled' | 'not_connected' | 'offline' | 'throttled' | 'needs_reconnect'`, with
  `CLOUD_AUTOSYNC_STORAGE_KEY` and `CLOUD_AUTOSYNC_MIN_INTERVAL_MS = 10 min` exported.
- The Coordinator reads `getSavedDirectoryConfig()`; the folder switch writes both
  `autoExportOnExamComplete` and `autoExportOnBankChange`, and "off" means both are `false`.
- `ChatCheckpoint` reports completion from an effect on the shared answer state.
- `StudyChatPanel` mirrors `isOverSpendCap` in a ref read by `handleSend`, and tracks
  `online`/`offline` events.
- `ChatFullscreenView` uses the shared `useDialogFocusTrap` for the drawer.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Re-roll preserves the paper's scoring fields

*For any* blueprint item and any parametric re-instantiation, the re-rolled item's marks,
penalty, section fields and flag equal the original item's.

**Validates: Requirements 1.1**

### Property 2: Retry-missed is exactly the missed set

*For any* finished paper, the retry paper's question ids equal the set of missed question ids
still present in the bank, and its total marks equal the sum of those items' original marks.

**Validates: Requirements 4.2**

### Property 3: Background Drive sync never prompts

*For any* stored auth whose token expires within 5 minutes, `backgroundSyncToDrive` returns
`needs_reconnect` without calling the network or the GIS token client.

**Validates: Requirements 5.3**

### Property 4: Folder switch off means no folder write

*For any* directory config with both auto-export flags `false`, a Coordinator flush never calls
`exportBackupToDirectory`.

**Validates: Requirements 5.1**

### Property 5: Overwrite restore requires the safety copy

*For any* restore with strategy overwrite where the safety export throws, no table is cleared or
written.

**Validates: Requirements 6.1**

### Property 6: Spend cap blocks every send

*For any* send path while the bank's chat spend is at or above the cap, no request is sent.

**Validates: Requirements 7.1**

## Error Handling

- Retake and retry-missed throw plain-language errors; the review shows them in a
  `role="alert"` line and re-enables the buttons.
- Drive failures in the background are logged and reflected in the Drive status; they never fail
  the folder backup.
- Overwrite restore without a safety copy throws before the restore step.

## Testing Strategy

The project rule for this round was no new test files. Verification:

- Gates: `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run` (1,551 tests),
  `npx vite build`, `check:tokens`, `check:size`, `check:offline`, `npm audit --omit=dev`.
- Browser (headless Chromium, desktop and 390 px): re-roll on a 5-mark Section C item kept "+5";
  "Retry the 11 I missed" opened an 11-question, 31-mark untimed practice paper labelled
  "Questions you missed"; Bank Actions lists "Ask Tutor Q about this bank" and the chat's Back
  returned to the bank; Settings showed the new switches and copy.

## Known limits

- Background Drive sync only runs within about an hour of a sign-in; after that the student
  presses "Sync now" once (browsers block sign-in popups without a click).
- The offline notice sits in the composer, so it is not shown while Tutor Q is asking for a key.
- Retry-missed papers are untimed by design; a timed variant would be a setup option.

