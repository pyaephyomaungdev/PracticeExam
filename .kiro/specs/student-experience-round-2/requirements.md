# Requirements Document

## Introduction

Round 2 of the 2026-11-07 audit (`reports/issue-audit-2026-11-07.md`): close the open exam,
backup, import and Tutor Q issues that are not covered by the sibling specs, and add the student
features the audit listed as gaps. The goal is a simpler, more honest study loop for students:
fewer waits, clear next steps after a paper, settings that do what they say, and a tutor that
explains why it cannot answer instead of failing silently.

Sibling specs in `.kiro/specs/` cover the other round-2 tracks: `issue-audit-worker-fixes`
(worker errors, rooms, streaming, artifact CSP), `offline-precache-hardening` (service worker,
CSP policy, CI), `generator-studio-audit-fixes` (compile pipeline) and `privacy-data-claims`
(legal copy).

## Glossary

- **Paper**: an `ExamSessionRecord` and its instantiated items.
- **Blueprint item**: an item whose marks, penalty and section were stamped from the setup
  blueprint (`stampSection` in `src/lib/parametricEngine.ts`).
- **Re-roll**: the "New numbers" action on a parametric item (`runMutateCurrentParametric`).
- **Retake**: a new paper built from a finished one (`handleRetake` in `src/App.tsx`).
- **Retry missed**: a practice paper of exactly the questions missed on one finished paper.
- **Coordinator**: `AutoBackupCoordinator` in `src/lib/backup/autoBackupCoordinator.ts`.
- **Tutor Q**: the study chat (`StudyChatPanel.tsx`, full page `ChatFullscreenView.tsx`).

## Requirements

### Requirement 1: A re-roll keeps the paper's marks

**User Story:** As a student, I want new numbers on a question without changing what it is worth,
so that full marks stay reachable.

#### Acceptance Criteria

1. WHEN a student re-rolls a blueprint item, THE exam SHALL keep the item's `marks`,
   `negativeMarks`, `sectionId`, `sectionLabel`, `sectionTitle` and `flagged` values.
2. THE re-rolled item SHALL get new parametric values and a new rendered stem.

### Requirement 2: Retakes stay on the same paper definition

**User Story:** As a student who drilled one topic, I want a retake to stay on that topic, and
every new paper to start on its briefing, so that the countdown only starts when I am ready.

#### Acceptance Criteria

1. WHEN exam setup creates a paper scoped to topics, THE paper SHALL record them in `topics`.
2. WHEN a student retakes a paper, THE retake SHALL be selected with the same `topics` and
   blueprint.
3. THE retake SHALL clear `briefedAt` and `itemDwellSec`, so it opens on the briefing card and
   reports only its own time analytics.

### Requirement 3: Per-item time survives a resume

**User Story:** As a student who reloads mid-paper, I want the time-per-question panel to cover
the whole paper.

#### Acceptance Criteria

1. WHILE a paper is in progress, THE autosave SHALL store a snapshot of per-item time that
   includes the open item.
2. WHEN a paper is resumed, THE exam SHALL continue from the saved per-item time.
3. THE finalize step SHALL still commit the open item exactly once.

### Requirement 4: Retry exactly what I missed

**User Story:** As a student reading my results, I want one button that gives me the questions I
got wrong, with new numbers, so that my next practice targets my mistakes.

#### Acceptance Criteria

1. WHEN a finished paper has missed items, THE review SHALL show a primary
   "Retry the N I missed" action, before "New + missed first" and "New exam".
2. WHEN the student chooses it, THE app SHALL create an untimed practice paper of exactly the
   missed questions still in the bank, in a new order, with fresh parametric values, keeping each
   item's original marks and penalty, with strategy `retry_missed` ("Questions you missed").
3. IF no missed question is left in the bank, THEN THE review SHALL show an inline error and SHALL
   NOT create a paper.

### Requirement 5: Backup switches do what they say

**User Story:** As a student, I want "back up automatically" to really back up, and turning it off
to really stop, so that I can trust my data is safe.

#### Acceptance Criteria

1. THE folder card SHALL show one switch, "Back up to this folder automatically after changes",
   and THE Coordinator SHALL skip the folder export when it is off.
2. WHILE Google Drive is connected and "Sync to Google Drive automatically after changes" is on,
   THE Coordinator SHALL upload a backup after changes, at most once every 10 minutes, only when
   online.
3. IF the Google token is missing or expires within 5 minutes, THEN THE Coordinator SHALL NOT open
   a sign-in popup, and SHALL mark the Drive status "reconnect needed".
4. IF the Drive upload fails, THEN THE folder backup result SHALL NOT be marked as failed.
5. THE Settings copy SHALL state that the Drive file is not encrypted by the app.

### Requirement 6: Restore and import never lose data silently

**User Story:** As a student restoring or importing, I want the app to refuse anything that could
silently delete or move my questions.

#### Acceptance Criteria

1. IF the pre-restore safety copy fails and the strategy is overwrite, THEN THE restore SHALL stop
   with a message and SHALL NOT change any table.
2. WHEN an imported bank's question ids belong to another bank, THE import SHALL give that bundle
   fresh ids.
3. WHEN a full app backup (`{ meta, data }`) is chosen in Home's Import, THE app SHALL open the
   restore dialog with it instead of failing.
4. WHEN an import changed or dropped questions, THE import dialog SHALL list up to 10 reasons.

### Requirement 7: Tutor Q is honest and reachable

**User Story:** As a student, I want Tutor Q to be easy to find and to tell me plainly why it
cannot answer.

#### Acceptance Criteria

1. THE spend cap SHALL be enforced on every send path (Send, Retry, Resend, suggestions,
   teach-back, checkpoint follow-ups), with a message.
2. WHILE the browser is offline, Tutor Q SHALL show an offline notice and SHALL NOT send.
3. WHEN a checkpoint is completed in the artifact preview, THE result SHALL be recorded once.
4. THE bank page SHALL offer "Ask Tutor Q about this bank" in Bank Actions, and the full-page
   chat's Back SHALL return to the page the student came from.
5. WHILE the mobile conversation drawer is open, Tab SHALL stay inside it, Escape SHALL close it,
   and focus SHALL return to its opener.

### Requirement 8: Faster, simpler pages

**User Story:** As a student moving between pages, I want no artificial waiting and one clear
action per page.

#### Acceptance Criteria

1. THE minimum logo-loader time SHALL be 450 ms (was 1,500 ms).
2. THE bank page SHALL have one primary "Take an exam" action; the empty attempts state SHALL
   not repeat it.
3. WHEN a bank has more than 8 finished papers, THE bank page SHALL offer "Show all N attempts".
4. WHILE a begun timed paper is listed on the Resume card, its remaining time SHALL refresh at
   least every 30 seconds.

### Requirement 9: Product copy matches the code

#### Acceptance Criteria

1. THE README, PRODUCT.md, FeaturesView and the Study Room panel SHALL describe Study Room
   storage, seat count, CI steps and the dev server as implemented.

