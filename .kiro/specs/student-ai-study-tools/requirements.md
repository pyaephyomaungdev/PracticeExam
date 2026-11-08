# Requirements Document

## Introduction

**Does the app need more AI tools?** Not more. It needs fewer, sharper ones that fit how Myanmar
students actually study: read the textbook, practise past questions, write answers on paper,
check them, and revise weak topics.

The app already has a lot (verified on `main` at 97c44a2):

- 19 compile tools, 12 of which add output tokens on every batch. Between 4 and 10 are on for a
  typical course.
- Seven compile tools repeat what Tutor Q can draw on demand: ELI5, hints, formulas, playground,
  diagram, steps and code.
- Flashcards can be made in 5 different ways, and quizzes come in 4 formats.
- Study Forge kinds overlap, and they are split across two screens.

More tools would add cost and confusion. This spec simplifies the toolbelt and adds four tools.
Each one fills a real gap in that loop:

1. **Check my written answer** (photo of handwritten work)
2. **Past-paper topic trends**
3. **Myanmar ↔ English term glossary**
4. **How to get full marks** (answer-writing coach)

It also adds a low-data mode for AI features, because mobile data in Myanmar is expensive and the
connection is unreliable.

This is one of four specs (see `myanmar-scanned-pdf-ingestion` for the order). It depends on
`curriculum-aware-past-exams` (profile, past-paper items) and `ai-quality-harness` (prompt
registry, verification, evals).

## Glossary

- **Study aid**: a per-question explainer (ELI5, hint ladder, diagram, playground, steps, distractor
  analysis).
- **On-demand aid**: a study aid generated when the student opens it, then cached on the device.
- **Toolbelt preset**: a named group of compile tools that replaces the 12 switches.
- **Answer check**: grading a photo of a handwritten answer against the worked solution and
  marking scheme.
- **Method marks**: marks given for correct steps, even when the final answer is wrong.
- **Topic trend**: how often a topic appears across the student's past papers, by year.
- **Glossary entry**: a term in Myanmar and English, with a short definition and where it appears.
- **Low-data mode**: an AI mode with text-only, shorter replies, a cheaper model and stronger image
  compression.

## Requirements

### Requirement 1: A simpler toolbelt, with study aids on demand

**User Story:** As a student, I want a simple choice when I build a bank, and extra explanations
only when I need them, so that I don't pay for aids I never open.

#### Acceptance Criteria

1. THE Studio SHALL replace the 12 tool switches with three presets:
   - "Exam essentials": worked solution, formula sheet, unit checks.
   - "Visual learner": essentials plus diagrams and playgrounds.
   - "Everything".
   The individual switches stay under "Customise".
2. WHERE on-demand aids are enabled, THE review page and Tutor Q SHALL generate a study aid when
   the student opens it. They SHALL cache it on the device and show its cost first.
3. THE Studio SHALL make "Exam essentials" with on-demand aids the default only when the harness
   shows that on-demand aids are no worse in quality and cheaper per bank.
4. THE app SHALL save every new flashcard into the one SM-2 deck, whichever screen it comes from.
   It SHALL show quizzes in one checkpoint format.

### Requirement 2: Check my written answer

**User Story:** As a Myanmar student who writes exam answers on paper, I want to photograph my
answer and get it marked step by step, so that I learn where I lose marks.

#### Acceptance Criteria

1. THE review page and Tutor Q SHALL offer "Check my written answer" for short-answer, numerical
   and long questions.
2. WHEN the student adds photos of their answer, THE app SHALL:
   - transcribe the handwriting
   - compare each step with the worked solution and marking scheme
   - return marks per step with method marks, plus what is missing and the next step to fix
3. THE answer check SHALL reply in the student's language and SHALL quote the transcription, so
   that the student can spot a misread.
4. THE answer check SHALL be practice only, and SHALL NOT change exam scores.
5. THE app SHALL compress photos as chat images are compressed, show the cost before sending, and
   use only the student's own key.
6. THE app SHALL label the feature "beta" until the harness measures it on consented handwriting
   samples.

### Requirement 3: Past-paper topic trends

**User Story:** As a student with several years of past papers, I want to see which topics come up
often, so that I can plan revision.

#### Acceptance Criteria

1. WHEN a bank has past-paper items from at least two years, THE bank page SHALL show a table of
   topics by year with counts and marks.
2. THE trends SHALL be stated as facts only, for example "Appeared in 5 of 6 papers". They SHALL
   NOT claim to predict the next exam.
3. THE trends view SHALL offer "Practise the most frequent topics", which opens Exam Setup with
   those topics.
4. THE app SHALL compute the trends on the device and SHALL make no AI call. Topics come from
   question tags, and the student can merge or rename them.

### Requirement 4: Myanmar ↔ English term glossary

**User Story:** As a student moving from Myanmar-medium school to English-medium university, I want
key terms in both languages, so that I understand questions written either way.

#### Acceptance Criteria

1. THE study workspace SHALL offer "Build glossary". It SHALL extract key terms from the bank and
   its sources, with the Myanmar and English forms, a one-line definition and the questions where
   each term appears.
2. THE student SHALL be able to edit, add and delete entries, and to send entries to the flashcard
   deck.
3. THE Compiler, the translation step and Tutor Q SHALL use glossary terms, so that the same
   concept always has the same name.
4. Building a glossary SHALL show its cost first, and extending it SHALL send only new terms.

### Requirement 5: How to get full marks

**User Story:** As a student, I want to see how a full-mark answer is set out in my exam system,
not just the final number.

#### Acceptance Criteria

1. THE review page SHALL offer "How to get full marks" for written answers.
2. The coach SHALL show the expected answer structure, for example definition, formula,
   substitution, then the answer with its unit, and the marks for each part.
3. The coach SHALL follow the bank profile and the student's past papers. It SHALL say "typical
   structure" when it has no past papers to follow.
4. THE app SHALL generate the coach on demand, cache it, ground it in the question's worked
   solution, and check it with the harness verification gate.

### Requirement 6: Low-data mode

**User Story:** As a student on expensive or unstable mobile data, I want AI features that use
little data and still work when my connection drops.

#### Acceptance Criteria

1. THE Settings page and the Tutor Q menu SHALL offer low-data mode. When it is on, AI features
   SHALL use:
   - text-only replies (no embeds or images in replies)
   - a shorter reply limit
   - the cheapest model the harness rates acceptable for the language
   - stronger photo compression
2. WHEN the browser reports Save-Data, or a slow connection type, THE app SHALL suggest low-data
   mode once.
3. THE app SHALL show an estimate of the data used per Tutor Q reply.
4. WHILE the device is offline, Tutor Q SHALL keep a typed message as a draft and SHALL offer
   "Send now" when back online. It SHALL NOT send automatically, because sending costs money.

## Decisions

The owner delegated these on 2026-11-08 ("decide as you see fit").

1. **Retiring compile-time aids:** yes, once the `study-aids` harness comparison shows on-demand
   aids are as good and cheaper. Until then the current default stays, and the switches remain
   under "Customise".
2. **Handwriting samples:** the owner collects consented samples outside the app. The answer check
   stays labelled beta until the `answer-check` suite passes on them.
3. **Glossary scope:** per bank. "Copy to another bank" can come later if students ask for it.
