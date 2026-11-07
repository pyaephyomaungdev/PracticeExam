# Design Document

## Overview

Detection runs locally first. A taxonomy of known exam systems and their Burmese and English
cues produces a profile with evidence. A small AI classification runs only when the rules
cannot decide. The student confirms the profile, and it is then carried in four places: the
research request, the generation request, the bank record and Tutor Q's context. Research
returns only sources that match the profile and says so when none do.

## Architecture

```mermaid
flowchart TD
  T[Normalized text per file and page] --> RS[Rule stage: taxonomy cues]
  RS -->|key fields unknown or conflicting| AI[AI stage: /api/source-profile, excerpts]
  RS --> MG[Merge per-file profiles into a bank profile]
  AI --> MG
  MG --> CARD[Profile card: confirm or edit]
  CARD --> BANK[(Bank: sourceProfile)]
  CARD --> RES[/api/research-past-exams with profile/]
  RES --> Q[Profile query builder: Burmese and English queries]
  Q --> SE[Web search plus public references]
  SE --> CL[Model classifies each cited source]
  CL --> VF[Keep cited URLs only, assign match level]
  VF -->|exact or close| GEN[/api/generate-questions with profile and matched sources/]
  VF -->|none| HON[Honest no-match notice; materials only]
  PP[Past-paper files] --> SEG[Segment into items]
  SEG --> GEN
  SEG --> TPL[Derived paper template]
  BANK --> TQ[Tutor Q context]
```

## Components and Interfaces

### Taxonomy (`src/lib/curriculum/taxonomy.ts`)

```ts
interface ExamSystem {
  id: string;                 // 'mm-basic-education', 'mm-matriculation', 'mm-university', …
  country: string;            // ISO 3166-1 alpha-2: 'MM'
  stages: EducationStage[];
  cues: Array<{ pattern: string; lang: 'my' | 'en'; field: keyof SourceContextProfile; weight: number }>;
  searchHints: { my?: string[]; en?: string[] };  // exam names used to build queries
  persona: 'school_examiner' | 'university_examiner';
}
```

Cue seeds for Myanmar, which fixtures must confirm before release. Names are taken from public
references:

| Field | Cues (as printed) | Source |
|---|---|---|
| Exam | "တက္ကသိုလ်ဝင်စာမေးပွဲ", "တက္ကသိုလ်ဝင်တန်း", "Matriculation", "University Entrance Examination" | [Wikipedia: Matriculation Examination (Myanmar)](https://en.wikipedia.org/wiki/Matriculation_Examination_(Myanmar)) |
| Authority | "မြန်မာနိုင်ငံစာစစ်ဦးစီးဌာန" (Department of Myanmar Examinations); formerly "မြန်မာနိုင်ငံစာစစ်အဖွဲ့" | [Wikipedia: Department of Myanmar Examinations](https://en.wikipedia.org/wiki/Department_of_Myanmar_Examinations) |
| Grade | "Grade 12" (matriculation grade since 2023), "Standard 10 / Grade 11" (before 2023), "ဆယ်တန်း" | Wikipedia (Matriculation Examination, note on grades) |
| Institution type | "အခြေခံပညာအထက်တန်းကျောင်း" / "အထက" (government high school), "ကိုယ်ပိုင်အထက်တန်းကျောင်း" (private), "ဘုန်းတော်ကြီးသင်ပညာရေးကျောင်း" (monastic), "အလွတ်ဖြေ" (external candidate) | Myanmar Digital News, quoted on the Wikipedia page |
| University | "တက္ကသိုလ်", "University", "Technological University", "University of Medicine", "Distance Education" | Generic cues; the institution name is recorded as written |
| International | "Cambridge", "IGCSE", "A Level", "Pearson Edexcel", "GED" | Generic cues |

The rule stage scores cues by field and weight, takes the highest-scoring value per field, and
sets confidence from the score margin. Evidence keeps the matched quote and page.

### Profile type and merge (`src/lib/curriculum/profile.ts`)

```ts
interface ProfileField<T> {
  value: T | 'unknown'; confidence: number;
  evidence: Array<{ quote: string; fileName: string; page?: number }>;
  setBy: 'rules' | 'ai' | 'student';
}
interface SourceContextProfile {
  country: ProfileField<string>; stage: ProfileField<EducationStage>;
  grade: ProfileField<string>; institutionType: ProfileField<InstitutionType>;
  institutionName: ProfileField<string>; examAuthority: ProfileField<string>;
  examName: ProfileField<string>; curriculumVersion: ProfileField<string>;
  subject: ProfileField<string>; languageOfInstruction: ProfileField<'my' | 'en' | 'both'>;
  session: ProfileField<string>;
  systemId?: string; confirmedAt?: number;
}
mergeProfiles(files: SourceContextProfile[]): { profile: SourceContextProfile; conflicts: string[] };
```

The merge is commutative and keeps `setBy: 'student'` fields untouched.

### Document roles and past-paper segmentation (`src/lib/curriculum/pastPaper.ts`)

- Roles come from cues ("မေးခွန်း", "ဖြေဆိုပါ", "မှတ်", "Time allowed", "Answer all questions"),
  from the shape of the text (numbered items with marks), and from the AI stage when rules are
  unsure.
- `segmentPastPaper(text, pages) → PastPaperItem[]` parses numbering ("၁။", "(က)", "1.", "(a)"),
  marks ("(၅ မှတ်)", "[5 marks]"), section headings and the year or session. The student fixes the
  result in a list editor. When the rules find almost nothing, an AI fallback segments the paper,
  with a cost preview.

### Worker

- **Types and guards.** `ResearchPastExamsRequest` and `GenerateRequest` gain
  `profile?: ProfileWire`, a flattened form with values only. Enums are validated and strings
  capped at 120 characters. `sanitizeResearchRequest` and `sanitizeGenerateRequest` copy it.
- **`buildResearchQueries(profile, subject, topics)`** returns at most 4 queries, using taxonomy
  search hints in Burmese and English. No ASCII stripping: the cleaner keeps letters in every
  script (`\p{L}\p{M}\p{N}`).
- **`searchOnlinePastExamSources`.**
  - Concept references are kept but marked `isPastPaper: false`.
  - The Wikipedia host follows the language of instruction.
  - The course-code catalog runs only when `profile.institutionName` matches it.
  - Tutor Q's existing call shape stays as it is.
- **Research call.**
  - The prompt includes the profile and asks for a per-source classification JSON array.
  - The `openrouter:web_search` parameters add `user_location: { country }`, which only native
    engines use, and `allowed_domains` from the student's trusted sites. The OpenRouter docs say
    `allowed_domains` and `excluded_domains` cannot be combined, so the excluded list is dropped
    when allowed domains are set.
- **`verifyCitedUrls(sources, citations, publicResults)`** keeps only URLs from Exa citations or
  the public API results.
- **`classifyMatch(profile, source) → 'exact' | 'close' | 'other'`:**
  - `exact`: same country, same stage, the same exam authority or exam name when known, and a
    subject match.
  - `close`: same country and stage, but a different or unknown exam, or a related subject.
  - `other`: anything else.
- **Response.** It adds `matchSummary` and `strict`. Unmatched sources are omitted in strict mode.
- **New route `/api/source-profile`.** It runs the AI stage on excerpts and returns profile fields
  with evidence. Rate limits: 20 per hour on the shared key and 60 per hour with the student's own
  key. Prompt `source-profile@1` lives in the registry from spec 3.
- **Generation (`orchestrator.ts`).**
  - `buildContextBlock(profile)` and a persona chosen from the taxonomy.
  - The blend instruction applies only when `matchedSources.length > 0`, and `blend ?? 50`
    replaces `|| 50`.
  - Past-paper items are passed as up to 6 style examples per batch.
  - `sourceRef` is required for each question.

### Client

- **Studio.**
  - `SourceProfileCard` shows the summary, then Edit and Confirm, with a conflict list.
  - A per-file role chip.
  - A past-paper item editor.
  - A trusted-sites field, collapsed under research options.
  - "Include other countries" sits next to the blend options.
- **Bank record.** Adds `sourceProfile?`, `pastExamDigest?` (now persisted),
  `researchMatchSummary?` and `pastPaperItems?`. These fields are not indexed, so Dexie needs no
  schema bump. `bankImport.ts` sanitizes them.
- **Question source reference.** `QuestionRecord.sourceRef?` is `{ kind, fileName?, page?, quote?,
  url?, title?, year?, item? }`. The legacy `sourceReference` is still read.
- **compileRunner.** It removes the index-based `past_exam_web` labels and the round-robin
  references. A question without `sourceRef` becomes `notes`, with no web reference.
- **Exam Setup.** `deriveBlueprintFromPastPapers(items)` produces a template labelled with the
  years.
- **Review.** It shows `sourceRef` in plain words.
- **Tutor Q.** `StudyChatContext` gains `profile`, passed through `sanitizeContextField`, and the
  prompt gets one level line. The `web_search` tool sends profile hints, and the worker keeps
  Burmese.

## Data Models

- `EducationStage` and `InstitutionType` as listed in the Glossary and in Requirement 1.
- `PastPaperItem`: `{ id, fileName, page, year?, session?, section?, number, subPart?, marks?,
  text, topic? }`.
- `ResearchMatchSummary`: `{ exact, close, other, dropped, strict, queriedAt }`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: The student's choices win

*For any* sequence of detections, a field with `setBy: 'student'` keeps its value.

**Validates: Requirements 2.3**

### Property 2: Merging does not depend on file order

*For any* set of per-file profiles, `mergeProfiles` returns the same profile and conflicts for
every ordering.

**Validates: Requirements 1.4**

### Property 3: Strict mode uses only matching sources

*For any* research result with strict mode on, every source passed to generation has match level
`exact` or `close`, with the profile's country and stage.

**Validates: Requirements 6.4**

### Property 4: Queries keep the student's script

*For any* profile and topic containing Myanmar characters, every query the builder produces
contains those characters.

**Validates: Requirements 5.2**

### Property 5: No invented URLs

*For any* research response, every source URL appears in the search citations or the public API
results.

**Validates: Requirements 6.2**

### Property 6: A 0% blend means no web-modelled questions

*For any* compile with a blend of 0 or no matched sources, no question has `sourceType`
`past_exam_web`.

**Validates: Requirements 7.1, 7.2, 7.4**

### Property 7: Detection is repeatable

*For any* input text, the rule stage returns the same profile on every run.

**Validates: Requirements 1.1**

## Error Handling

| Case | Behaviour |
|---|---|
| The rules find nothing and there is no key | The card shows "We couldn't tell where this is from — choose your country and level"; the student picks |
| The AI stage fails | Keep the rule result and say "Detection incomplete"; never block step 2 |
| Research rate-limited or failed | "Past-exam search is unavailable right now — your bank will follow your materials"; the compile continues |
| All sources filtered out | The honest no-match notice (Requirement 7.1) |
| Past-paper segmentation finds fewer than 3 items | Offer the AI fallback with a cost preview, or skip |
| Conflicting profiles across files | Ask the student; the bank profile uses the student's choice |

## Testing Strategy

- **Unit tests:** cue matching on Burmese and English headers, `mergeProfiles` conflicts, the query
  builder keeping Burmese, `verifyCitedUrls`, `classifyMatch`, `segmentPastPaper` numbering and
  marks, and the derived blueprint.
- **Property tests** for Properties 1–7 with `fast-check`; the dependency decision is shared with
  spec 1.
- **Harness suites** (spec 3):
  - Profile detection: synthetic headers for each system plus consented real headers.
  - Research targeting: recorded search results replayed through the filter, measuring precision
    of `exact`/`close` and the rate of honest no-match.
  - Generation: share of questions with a valid `sourceRef`.
- **Browser check:** a Myanmar Grade 12 sample builds a profile card that reads correctly. With
  research on, no international source is used in strict mode, and the no-match notice appears
  when nothing is found.

## Decisions and alternatives

- **Rules before AI.** Exam names and authorities are printed on the paper, so local cues are free,
  instant and work offline. The AI stage exists for poorly formatted files.
- **Filtering after search, not only in the query.** Search engines ignore location for Exa (per
  OpenRouter docs), so the match level is checked after retrieval and never assumed.
- **No built-in site list.** Domains change and some sites redistribute copyrighted papers. The
  student or owner supplies trusted sites.
