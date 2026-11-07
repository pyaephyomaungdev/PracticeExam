# Requirements Document

## Introduction

This spec covers audit finding 4 (P1) in `reports/issue-audit-2026-11-07.md`: the public Privacy
Policy and the landing copy make data claims that the code contradicts. PRODUCT.md treats the
legal pages as public commitments that must stay true, so every data statement is checked against
the code and rewritten to match it.

The readers are students, and many of them are minors. The wording must be plain, short and
specific: what is stored or sent, where it goes, who can see it and for how long.

Scope:

- `src/components/PrivacyView.tsx`: all data statements.
- `src/components/LandingView.tsx`: data statements only. Layout and other copy stay as they are.
- `src/components/TermsView.tsx` and `src/components/FeaturesView.tsx`: only where they repeat a
  wrong data claim.
- `src/lib/legal.ts`: the `LEGAL_UPDATED` date. `CONTACT_EMAIL` stays empty.

Constraints: no new test files, no commits, Prettier style (single quotes, no trailing commas,
print width 100).

## Glossary

- **Privacy Policy**: the `/privacy` page, rendered by `PrivacyView` through `LegalDocument`.
- **Landing page**: the `/` page, rendered by `LandingView`.
- **Proxy**: the Hono app in `worker/index.ts`, deployed on Cloudflare.
- **Room store**: the `RoomStoreDO` Durable Object (`worker/tools/roomStore.do.ts`), or the
  per-isolate `MemoryRoomStore` fallback when the `ROOM_DO` binding is absent.
- **Own key**: the student's OpenRouter key, sent in the `X-OpenRouter-Key` header.
- **Shared key**: the operator's `OPENROUTER_API_KEY`, used when no own key is sent.
- **AI feature**: any route that forwards student content to OpenRouter: compile
  (`/api/generate-questions`), past-exam research, Study Chat (Tutor Q), chat titles,
  learner-memory condensing, Study Forge, translation and scanned-PDF vision OCR.
- **Data statement**: any sentence that says what data is stored or sent, where, to whom, or for
  how long.

## Requirements

### Requirement 1: The summary names every way material leaves the device

**User Story:** As a student, I want the short version to list every feature that sends my
material away, so that I know what I share before I use it.

#### Acceptance Criteria

1. THE Privacy Policy SHALL state that material leaves the device only through AI features, Study
   Rooms and Google Drive backup.
2. THE Privacy Policy SHALL name each AI feature and what it sends: compiling (with past-exam
   research), Tutor Q (including chat titles), Study Forge, translation and scanned-PDF reading.
3. THE Privacy Policy SHALL state that grading runs on the device.
4. WHERE the student has saved an own key, THE Privacy Policy SHALL list the exam actions that
   call AI: asking Tutor Q in practice mode, switching a question to an untranslated language, and
   condensing learner-memory notes after the exam is submitted.
5. THE Privacy Policy SHALL NOT claim that practising, grading or reviewing an exam never contacts
   an AI service.

### Requirement 2: Study Rooms are described exactly

**User Story:** As a student who hosts or joins a room, I want to know what the room stores, where,
who can see it and for how long, so that I can choose which name and bank to share.

#### Acceptance Criteria

1. WHEN the Privacy Policy describes Study Rooms, THE Privacy Policy SHALL list every stored item:
   the bank copy (the same content as the `.json` export, including the host's per-question
   practice counts and the bank details), each display name with its join time, the salted
   password hash and the hashed host key.
2. THE Privacy Policy SHALL state that the room is stored on Cloudflare and is deleted when the
   host closes it or 6 hours (`ROOM_LIMITS.ttlMs`) after it opens.
3. THE Privacy Policy SHALL state that anyone with the room code can see the bank title, the
   question count and the names in the room, and that joining downloads the bank and needs the
   password when one is set.
4. THE Privacy Policy SHALL state that classmates keep their copy after the room closes, and that
   the API key and exam answers are never added to a room.

### Requirement 3: Third parties are listed accurately

**User Story:** As a student or parent, I want the list of outside services to match what the app
actually contacts, so that I can judge who sees my data.

#### Acceptance Criteria

1. THE Privacy Policy SHALL list Cloudflare (site, proxy, room store, rate limiter), OpenRouter
   and the provider that runs the chosen model, Google only when Drive backup is on, the sites the
   proxy tools reach, and YouTube, GeoGebra and H5P for embeds in a chat.
2. THE Privacy Policy SHALL state that the browser contacts OpenRouter directly for the public
   model list and for the check that runs when a key is saved.
3. THE Privacy Policy SHALL NOT mention Google Fonts or jsDelivr, and SHALL state that fonts and
   the math renderer are served from the site itself.

### Requirement 4: Rate limiting is described honestly

**User Story:** As a student, I want to know that my IP address is counted and why, so that the
policy does not hide the one server-side record tied to me.

#### Acceptance Criteria

1. THE Privacy Policy SHALL state that the proxy counts requests per IP address, in Cloudflare's
   rate limiter and in memory, for at most one hour and only to prevent abuse.
2. THE Privacy Policy SHALL state which requests are counted: compiles on the shared key (25
   batches an hour) and every request that uses no key (model list, opening or joining a room, and
   the web page, web search and YouTube tools).
3. THE Privacy Policy SHALL state that AI requests made with an own key are not counted.
4. THE Privacy Policy SHALL NOT claim that the counters are never written to storage.

### Requirement 5: Names, keys, backups and cookies are described accurately

**User Story:** As a young student, I want the policy to be truthful about where my name appears,
so that I can use a nickname.

#### Acceptance Criteria

1. THE Privacy Policy SHALL NOT claim that the app collects no names. It SHALL state that Study
   Rooms show the typed display name to anyone with the room code, and suggest a first name or
   nickname.
2. THE Privacy Policy SHALL state that the own key is encrypted in the browser, sent with AI
   requests in a header, not stored by the proxy, and sent directly to OpenRouter once when it is
   saved; and that only compiling can use the shared key.
3. THE Privacy Policy SHALL describe backups: folder backups and the pre-restore safety copy stay
   on the device; Drive backup is optional, uses Google sign-in, goes straight from the browser to
   the student's Drive app-data folder, is not encrypted by the app, never contains the API key,
   and stays in Drive until the student deletes it.
4. THE Privacy Policy SHALL list what is stored on the device, including Study Mode content, Study
   Room details and the Google sign-in token.
5. THE Privacy Policy SHALL state that the app sets no cookies and includes no analytics, and that
   Google sign-in and chat embeds may set their own cookies.

### Requirement 6: The landing page repeats only true data claims

**User Story:** As a visitor, I want the landing copy to agree with the Privacy Policy, so that a
marketing line never promises more than the app keeps.

#### Acceptance Criteria

1. THE Landing page SHALL NOT state that material is sent only when questions are generated, or
   that practising and grading never call an AI.
2. WHEN the Landing page says where data goes, THE Landing page SHALL mention AI features, the
   Study Room copy (up to 6 hours) and Google Drive backup.
3. THE Landing page SHALL keep its layout, components and non-data copy unchanged.

### Requirement 7: Dates and the other legal pages stay consistent

**User Story:** As a reader, I want the "Last updated" date to show when the policy changed, so
that I can tell the policy is current.

#### Acceptance Criteria

1. THE `legal.ts` module SHALL set `LEGAL_UPDATED` to `'November 7, 2026'`, in its existing
   "Month D, YYYY" format.
2. THE `legal.ts` module SHALL keep `CONTACT_EMAIL` unchanged.
3. IF TermsView or FeaturesView repeats a wrong data claim, THEN THE view SHALL be corrected in
   the same way; otherwise it SHALL stay unchanged.

### Requirement 8: The quality gates pass

**User Story:** As a maintainer, I want the copy change to pass the same gates as code, so that it
can ship with the rest of the branch.

#### Acceptance Criteria

1. THE change SHALL pass `npx tsc -b`, `npm run lint`, `npm run format:check` and
   `npx vitest run`.
2. THE change SHALL add no test files. IF an existing test pins changed text, THEN its assertion
   SHALL be updated.
