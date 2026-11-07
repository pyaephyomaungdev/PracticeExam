# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
React (Vite) + TypeScript + Tailwind CSS + Dexie.js (IndexedDB) for local-first client storage, with Hono + Cloudflare Workers as a stateless API proxy for OpenRouter.

## Users
University and high school students preparing for final exams. They have accumulated lecture notes, textbooks (PDF/DOCX/MD), past quizzes, discussion threads, and screenshots of problem sets, and need a rigorous, repeatable way to practice under realistic exam conditions and master step-by-step problem solving without paying expensive per-session AI costs. The app is public-facing (deployed openly, no account required) while every student's data stays personal to their own browser.

## Product Purpose
Transform raw study materials (textbooks, past quizzes, discussion notes, images) into a large, reusable, local-first Question Bank with parametric/variable question templates and detailed step-by-step solutions. Enable students to take customizable timed exams or untimed practice sessions offline, auto-grade answers instantly, inspect step-by-step derivations regardless of whether they answered right or wrong, and retry with freshly randomized questions and regenerated numerical parameters until exam-ready. Around that core, three confirmed pillars support the study loop: a per-question AI tutor (Study Chat), generated study aids (Study Forge), and peer sharing (Study Rooms).

## Positioning
Unlike chat-based AI study tools that burn tokens on every practice session or static flashcard apps that encourage rote memorization of fixed answers, this platform uses AI once via batch script generation (with cheap OpenRouter models) to compile both static conceptual items and executable parametric question templates into the student's browser (IndexedDB). Every subsequent exam attempt runs 100% offline with zero AI latency or cost, dynamically mutating numbers, shuffling distractors, targeting weak/unseen topics, and computing exact step-by-step solutions on the fly. The AI-assist pillars (tutor, forge, rooms) serve that loop — they are study-time conveniences, never runtime dependencies of an exam.

## Operating Context
Students use the app on desktop or laptop browsers during study blocks and exam crunch weeks, and on phones when revising between classes. They upload multi-format course files (PDF, DOCX, Markdown, pasted discussion text, or images/screenshots), configure which question types and output language (e.g., English or Myanmar explanations) they want generated, run a batch generation script via the Hono OpenRouter proxy (or their own OpenRouter key), and then repeatedly sit timed mock exams, review step-by-step math/code solutions rendered in KaTeX, and export/import JSON question banks with classmates.

## Capabilities and Constraints
- **Local-First Architecture (No Backend DB / No Auth)**: All materials, question banks, parametric templates, exam sessions, and historical scores live in IndexedDB (`Dexie.js`).
- **Multi-Format Client Ingestion**: Browser-side extraction for PDF (`pdfjs-dist`), Word `.docx` (`mammoth`), Markdown/Text, HTML, YouTube transcripts, webpage URL reading, and images (OCR/Multimodal via OpenRouter).
- **Selectable Question Types & Parametric Engine**: Users choose what to generate: Multiple Choice (single/multi), True/False, Numerical/Calculation (with tolerance), and Parametric Templates (variable generators with formula-driven answers and dynamic step-by-step interpolation so retries present new numbers without calling AI).
- **Multi-Agent Compile Pipeline**: A main control model writes exam stems and verified derivations; optional translation / research / vision sub-agents run on the student's own OpenRouter key (a cost-saving multi-agent router with a single-model fallback). A live token-and-cost estimate precedes every compile; web search blending is opt-in, off by default.
- **Exam & Practice Engine**: Configurable countdown timer with auto-submit (timed papers run on wall clock — leaving and resuming never pauses the countdown; practice sessions pause), in-progress exam resume, smart question selection (All Random, Unseen/Wrong Priority, Weak Topics), question flagging, keyboard shortcuts (answer letters, prev/next, flag, submit review), KaTeX math & syntax-highlighted code rendering, and JSON Bank Export/Import.
- **Study Chat (Tutor)**: Per-question and per-topic AI tutor chat in study mode with conversation threads, attachments, comprehension checkpoints, generated flashcards, and topic scoping that can flow into exam setup ("Practising from your tutor conversation").
- **Study Forge**: Generated study artifacts from a bank — slides, mind maps, reports, official formula & reference sheets, ELI5 intuition cards, Socratic hint ladders, distractor analysis, code runner sandboxes, unit/dimension checks, interactive parametric playgrounds — plus Anki (.tsv) flashcard export.
- **Study Rooms**: Short-lived sharing of a question bank with classmates through a 6-character room code. The room (a copy of the bank, display names, an optional salted password hash) lives in a Cloudflare Durable Object for up to 6 hours, or until the host closes it; each member keeps an independent local copy. This is the one server-side store, and the Privacy Policy describes it.
- **Data Integrity**: Bank Health Audit with one-click auto-repair of malformed questions; import reports itemize accepted/repaired/dropped questions; on-demand translation sub-agents backfill missing languages and record real spend per bank.
- **Backup & Restore (Local-First Durability)**: Because all data lives in the browser, a cleared cache or lost device would otherwise wipe everything. Automatic local snapshots run in the background (`src/lib/backup/autoBackupCoordinator.ts`), with opt-in folder sync via the File System Access API and optional Google Drive sync — all driven from the client with no server-side storage of user data. Restore offers merge or full-overwrite with a disaster-recovery review step. Backup destinations are the student's own filesystem/Drive; the no-auth, no-server-storage architecture is preserved.
- **Language**: English UI with per-bank selectable AI output language (English, Myanmar, or Bilingual English terms + Myanmar step-by-step explanations); Myanmar script is a first-class citizen (dedicated font handling, no clipping, structured translation fields).
- **Intentional Voice**: The compiler/authoring surfaces keep their technical register (model routing, toolbelt, batch pipeline) by product decision; student-facing exam surfaces speak exam language. Do not "simplify" the compiler voice without asking.

## Brand Commitments
- Name: **Practice Exam**; wordmark in Source Serif 4 with the OMR logo mark (public/logo.svg, src/components/Logo.tsx) — never recolor or round the mark.
- Voice: examination-booklet register for student surfaces ("ITEM 1/8", "Paper in progress", "Final verified score"); engineering register intentionally retained inside compiler surfaces (see Intentional Voice above).
- Legal pages (/privacy, /terms, /features) are public-facing commitments: local-first data claims must stay true to the no-auth, no-server-storage architecture.

## Evidence on Hand
A synthetic demonstration Question Bank (seedBanks — parametric math/science templates, multi-step explanations, clearly labeled "Sample Bank") ships so students can test the exam engine before uploading their own textbooks. Real user content, testimonials, and benchmarks do not exist — future work must not fabricate them.

## Product Principles
1. **Generate Once, Practice Infinitely**: AI is a compiler for the Question Bank, never a runtime dependency during an exam.
2. **Show the Work, Always**: Every graded question—correct or incorrect—must reveal a clear, pedagogical step-by-step derivation or rationale.
3. **True Mastery Over Memorization**: Parametric number regeneration, option shuffling, and weak-topic targeting prevent students from simply memorizing "Option B".
4. **Zero-Friction Ownership**: Students own their data locally in their browser and can freely share Question Banks as portable JSON files with peers.
5. **Honest Stakes**: Timed papers keep counting, destructive actions confirm, real costs are shown before they are incurred, and statuses never dress neutral states in alarm colors.

## Accessibility & Inclusion
The primary audience includes bilingual (English/Myanmar) readers. Commitments established in the codebase and to preserve: full keyboard operability of the exam (shortcut keys, focus-trapped dialogs that return focus), visible focus rings, WCAG AA contrast (≥4.5:1 for text and placeholders), screen-reader-respectful timers (no per-second announcements; minute milestones only), and Myanmar glyph legibility (no clipping, no truncation in language controls).
