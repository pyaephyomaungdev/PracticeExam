# Design Document

## Overview

The four tools reuse what exists: the chat image pipeline, the worked solutions, the past-paper
items, the bank profile, the SM-2 deck and the prompt registry. Each new AI output passes the
harness verification gate where it applies, and is cached on the device so it is never paid for
twice. Trends need no AI at all.

## Architecture

```mermaid
flowchart TD
  Q[Question + worked solution + profile] --> AC[Answer check: /api/answer-check]
  PH[Photos, downscaled on device] --> AC
  AC --> ACR[(answerChecks)]
  PP[Past-paper items from spec 2] --> TR[Trends: computed on device]
  TR --> SET[Exam Setup with topics]
  B[Bank questions + sources] --> GL[Glossary: /api/glossary]
  GL --> GLS[(glossary)]
  GLS --> GEN[Compile, translation and Tutor Q prompts use the terms]
  Q --> CO[Full-marks coach: /api/study-aid kind=coach]
  Q --> AID[On-demand aids: /api/study-aid kind=eli5, hints, diagram, …]
  CO --> CACHE[(studyAids cache)]
  AID --> CACHE
  LD[Low-data mode setting] --> AC
  LD --> AID
  LD --> TQ[Tutor Q]
```

## Components and Interfaces

### Toolbelt presets (`src/tools/registry.ts`)

```ts
export const TOOLBELT_PRESETS = {
  essentials: ['formula_cheat_sheet', 'unit_dimension_checker', 'math_symbolic_solver'],
  visual: ['formula_cheat_sheet', 'unit_dimension_checker', 'math_symbolic_solver',
           'diagram_generator', 'interactive_playground'],
  everything: 'all-prompt-tools'
} as const;
```

`math_symbolic_solver` stays, without the "100% accuracy" wording (harness Requirement 12).
Under "Customise" the existing switches still work.

### On-demand study aids

The worker route `/api/study-aid` takes:

```
{ kind, question: { stem, options?, workedSolution }, profile?, language, lowData? }
```

Each `kind` maps to a registry prompt: `eli5@1`, `hints@1`, `diagram@1`, `playground@1`,
`steps@1`, `distractors@1` and `coach@1`. The response uses the existing `pe:*` block formats, so
the existing renderers display it.

The client cache is a Dexie version 7 table `studyAids` keyed `questionId:kind:promptRef:lang`.
It runs after spec 1's version 6.

### Answer check

- The route is `/api/answer-check` (`answer-check@1`).
- Input: the question, the worked solution, the marking scheme (rubric keywords or step marks when
  present), the profile, the language, and 1–3 photos.
- The client downscales photos with `downscaleImage` (1,400 px edge, JPEG 0.82). In low-data mode
  the edge is 1,000 px.
- The model returns:

  ```json
  {
    "transcription": "…",
    "steps": [{ "expected": "…", "found": "…", "marks": 1, "max": 2, "note": "…" }],
    "total": 3, "max": 5, "nextStep": "…"
  }
  ```

- The client checks the result: totals add up, and step marks are never above their maximum. It
  stores the check in `answerChecks` (keyed by attempt id) and shows a side-by-side "What we read /
  Marks" view.

### Trends (`src/lib/pastPaperTrends.ts`)

```ts
topicTrends(items: PastPaperItem[], questions: QuestionRecord[]):
  Array<{ topic: string; years: Record<string, { count: number; marks: number }>; papers: number }>;
```

The function is pure and runs on the device. It reads topic tags and lets the student merge them
through a rename map stored on the bank.

### Glossary

- The route is `/api/glossary` (`glossary@1`). It takes term candidates (frequent noun phrases
  from the bank and sources, plus existing translations) and returns
  `{ my, en, definition, questionIds }[]`.
- Entries are stored on the bank, as `glossary?: GlossaryEntry[]`, which is not indexed.
- Compile, translation and Tutor Q prompts receive at most 40 relevant entries as "Use these
  terms".
- "Send to flashcards" creates SM-2 cards through the existing `saveChatFlashcardsToDeck` path.

### Low-data mode

- **Setting:** `practice-exam-low-data` in local storage, with a guarded read.
- **Effects on Tutor Q and study aids:** the server-side `max_tokens` is reduced, visuals and
  embeds are not requested, and the model default comes from the harness's cheapest acceptable
  model for the language.
- **Suggestion:** low-data mode is offered when `navigator.connection.saveData` is true, or when
  `effectiveType` is `2g` or `slow-2g`.
- **Data estimate:** the request and response byte counts from the last few replies.
- **Offline:** the draft is kept, and the composer shows "Send now" once the browser is back
  online.

### One deck, one quiz format

- Every flashcard entry point (Forge flashcards, `pe:flashcards` and `save_flashcard`) calls the
  SM-2 deck save.
- `pe:quiz` and Forge lesson quizzes render through `ChatCheckpoint`, so results are recorded
  once.

## Data Models

```ts
interface AnswerCheckRecord {
  id: string; questionId: string; createdAt: number; transcription: string;
  steps: Array<{ expected: string; found: string; marks: number; max: number; note?: string }>;
  total: number; max: number; nextStep: string; provenance: Provenance; costUsd: number;
}
interface GlossaryEntry { id: string; my: string; en: string; definition: string;
  questionIds: string[]; editedByStudent?: boolean }
interface StudyAidCacheRecord { key: string; questionId: string; kind: string; content: string;
  promptRef: string; lang: string; costUsd: number; createdAt: number }
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Answer-check totals are consistent

*For any* stored answer check, the total equals the sum of its step marks, and each step's marks
are between 0 and that step's maximum.

**Validates: Requirements 2.2**

### Property 2: Trends are pure

*For any* items and rename map, `topicTrends` returns the same result in any item order, and its
counts add up to the number of tagged items.

**Validates: Requirements 3.1, 3.4**

### Property 3: Cached aids are not paid twice

*For any* question, kind, prompt version and language, the second request for an aid is served
from the cache with no network call.

**Validates: Requirements 1.2, 5.4**

### Property 4: Low-data mode is lighter

*For any* Tutor Q request in low-data mode, the request has no images in the reply options and a
`max_tokens` lower than in normal mode.

**Validates: Requirements 6.1**

### Property 5: Practice checks never change scores

*For any* answer check, the session's score and question stats are unchanged.

**Validates: Requirements 2.4**

## Error Handling

| Case | Behaviour |
|---|---|
| The photo is unreadable | Show "We couldn't read this photo — try more light or a closer shot", with the cost already spent |
| The answer-check JSON is invalid, or its totals don't add up | Show the transcription only, with "Marks unavailable — try again"; the attempt is not stored as marked |
| The glossary returns duplicates | Merge them by normalized Myanmar and English text |
| An aid is generated while offline | Disabled, with "Needs internet"; cached aids still open |
| Fewer than two years of past papers | Trends hidden, with "Add papers from at least two years to see trends" |

## Testing Strategy

- **Unit tests:** `topicTrends`, the totals check for answer checks, the cache key, the glossary
  merge, and the low-data request builder.
- **Property tests** for Properties 1–5. They need `fast-check`, the shared decision.
- **Harness suites:**
  - `answer-check`, with consented handwriting samples; it gates the "beta" label.
  - `study-aids`, comparing on-demand and compile-time aids for quality and cost; it gates the
    Requirement 1.3 default.
  - `glossary` consistency: the same term gets the same translation across a bank.
- **Browser checks:** answer check from a phone photo, trends with two years of papers,
  low-data mode on a throttled connection, and an offline draft followed by Send now.

## Decisions and alternatives

- **On demand instead of precomputed.** Most students open only a few aids. Generating aids for
  every question at compile time pays for many that are never read, and grows the bank file.
- **Trends without AI.** Counting topics across the student's own papers is exact and free. An AI
  "prediction" would be a guess presented as insight.
- **Practice-only marking.** Handwriting recognition errors must never cost a student exam marks.
