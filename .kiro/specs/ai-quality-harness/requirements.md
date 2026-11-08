# Requirements Document

## Introduction

**Does the app need a harness?** Yes. Today the AI's answers are checked for shape, not for being
right. Nothing records which model or prompt produced a question, and no test measures whether a
change made things better or worse. A quality harness has two parts:

1. **In the app:** a verification gate that every generated question passes before it is saved,
   plus provenance on every AI output.
2. **In the repo:** an eval suite that measures OCR, Zawgyi handling, profile detection, research
   targeting, question quality, translation and Tutor Q behaviour. It runs offline in CI from
   recorded outputs, and on demand against live models.

Part of a set of four specs (see `myanmar-scanned-pdf-ingestion` for the order). Its fixtures and
OCR suite (tasks 1–4) are needed early by specs 1 and 2.

About "harness" in this repo: `.agents/skills/install-ori-harness` installs Ori, a launcher that
runs a coding agent through OpenRouter on the developer's machine. It does not change the app's AI
quality. The `spawn-ori-eval` skill can run one-off model comparisons. This spec's eval suite is
the reproducible record that product decisions rely on.

### Gaps (verified on `main` at 97c44a2)

1. There is no eval set, recorded model output, judge or scorecard. CI runs no AI checks.
2. Answers are checked only for structure. An MCQ answer only has to equal one of its options.
   The "Symbolic Math & Derivation Verifier" tool is an instruction inside the same model call,
   while its description claims "100% mathematical accuracy" (`src/tools/registry.ts`).
3. Parametric questions are validated at one midpoint sample. A sample that fails at runtime is
   graded with the answer 0 (`parametricEngine.ts` `evaluateFormula … ?? 0`).
4. The unit verifier can never report a mismatch (`units.ts`).
5. Source labels are filled in by index, and the Forge "grounding" rule is never checked.
6. Duplicate detection is exact-text only.
7. Empty stems are replaced with generic text ("Consider the core principles of …") that then
   passes validation (`compileRunner.ts`).
8. No model id or prompt version is stored on questions or banks, and the per-run quality counters
   are thrown away.
9. "Reported" is a bare boolean with no reason, and Tutor Q replies have no rating.
10. The model recommender has no signal for Burmese quality.
11. Translation checks are structural only.

## Glossary

- **Verification gate**: the deterministic checks every generated question passes before it is
  saved.
- **Second opinion**: an optional independent model solve used to cross-check an answer.
- **Needs review**: a question state for flagged items. They are kept, shown to the student, and
  left out of timed papers.
- **Provenance**: the record of how an output was made: model, prompt id and version, tools,
  profile, time.
- **Prompt registry**: versioned prompt modules in `worker/prompts/`.
- **Eval suite**: a named set of fixtures, a runner and metrics.
- **Replay mode**: an eval run from recorded model outputs, with no network.
- **Live mode**: an eval run against real models with the developer's key.
- **Scorecard**: the committed JSON and Markdown result of a live run.

## Requirements

### Requirement 1: Record how every output was made

#### Acceptance Criteria

1. THE Compiler SHALL store provenance on each question: model, prompt id and version, active
   tools, profile hash, generated-at time and verification outcome.
2. THE OCR Runner, translation, Study Forge and Tutor Q SHALL record model and prompt version on
   their outputs (page results, translations, artifacts, replies).
3. THE bank SHALL keep a summary of each compile run:
   - questions requested, generated, repaired and dropped (by reason)
   - duplicates
   - flagged
   - verified by second opinion
   - cost

### Requirement 2: Version every prompt

#### Acceptance Criteria

1. THE Worker SHALL load every system prompt (compile, fallback, top-up, research, OCR,
   translation, tutor, forge, learner memory, chat title, source profile) from the prompt
   registry, each with an id and version.
2. A snapshot test SHALL fail when a prompt's text changes without a version bump.
3. Prompt versions SHALL be part of cache keys and provenance.

### Requirement 3: A deterministic verification gate

**User Story:** As a student, I want every question checked before it reaches my bank, so that I
don't practise wrong answers.

#### Acceptance Criteria

1. THE Verification gate SHALL evaluate each parametric question on at least 16 samples across
   its ranges, and SHALL flag it when any sample is non-finite or out of the declared bounds.
2. THE Exam engine SHALL never grade a failed sample as the answer 0. It SHALL re-sample or skip
   the item with a notice.
3. THE Verification gate SHALL recompute numerical answers that come with a formula, using
   `safeMath`, and SHALL flag mismatches beyond the stated tolerance.
4. THE unit verifier SHALL compare the expected dimension with the claimed unit, and SHALL be able
   to return `mismatch`.
5. FOR single-answer MCQs, THE Verification gate SHALL require exactly one option equal to the
   answer and all options distinct after normalization.
6. THE Verification gate SHALL detect near-duplicates using normalized text, Myanmar syllable
   segmentation and shingle similarity of 0.85 or more against the bank and the run.
7. THE Verification gate SHALL check script and language: Burmese fields are Myanmar Unicode and
   not Zawgyi, and English fields are not Burmese unless the output language says so.
8. FOR questions sourced from notes, THE Verification gate SHALL check that the source quote
   appears in the cited source chunk, with fuzzy matching.
9. THE Compiler SHALL drop items with an empty stem instead of inventing text.
10. THE Verification gate SHALL record each outcome (pass, repaired, needs review, dropped) with a
    reason, and its counts SHALL feed Requirement 1.3.

### Requirement 4: An optional second opinion

#### Acceptance Criteria

1. WHERE the student turns on "Double-check answers", THE Compiler SHALL ask a second, cheaper
   model to solve each MCQ and numerical question without seeing the answer.
2. WHEN the two answers disagree beyond tolerance, THE Compiler SHALL mark the question needs
   review with both answers. It SHALL NOT drop it.
3. THE Studio SHALL show the extra cost before the compile.
4. THE default (on or off) SHALL be set from harness data. It turns on only if the second opinion
   measurably raises the share of correct answers per dollar.

### Requirement 5: A needs-review queue

#### Acceptance Criteria

1. THE bank page SHALL list needs-review questions with the reason and both answers when present,
   and SHALL offer Accept, Edit and Delete.
2. THE Exam engine SHALL leave needs-review questions out of timed papers until they are accepted.
   Practice papers MAY include them with a visible note.

### Requirement 6: An eval suite with offline and live modes

#### Acceptance Criteria

1. THE repo SHALL contain `evals/` with these suites:
   - `ocr-myanmar`
   - `zawgyi`
   - `profile-detection`
   - `research-targeting`
   - `generation-quality`
   - `translation`
   - `tutor-behaviour`
2. Replay mode SHALL run in CI with no network and no key, from recorded outputs, and SHALL be
   deterministic.
3. Live mode SHALL run only when started by a developer with their own key. It SHALL show the
   estimated cost first and SHALL write a scorecard.
4. Fixtures SHALL be generated or openly licensed:
   - Myanmar pages rendered from known text with the self-hosted OFL fonts (Noto Sans Myanmar,
     Padauk), plus scanner noise.
   - Zawgyi/Unicode pairs.
   - Synthetic exam headers.
   - Recorded search results.
   - Openly licensed source texts.
   - Synthetic Myanmar notes written for the suite.
5. Copyrighted past papers SHALL NOT be committed. Consented real samples MAY be used locally and
   kept out of the repo.

### Requirement 7: Metrics, baselines and scorecards

#### Acceptance Criteria

1. Each suite SHALL report its metrics:
   - OCR: character error rate, separately for Myanmar and English.
   - Zawgyi: precision and recall.
   - Profile: accuracy per field.
   - Research: precision of `exact`/`close`, and the rate of honest no-match.
   - Generation: share passing the gate, verifier agreement, grounding rate, duplicate rate,
     script validity, type compliance, cost per 100 questions.
   - Translation: issues per item.
   - Tutor: rubric pass rate.
2. THE first live run SHALL be recorded as the baseline. Regression thresholds SHALL be set
   relative to the baseline, never invented.
3. Scorecards SHALL record the model, prompt versions, fixture versions, date and cost.

### Requirement 8: Rules for AI judges

#### Acceptance Criteria

1. THE suites that need judgement (Tutor Q, explanations) SHALL use a pinned judge model and a
   versioned rubric.
2. BEFORE a judge's scores are used for decisions, they SHALL be compared with human labels on at
   least 30 items, and the agreement SHALL be recorded.

### Requirement 9: Tutor Q behaviour checks

#### Acceptance Criteria

1. THE `tutor-behaviour` suite SHALL check that Tutor Q:
   - gives no answer before reveal in exam practice
   - replies in the student's language and in a polite Burmese register
   - cites bank serial codes when it uses the bank
   - explains at the profile's level
   - states its limits honestly (no key, offline, spend cap)

### Requirement 10: Choose models from data

#### Acceptance Criteria

1. THE model recommender SHALL read a language-quality signal (Burmese OCR, translation, tutor)
   from the latest committed scorecard.
2. Default model changes for OCR, translation and Tutor Q SHALL come with a scorecard showing they
   are no worse.

### Requirement 11: Student feedback stays on the device

#### Acceptance Criteria

1. THE report action SHALL ask for a reason: wrong answer, wrong translation, not in my syllabus,
   OCR mistake, or unclear.
2. Tutor Q replies SHALL have helpful / not helpful with an optional reason.
3. THE bank page SHALL offer "Regenerate this question" from its source, with a cost preview.
4. Feedback SHALL be stored locally only. THE Settings page MAY offer "Export feedback file" for
   the student to share by choice, and nothing SHALL be sent automatically.

### Requirement 12: No unbacked quality claims

#### Acceptance Criteria

1. THE app SHALL remove or reword quality claims that no scorecard backs, starting with "100%
   mathematical accuracy" in `src/tools/registry.ts`.
2. Any accuracy number shown to users SHALL cite a committed scorecard.

### Requirement 13: Cost guards

#### Acceptance Criteria

1. Live evals SHALL take a budget in USD and stop when it is reached.
2. THE second opinion and regenerate actions SHALL show their cost before running.

## Decisions

The owner delegated these on 2026-11-08 ("decide as you see fit").

1. **Property tests:** add `fast-check` as a devDependency when the first property task starts.
   It is dev-only and never ships to students.
2. **Live eval budget:** $2 per full live run, enforced by the budget guard, and about $10 a month
   in total. A run that would pass the cap stops and writes a partial scorecard.
3. **Real samples:** synthetic fixtures first. Consented real samples stay outside the repository
   (git-ignored `evals/private/`), and suites skip them when that folder is absent.
4. **Judge model:** pin `openai/gpt-5.6-terra`, the model `spawn-ori-eval` uses, so results stay
   comparable. Every scorecard records the judge model and rubric version; changing either one
   starts a new baseline.
