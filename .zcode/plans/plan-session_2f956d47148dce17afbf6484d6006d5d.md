# Four Features: Progress Dashboard, Review Queue, Mock Paper PDF, Question Editor

All four features are local-first (IndexedDB only), zero AI cost, and reuse existing infrastructure: `mastery.ts` aggregation, `selectQuestionsForExam`/`instantiateQuestionItem` session pipeline, `validateQuestionRecord`/`normalizeQuestionRecord` validators, the slide-export print-window pattern, and the `ResumeExamCard` self-contained-card pattern. **No new npm dependencies.**

## 1. Data layer (`src/db/database.ts`)

- **Dexie `version(3)`**: add `reviewItems` table (indexes `id, bankId, questionId, dueAt`), re-declaring all existing table strings verbatim per the established migration pattern. New `Table<ReviewItemRecord, string> reviewItems` property.
- **`ReviewItemRecord`**: `{ id: `${bankId}:${questionId}`, bankId, questionId, box: 1|2|3, dueAt: number, lastResult: 'correct'|'wrong'|null, lastAttemptedAt?: number, createdAt: number }`.
- **`QuestionBankRecord`**: add optional `examDate?: number` (no index needed — banks are already fully loaded in HomeView/ProgressView).
- **`SelectionStrategy`**: add `'review'` value (ExamSetupView's hardcoded 4-option select is untouched; only drill-created sessions use it).
- **One-time seeding**: `version(3).upgrade()` scans completed exam sessions and seeds review items from every historically-wrong item, so existing users get a queue immediately. The seeding logic itself is a pure exported function (testable).

## 2. Feature A — Smart Review Queue (spaced repetition)

**`src/lib/reviewQueue.ts` (new, pure + testable):**
- Leitner boxes with intervals **1 → 3 → 7 days** exactly as requested; correct advance a box, wrong reset to box 1 (due tomorrow), passing box 3 removes the item (mastered).
- `applyExamResultToReviewQueue(gradedItems, now)` — called inside `ExamSessionView.handleFinalizeExam`'s existing `db.transaction('rw', ...)` (after `bulkPut`), so queue updates are atomic with grading: wrong items → upsert/reset; correct items that are already queued → advance (not-yet-queued correct items are NOT added — only mistakes enter the queue).
- `buildDrillItems(questions, reviewItems, now, max)` — selects due items (`dueAt <= now`), filters unhealthy via `isQuestionHealthy`, instantiates via `instantiateQuestionItem`.
- Flashcards stay out of scope for now (they live in localStorage decks); the scheduler API is kept generic so flashcards can adopt it later — noted in code.

**Drill flow:**
- New route `/banks/:bankId/review` → `ReviewDrillLauncher` (app-shell component): shows due count by topic, count picker (default 10), "Start drill" creates a **practice-mode** session (`mode: 'practice'`, `selectionStrategy: 'review'`) via the proven `ExamReviewRoute.handleRetake` programmatic-creation pattern, then navigates to `/exams/:id`. Practice mode gives the lenient pause-clock + inline "Check Answer" affordances for free.
- Drill sessions flow through the standard exam session/review routes; they appear in "Past attempts" with a "Review drill" label (strategy label maps get a `'review'` entry).
- Entry points: BankView button (with due badge), HomeView suggestion card, ProgressView.

## 3. Feature B — Progress & Readiness

**`src/lib/progress.ts` (new, pure + testable):**
- `buildScoreHistory(sessions)` — completed sessions sorted oldest→newest with pct.
- `computeReadiness(sessions, masterySummary)` — factual summary only (principle: "Honest Stakes" — no invented pseudo-scientific "ready %"): attempts count, average of last 5 attempts, trend direction (last-5 avg vs previous-5), overall topic accuracy, weakest topics.
- `pickTodaySuggestion(banks, questionsByBank, sessionsByBank, dueReviewCount, now)` — returns a discriminated union: exam countdown (≤14 days) > due review drill > weakest-topic drill > "take your first mock". Powers the HomeView card.

**UI:**
- `src/components/ProgressView.tsx` + route `/progress` (app shell, light import): per-bank readiness cards (attempts, recent avg, trend, due-review chip, exam countdown chip), overall weakest-topics panel, click-through to bank.
- `src/components/BankProgressPanel.tsx` embedded in BankView between ResumeExamCard and "Past attempts": inline-SVG score sparkline + bar list (no chart lib), topic mastery bars (reuses `summarizeMastery`), weakest-topic "Drill this topic" buttons (navigate to `/banks/:id/setup?topics=...` — existing topic-scoped setup flow), exam countdown.
- Exam date: native `<input type="date">` added to BankView's existing "Edit Bank Details" modal; countdown renders in BankView, HomeView bank rows (subtle chip), ProgressView.
- `src/components/TodaySuggestionCard.tsx` on HomeView (slot where `ResumeExamCard` sits — same pattern: `useLiveQuery`, returns null when nothing to suggest).
- HomeView header row gets a "Progress" link to `/progress`.

## 4. Feature C — Printable Mock Paper (PDF)

**`src/lib/paperExport.ts` (new)** following the `openSlideDeckPrint` pattern (browser print → "Save as PDF"; consistent with the app, zero deps, Myanmar-safe):
- `buildMockPaperHtml(bank, items, options)` — pure string builder (unit-testable): A4 portrait, booklet-styled header (bank title/subject/code, TIME ALLOWED, TOTAL MARKS), instructions block, numbered items with options / answer space for numerical, **marking scheme section after a page break** with verified answers + step-by-step derivations.
- Math fidelity: LaTeX is rendered to HTML with the app's own `katex.renderToString` in the main window (via a small `renderMathToHtml` helper wrapping the `mathSanitize` pipeline); the popup only loads `katex.min.css` from jsDelivr — same CDN the app already uses, and now covered by `font-src` after today's `_headers` fix. No scripts in the popup.
- `openMockPaperPrint(...)` — `window.open` → write HTML → `fonts.ready` → `win.print()`, returning false when pop-ups are blocked (same alert as slide export).
- Wiring: BankView "Bank Actions" ActionMenu item **"Print mock paper (PDF)"** (same placement as Anki export), using `selectQuestionsForExam(qs, count, 'random')` or all questions based on a small count choice.

## 5. Feature D — Manual Question Editor

BankView already has a minimal edit modal (prompt + options only) saved via `normalizeQuestionRecord`; replace it with a full **`src/components/QuestionEditorModal.tsx`** (using `ModalDialog`, `CustomSelect`, `Button`, `MathText` live preview):
- **Create + edit**; "Add question manually" button in the questions section header.
- Type support: `mcq_single`, `mcq_multi`, `true_false`, `numerical` (answer + tolerance% + unit + decimals), each with topic, difficulty, question text, options editor, and step-by-step derivation editor (title/formula/explanation rows).
- **Parametric questions open read-only** (spec shown, note explaining templates are compiler-managed) — editing `answerFormula`/variable ranges by hand is the one field that can silently break grading.
- Save path: form → `normalizeQuestionRecord` → `validateQuestionRecord` → show remaining issues inline; save writes `db.questions.put` (new questions get zeroed stats, generated serial code, `createdAt`), bumps `bank.updatedAt` and `questionCount`.
- English UI strings (consistent with the codebase's English-chrome convention); Myanmar content still comes via bank translations.

## 6. File change summary

**New:** `src/lib/reviewQueue.ts` (+`.test.ts`), `src/lib/progress.ts` (+`.test.ts`), `src/lib/paperExport.ts` (+`.test.ts`), `src/components/ProgressView.tsx`, `src/components/BankProgressPanel.tsx`, `src/components/TodaySuggestionCard.tsx`, `src/components/ReviewDrillLauncher.tsx`, `src/components/QuestionEditorModal.tsx`.
**Modified:** `src/db/database.ts` (v3 + types), `src/App.tsx` (3 route additions), `src/main.tsx` untouched, `src/components/ExamSessionView.tsx` (finalize-transaction hook + 'review' label), `src/components/ExamSetupView.tsx` (label map if it has one), `src/components/HomeView.tsx`, `src/components/BankView.tsx` (progress panel, exam date, drill button, editor swap, print action), `src/components/ExamReviewView.tsx` (strategy label).

## 7. Implementation order (build + full test suite green after each phase)

1. Schema + `reviewQueue.ts` engine + tests (foundation)
2. Review drill flow (launcher route, finalize hook, strategy label)
3. `progress.ts` + BankProgressPanel + ProgressView + TodaySuggestionCard + routes
4. Mock paper export
5. Question editor modal
6. Final: `npm run build` + `npm test`, plus a wiring-guard test for the new BankView actions following the repo's source-regex test convention

## 8. Deliberately out of scope

Flashcard SRS (localStorage decks — scheduler API ready for it later), cloud sync/accounts (violates local-first commitment), notifications (install-driven, later), and parametric template editing (read-only in editor v1).