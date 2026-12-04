# Design: Parametric Exam Compiler & Offline Engine

## Architecture Overview

Practice Exam splits AI compilation from exam runtime:

1. **Client Ingestion (`src/lib/documentParser.ts`)**: Extracts text from PDF (`pdfjs-dist`), `.docx` (`mammoth`), Markdown, and HTML locally in the browser. Falls back to canvas rendering for scanned PDFs.
2. **Stateless Edge Proxy (`worker/index.ts`, `functions/api/[[route]].ts`)**: Hono app exposing `/api/models`, `/api/generate-questions`, `/api/translate-questions`, `/api/vision-ocr`, `/api/study-chat`, `/api/study-forge`, and `/api/rooms/*`. Supports user-supplied OpenRouter keys (encrypted in browser) or rate-limited shared keys (`RATE_LIMITER` binding).
3. **Local Persistence (`src/lib/bankFile.ts`, `src/lib/bankStats.ts`)**: Dexie.js over IndexedDB stores Question Banks, parametric templates, exam sessions, and spend statistics using atomic transactions.
4. **Offline Exam & Grading (`src/lib/answerMatching.ts`)**: Instantiates parametric variables, shuffles options, evaluates answers (including numerical tolerance), and renders KaTeX step-by-step derivations with zero network calls.
5. **Study Workbench**:
   - **Study Chat**: Per-question AI tutor with thread persistence (`src/lib/chatStore.ts`).
   - **Study Forge**: Generates mind maps (`@xyflow/react`), slides (`pptxgenjs`), formula sheets, and Anki `.tsv` decks.
   - **Study Rooms**: Ephemeral peer bank sharing backed by Cloudflare Durable Object `RoomStoreDO` (`worker/tools/roomStore.do.ts`) with 6-hour alarm-based expiry.
