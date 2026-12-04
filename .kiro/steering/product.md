---
inclusion: always
---

# Product Overview: Practice Exam

Practice Exam is a local-first exam preparation platform built on a **Generate Once, Practice Infinitely** architecture. Students compile raw study materials (lecture notes, PDFs, DOCX, Markdown, HTML, YouTube transcripts, webpages, and scanned images) into reusable Question Banks using AI once, then sit timed mock exams or untimed practice sessions **100% offline** in their browser with zero per-exam AI cost or latency.

## Frankenstein Architecture (Stitched Technologies)

Practice Exam combines disparate client-side, edge-serverless, and multi-agent technologies into one cohesive offline-capable study workbench:

- **Client-Side Local-First Store**: Browser IndexedDB via Dexie.js (`src/lib/bankFile.ts`, `src/lib/bankStats.ts`) — zero accounts, zero server-side storage of student data.
- **Browser Document & Vision Ingestion**: `pdfjs-dist` (including scanned PDF canvas rendering for Vision OCR), `mammoth` (`.docx`), Markdown/HTML parsers, and YouTube/webpage extraction.
- **Stateless Edge AI Proxy**: Hono on Cloudflare Workers / Pages Functions (`worker/index.ts`, `functions/api/[[route]].ts`) routing multi-agent compilation (main control model + translation/research/vision sub-agents) through OpenRouter, supporting both user-supplied encrypted keys and rate-limited shared keys.
- **Offline Parametric Math & Grading Engine**: Variable generators with formula-driven answers and dynamic step-by-step interpolation (`src/lib/answerMatching.ts`) so every retry re-rolls numbers and shuffles distractors without calling AI.
- **Interactive Study Workbench**: KaTeX math rendering (self-hosted), React Flow (`@xyflow/react`) mind maps, `pptxgenjs` slide generation, Anki `.tsv` export, Study Chat (per-question AI tutor), Study Forge, and peer Study Rooms via Cloudflare Durable Objects (`ROOM_DO`).
- **Local-First Durability**: Background local snapshots plus opt-in File System Access API folder sync and client-driven Google Drive sync.

## Language & Accessibility

- English UI with per-bank selectable AI output language: English, Myanmar, or Bilingual (English terms + Myanmar step-by-step explanations).
- Myanmar script is a first-class citizen with dedicated self-hosted font handling (`public/fonts/fonts.css`) and no glyph clipping.
- Full keyboard operability for exams, visible focus rings, WCAG AA contrast, and screen-reader-respectful timers.

## Core Principles

1. **Generate Once, Practice Infinitely**: AI compiles the Question Bank; exams run offline.
2. **Show the Work, Always**: Every graded question reveals a step-by-step derivation or rationale.
3. **True Mastery Over Memorization**: Parametric number regeneration, option shuffling, and weak-topic targeting.
4. **Zero-Friction Ownership**: Data stays in the student's browser and exports as portable JSON.
5. **Honest Stakes**: Timed papers run on wall clock; real token/cost estimates appear before compilation.
