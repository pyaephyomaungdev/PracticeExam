# Requirements: Parametric Exam Compiler & Offline Engine

## Introduction

Practice Exam compiles multi-format study materials into a local-first Question Bank once via AI, enabling students to sit unlimited, 100% offline timed exams and practice sessions with freshly regenerated numerical parameters and step-by-step KaTeX derivations.

## Requirements

### Requirement 1: Multi-Format Client Ingestion
**User Story:** As a student, I want to upload PDFs, Word documents, Markdown, HTML, webpages, YouTube transcripts, or images of problem sets, so that all my study materials can be compiled into one Question Bank.

#### Acceptance Criteria
1. WHEN a user uploads `.pdf`, `.docx`, `.md`, `.txt`, or `.html` files, THE system SHALL extract text client-side in the browser without persisting raw files on a server.
2. WHEN a user provides a YouTube URL or webpage URL, THE system SHALL fetch and extract readable content through the stateless Hono proxy (`/api/youtube-transcript`, `/api/read-webpage`).
3. WHEN a user uploads images or scanned PDFs, THE system SHALL support multimodal Vision OCR extraction via `/api/vision-ocr`.

### Requirement 2: Compile-Once Multi-Agent Pipeline
**User Story:** As a student, I want AI to compile my materials into structured static and parametric questions with verified derivations once, so that I do not pay per-session AI costs during exam practice.

#### Acceptance Criteria
1. WHEN compiling a Question Bank, THE system SHALL display a live token and cost estimate before invoking `/api/generate-questions`.
2. WHEN generating questions, THE system SHALL support Multiple Choice (single/multi), True/False, Numerical/Calculation (with tolerance), and Parametric Templates with variable generators.
3. WHERE bilingual or Myanmar output is selected, THE system SHALL support structured English, Myanmar, or Bilingual (English terms + Myanmar step-by-step explanations) fields via `/api/translate-questions`.

### Requirement 3: Offline Exam & Practice Execution
**User Story:** As a student, I want to take timed mock exams and untimed practice sessions offline with fresh numbers on every attempt, so that I master problem-solving rather than memorizing option letters.

#### Acceptance Criteria
1. WHILE taking an exam or practice session, THE system SHALL execute 100% offline using Question Banks stored in browser IndexedDB (Dexie).
2. WHEN starting a new attempt on a parametric question, THE system SHALL re-roll parameter values, compute exact formula-driven answers, and interpolate step-by-step KaTeX solutions locally.
3. WHEN a timed paper is in progress, THE countdown timer SHALL run on wall-clock time and auto-submit on expiry; practice sessions SHALL allow pausing.
4. WHEN an exam is graded, THE system SHALL show instant results and step-by-step derivations for every question regardless of whether the answer was right or wrong.

### Requirement 4: Local-First Ownership & Peer Sharing
**User Story:** As a student, I want full ownership of my Question Banks and the ability to share them with classmates without creating an account.

#### Acceptance Criteria
1. THE system SHALL require no user accounts and store no personal study data on backend databases.
2. THE system SHALL support portable JSON Question Bank export/import, Anki `.tsv` export, automatic local backup snapshots, and opt-in File System Access API / Google Drive sync.
3. WHEN classmates share a bank in Study Rooms (`/api/rooms`), THE Hono Durable Object (`RoomStoreDO`) SHALL coordinate ephemeral room access with a 6-hour TTL.
