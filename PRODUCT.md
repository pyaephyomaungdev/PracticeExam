# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
React (Vite) + TypeScript + Tailwind CSS + Dexie.js (IndexedDB) for local-first client storage, with Hono + Cloudflare Workers as a stateless API proxy for OpenRouter.

## Users
University and high school students preparing for final exams. They have accumulated lecture notes, textbooks (PDF/DOCX/MD), past quizzes, discussion threads, and screenshots of problem sets, and need a rigorous, repeatable way to practice under realistic exam conditions and master step-by-step problem solving without paying expensive per-session AI costs.

## Product Purpose
Transform raw study materials (textbooks, past quizzes, discussion notes, images) into a large, reusable, local-first Question Bank with parametric/variable question templates and detailed step-by-step solutions. Enable students to take customizable timed exams or untimed practice sessions offline, auto-grade answers instantly, inspect step-by-step derivations regardless of whether they answered right or wrong, and retry with freshly randomized questions and regenerated numerical parameters until exam-ready.

## Positioning
Unlike chat-based AI study tools that burn tokens on every practice session or static flashcard apps that encourage rote memorization of fixed answers, this platform uses AI once via batch script generation (with cheap OpenRouter models) to compile both static conceptual items and executable parametric question templates into the student's browser (IndexedDB). Every subsequent exam attempt runs 100% offline with zero AI latency or cost, dynamically mutating numbers, shuffling distractors, targeting weak/unseen topics, and computing exact step-by-step solutions on the fly.

## Operating Context
Students use the app on desktop or laptop browsers during study blocks and exam crunch weeks. They upload multi-format course files (PDF, DOCX, Markdown, pasted discussion text, or images/screenshots), configure which question types and output language (e.g., English or Myanmar explanations) they want generated, run a batch generation script via the Hono OpenRouter proxy (or their own OpenRouter key), and then repeatedly sit timed mock exams, review step-by-step math/code solutions rendered in KaTeX, and export/import JSON question banks with classmates.

## Capabilities and Constraints
- **Local-First Architecture (No Backend DB / No Auth)**: All materials, question banks, parametric templates, exam sessions, and historical scores live in IndexedDB (`Dexie.js`).
- **Multi-Format Client Ingestion**: Browser-side extraction for PDF (`pdfjs-dist`), Word `.docx` (`mammoth`), Markdown/Text, and images (OCR/Multimodal via OpenRouter).
- **Selectable Question Types & Parametric Engine**: Users choose what to generate: Multiple Choice (single/multi), True/False, Numerical/Calculation (with tolerance), and Parametric Templates (variable generators with formula-driven answers and dynamic step-by-step interpolation so retries present new numbers without calling AI).
- **Cost-Optimized OpenRouter Proxy**: Stateless Hono + Cloudflare Workers proxy supporting a rate-limited shared OpenRouter key (pinned to budget/free models like Gemini Flash, DeepSeek, Llama 3) alongside optional Bring-Your-Own-Key (BYOK) in client settings.
- **Exam & Practice Engine**: Configurable countdown timer with auto-submit, Untimed Practice mode with instant step-by-step reveal, Smart Question Selection (All Random, Unseen/Wrong Priority, Weak Topics), question flagging/bookmarking, KaTeX math & syntax-highlighted code rendering, and JSON Bank Export/Import.
- **Language**: English UI with per-bank selectable AI output language (English, Myanmar, or Bilingual English terms + Myanmar step-by-step explanations).

## Evidence on Hand
Greenfield project. Sample starter Question Bank (including parametric math/science templates and multi-step explanations) will be authored as synthetic demonstration data and clearly labeled so students can test the exam engine immediately before uploading their own textbooks.

## Product Principles
1. **Generate Once, Practice Infinitely**: AI is a compiler for the Question Bank, never a runtime dependency during an exam.
2. **Show the Work, Always**: Every graded question—correct or incorrect—must reveal a clear, pedagogical step-by-step derivation or rationale.
3. **True Mastery Over Memorization**: Parametric number regeneration, option shuffling, and weak-topic targeting prevent students from simply memorizing "Option B".
4. **Zero-Friction Ownership**: Students own their data locally in their browser and can freely share Question Banks as portable JSON files with peers.
