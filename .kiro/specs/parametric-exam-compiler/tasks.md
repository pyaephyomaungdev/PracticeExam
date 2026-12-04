# Implementation Plan: Parametric Exam Compiler & Offline Engine

- [x] 1. Client-side multi-format document ingestion (`src/lib/documentParser.ts`)
- [x] 2. Stateless Hono OpenRouter proxy for Workers & Pages (`worker/index.ts`, `functions/api/[[route]].ts`)
- [x] 3. Atomic Dexie IndexedDB Question Bank persistence & stats (`src/lib/bankFile.ts`, `src/lib/bankStats.ts`)
- [x] 4. Parametric question instantiation, tolerance grading & KaTeX rendering (`src/lib/answerMatching.ts`)
- [x] 5. Study Chat tutor, Study Forge (React Flow, PptxGenJS, Anki export), and Durable Object Study Rooms (`worker/tools/roomStore.do.ts`)
- [x] 6. Self-hosted offline fonts & KaTeX assets (`public/fonts/fonts.css`, `scripts/check-offline-assets.sh`)
- [x] 7. CI verification gate (`npm run verify`, `lint`, `format:check`, `check:tokens`, `check:size`, `check:offline`)
