# Requirements Document

## Introduction

The owner built a bank from Myanmar study material, turned on past-exam web search, and got
international questions back. The app has no idea where a document comes from: country, school
level (basic-education grade, matriculation, university), institution type (government school,
private or monastic school, university) or exam. This spec adds a **Source Context Profile**
detected from the uploaded files and confirmed by the student. The profile then drives
past-exam research, question style and Tutor Q.

Part of a set of four specs (see `myanmar-scanned-pdf-ingestion` for the order). This spec
reads text already normalized by that spec.

### Root causes of the international results (verified on `main` at 97c44a2)

1. **No context reaches the search.** The research request and its sanitizer accept only the
   title, code, sample text and a custom query (`worker/tools/types.ts`
   `ResearchPastExamsRequest`, `guards.ts` `sanitizeResearchRequest`), and the client always sends
   `customSearchQuery: ''`.
2. **Burmese is deleted before any query is built.** `webSearchTool.ts` applies
   `.replace(/[^a-zA-Z\s-]/g, ' ')`, and its stop-word list also drops "exam", "final" and
   "university".
3. **Every public source is English or international:** GitHub, English Stack Exchange sites,
   en.wikipedia, MIT OCW and LibreTexts, plus a US University-of-the-People course catalog with a
   fixed OpenStax link.
4. **The research prompt asks for "real university final exams and standardized past papers",**
   and the search tool gets no location, language or domain targeting.
5. **Model-supplied URLs are trusted.** They are merged into the source list without being checked
   against the search citations.
6. **About half of the questions copy that digest.** Generation models ~50% of questions on it
   under a fixed "University Examination Compiler" persona; `|| 50` also turns a 0% blend into 50%.
   When the model omits `sourceType`, `compileRunner` labels every second question `past_exam_web`
   and hands out web references round-robin.
7. **Wrong results stick for the session.** A cached digest is reused by later compiles.

## Glossary

- **Source Context Profile**: the structured description of where the material comes from.
- **Education stage**: `primary`, `middle`, `high`, `university_entrance` (for example the Myanmar
  matriculation exam), `undergraduate`, `postgraduate`, `vocational`, `international_programme`
  or `other`.
- **Exam authority**: the body that sets the exam, recorded as printed on the paper. One example
  is the Department of Myanmar Examinations (မြန်မာနိုင်ငံစာစစ်ဦးစီးဌာန).
- **Document role**: what a file is: `textbook`, `notes`, `past_paper`, `answer_guide`,
  `worksheet`, `syllabus`, `slides` or `other`.
- **Past-paper item**: one question cut from a past paper, with its number, sub-part, marks,
  section, year and page.
- **Match level**: how well a web source fits the profile: `exact`, `close` or `other`.
- **Strict mode**: only `exact` and `close` sources are used for generation.
- **Taxonomy**: the data file that lists known exam systems and the cues used to recognise them.

## Requirements

### Requirement 1: Detect where the material comes from

**User Story:** As a student uploading Myanmar Grade 12 notes, I want the app to recognise them as
Myanmar Grade 12 (matriculation) material, so that everything it generates fits my exam.

#### Acceptance Criteria

1. WHEN files are added, THE Profile Detector SHALL run a free, local rule stage on each file's
   first pages, headers and title. The rule stage SHALL match taxonomy cues in Burmese and English.
2. THE profile SHALL record these fields, each with a confidence and evidence (quote, file, page)
   or `unknown`:
   - country
   - education stage
   - grade or year
   - institution type
   - institution name
   - exam authority
   - exam name
   - curriculum version
   - subject
   - language of instruction (`my`, `en` or `both`)
   - academic year or session
3. WHERE the rule stage leaves country, stage or subject `unknown`, or files disagree, THE Profile
   Detector SHALL run an AI stage on excerpts of at most 2,000 characters per file and at most 5
   files.
4. THE Profile Detector SHALL produce one profile per file and one merged bank profile, and SHALL
   flag fields where files disagree.

### Requirement 2: The student confirms the profile

**User Story:** As a student, I want to see and correct what the app detected, so that a wrong
guess never steers my bank.

#### Acceptance Criteria

1. THE Studio SHALL show the profile as one short card on step 1, for example "Myanmar · Grade 12
   (Matriculation) · Physics · Myanmar-medium", with Edit.
2. WHEN any key field has confidence below 0.7 or a conflict, THE Studio SHALL ask the student to
   confirm before step 2.
3. THE Profile Detector SHALL NOT overwrite a field the student set or confirmed.
4. THE bank SHALL store the profile. Edit bank details SHALL be able to change it. Bank JSON
   export and import SHALL include it.

### Requirement 3: Know what each file is

#### Acceptance Criteria

1. THE Profile Detector SHALL give each file a document role with evidence, and the student SHALL
   be able to change it.
2. THE Studio SHALL treat past papers as exam-style sources, answer guides as worked-solution
   sources, and textbooks or notes as content sources.

### Requirement 4: Use the student's own past papers first

**User Story:** As a Myanmar student with photocopied past papers, I want the app to use those
papers, which are the most accurate source for my exam.

#### Acceptance Criteria

1. WHEN a file's role is `past_paper`, THE Studio SHALL split it into past-paper items with
   number, sub-part, marks, section, year or session, and page. The student SHALL be able to fix
   the split.
2. THE Compiler SHALL use past-paper items as style examples for generated questions.
3. THE Studio SHALL record which topics appear in which years (input for the trend map in
   `student-ai-study-tools`).
4. WHERE the student chooses "Add these past questions to my bank", THE Studio SHALL import them
   with the original wording and an attribution such as "2019 · Q3(b)". It SHALL generate worked
   solutions that pass the harness verification gate.
5. WHEN a bank with imported past-paper items is shared in a Study Room, THE Studio SHALL remind
   the host that the papers may be copyrighted.

### Requirement 5: Search for the right country, level and exam

**User Story:** As a Myanmar matriculation student, I want past-exam research to look for Myanmar
matriculation papers in Burmese and English, not US university exams.

#### Acceptance Criteria

1. THE research request SHALL carry the confirmed profile.
2. THE Worker SHALL build up to 4 queries from the profile, the exam name and the subject: one in
   the language of instruction and one in English. It SHALL keep Burmese characters.
3. THE Worker SHALL treat Stack Exchange, Wikipedia, MIT OCW and LibreTexts as concept references,
   not past papers. It SHALL use my.wikipedia.org when the language of instruction is Burmese.
4. THE Worker SHALL use the course-code catalog only when the profile names that institution.
5. WHERE the search engine supports it, THE Worker SHALL pass the country as `user_location`.
   OpenRouter documents this for native provider search only; Exa ignores it.
6. WHERE the student adds trusted sites, THE Worker SHALL pass them as `allowed_domains`. The app
   SHALL NOT ship a built-in list of Myanmar sites until the owner approves one.

### Requirement 6: Classify and filter every source

#### Acceptance Criteria

1. THE research prompt SHALL ask the model to classify each source: country, exam authority, exam
   name, stage, grade, year, language and `isPastPaper`.
2. THE Worker SHALL drop every source URL that did not come from the search citations or the
   public API results.
3. THE Worker SHALL give each source a match level and SHALL return counts of `exact`, `close`,
   `other` and dropped sources.
4. WHILE strict mode is on (the default for school stages and university entrance), THE Compiler
   SHALL use only `exact` and `close` sources.
5. WHERE the student turns on "Include other countries", THE Compiler MAY use `other` sources,
   labelled and capped at 20% of web-modelled questions.
6. THE Studio SHALL show each source with a match badge, for example "Myanmar · Matriculation ·
   2022" or "Other country".

### Requirement 7: Be honest when nothing matches

**User Story:** As a student, I want to be told when no past papers for my exam were found,
instead of getting international ones dressed up as mine.

#### Acceptance Criteria

1. IF research finds no `exact` or `close` source, THEN THE Studio SHALL say so, for example "No
   Myanmar Grade 12 Physics past papers found online — questions will follow your materials and
   the Grade 12 style", and THE Compiler SHALL use no web sources.
2. THE Compiler SHALL apply the blend ratio only to matched sources, and SHALL respect 0%.
3. THE Worker SHALL NOT present the generic fallback digest as research results.
4. THE Compiler SHALL label a question `past_exam_web` only when the model linked it to a matched
   source. The index-based labelling in `compileRunner` SHALL be removed.
5. THE cached digest SHALL be reset when the profile, the materials or the strict setting change.

### Requirement 8: Questions follow the student's level and system

#### Acceptance Criteria

1. THE generation prompt SHALL include the profile and SHALL use a persona that fits the stage:
   school examiner for school stages, university examiner for university stages.
2. THE Studio SHALL default the output language to the language of instruction. The student can
   change it.
3. THE generation prompt SHALL ask for the terminology and notation used in the student's
   materials.
4. THE Compiler SHALL describe a question format as official only when it was derived from
   uploaded official papers.

### Requirement 9: A paper template from real papers

#### Acceptance Criteria

1. WHEN past-paper items exist, THE Exam Setup SHALL offer a paper template derived from them
   (sections, counts, marks, time if printed), labelled with their years, for example "From your
   2019–2023 papers".
2. WHEN no past-paper items exist, THE Exam Setup SHALL offer only the existing presets and SHALL
   NOT claim any official structure.

### Requirement 10: Show where each question came from

#### Acceptance Criteria

1. THE question record SHALL store a source reference: kind (`notes`, `past_paper`, `web`), file
   name, page, a short quote, and URL or year and item where relevant.
2. THE review page SHALL show the source in plain words, for example "From your notes, p. 34" or
   "Modelled on 2019 Q3(b)".

### Requirement 11: Tutor Q knows the student's level

#### Acceptance Criteria

1. THE Tutor Q context SHALL include the bank profile (stage, grade, curriculum, language of
   instruction), sanitized like the other context fields.
2. THE Tutor Q prompt SHALL ask for explanations and examples at that level, using the
   terminology in the student's materials.
3. THE Tutor Q `web_search` tool SHALL keep Burmese characters and SHALL pass profile hints.

### Requirement 12: A neutral taxonomy that is easy to extend

#### Acceptance Criteria

1. THE taxonomy SHALL be data with systems, cues, stages and search hints. A new system SHALL need
   no code change.
2. THE taxonomy SHALL name exam authorities and institutions as printed on the documents, and
   SHALL NOT add political labels.
3. THE first release SHALL cover:
   - Myanmar basic education (primary to high school) and the matriculation exam
   - Myanmar universities, recorded by name
   - International programmes (Cambridge IGCSE / A Level, Pearson Edexcel, GED)
   - A generic "other country" entry

### Requirement 13: Privacy and cost

#### Acceptance Criteria

1. THE rule stage SHALL run in the browser with no network call.
2. THE AI stage SHALL send only the excerpts and SHALL follow the research route's key and
   rate-limit rules.
3. THE Studio SHALL show that excerpts are sent before the first AI classification.
4. THE profile SHALL be stored only in the student's browser and in their exports. The Privacy
   Policy SHALL mention profile classification under AI features.

## Open questions for the owner

1. **Which systems first?** Assumed: Myanmar basic education Grades 9–12 plus matriculation,
   Myanmar universities, and international programmes.
2. **Exams run by authorities other than the Ministry.** Students may sit exams set by other
   authorities, such as NUG, ethnic education departments or monastic schools. The design records
   the authority as printed and treats each one as a separate system. Is that the right neutral
   approach?
3. **Trusted Myanmar sites.** Do you have a list of sites that publish past papers legitimately? We
   won't invent one.
4. **Shared key.** May the shared key pay for the small AI classification (assumed yes, capped),
   or should it need the student's own key?
5. **Importing past questions.** Should importing past-paper items into a bank be on by default or
   opt-in? (Assumed opt-in, because of copyright.)
