# Design Document

## Overview

This is a copy-only change. No runtime behaviour changes. Each data statement on the Privacy Policy
and the landing page was traced to the code that implements it (see Data Models), then rewritten
in plain, short sentences for students.

Files changed:

| File | Change |
|---|---|
| `src/components/PrivacyView.tsx` | Sections rewritten; new `study-rooms` and `backups` sections; `ai-generation` renamed `ai-features` (in-page id only, nothing links to it) |
| `src/components/LandingView.tsx` | Four data statements and the two ownership cards; layout untouched |
| `src/lib/legal.ts` | `LEGAL_UPDATED = 'November 7, 2026'` |

`TermsView.tsx` and `FeaturesView.tsx` were checked and left unchanged: neither repeats a wrong
data claim.

## Architecture

Where student data goes, as implemented today:

```mermaid
flowchart LR
  B[Browser: IndexedDB + localStorage] -->|AI requests + X-OpenRouter-Key| P[Proxy on Cloudflare]
  P --> OR[OpenRouter] --> M[Model provider]
  P -->|host / join| R[Room store: Durable Object, 6 h TTL]
  P -->|URL, video id, search terms| W[Web pages, YouTube, GitHub, Stack Exchange, Wikipedia]
  B -->|model list, key check| OR
  B -->|GIS sign-in, appDataFolder upload| G[Google, only with Drive backup]
  B -->|iframe embeds in chat| E[YouTube, GeoGebra, H5P]
  B -->|folder backups, safety copy| D[Student's own disk]
```

The proxy keeps no copy of AI traffic. Its only server-side records are Study Rooms and the
short-lived rate-limit counters keyed by IP address.

## Components and Interfaces

### `PrivacyView.tsx`

Same `LegalDocument` / `LegalP` / `LegalList` structure and tone. Section order:

1. `summary`: the three ways material leaves the device; grading stays local; exams use AI only
   with an own key.
2. `stored-on-device`: adds Study Mode content, Study Room details and the Google sign-in token.
3. `ai-features`: compile inputs, then Tutor Q, Study Forge, translation and OCR; the three
   exam-time AI actions; the proxy saves nothing and logs only error messages.
4. `study-rooms` (new): stored items, Cloudflare, visibility by room code, deletion on close or
   after 6 hours, members keep their copy, no API key or exam answers.
5. `api-key`: the direct key check with OpenRouter; only compiling can use the shared key.
6. `web-tools`: adds Tutor Q's search, web page and transcript tools.
7. `backups` (new): folder backups, Drive backup (not encrypted by the app), contents, deletion.
8. `third-parties`: Cloudflare, OpenRouter, Google (only with Drive), proxied sites, chat embeds;
   Google Fonts and jsDelivr removed.
9. `rate-limit`: per-IP counters, which requests count, own-key AI requests do not.
10. `cookies-analytics`: unchanged claim plus third-party cookies from Google sign-in and embeds.
11. `your-choices`: close a room, disconnect Drive and delete old backups.
12. `children`: display names in rooms instead of "we do not collect names".
13. `changes`: unchanged.

`TUTOR_NAME` is imported from `src/lib/tutorIdentity.ts`, as LandingView already does.

### `LandingView.tsx`

| Location | Old | New |
|---|---|---|
| Benefit 3 | "Practising, grading and retaking never call an AI." | "Practising, grading and retaking need no AI." |
| FAQ, Study Room | (no storage statement) | adds that the server keeps the bank and display names until the host closes the room or 6 hours pass |
| FAQ, data | "Material is sent away only when you generate questions." | names AI features, Study Rooms (up to 6 hours) and Drive backup |
| Ownership paragraph | "When you generate questions, only what you chose to include is sent…" | "When you use an AI feature, only what you include is sent… A Study Room keeps a copy… for up to 6 hours." |
| Card 1 heading | "Stays on your device" | "Saved on your device" |
| Card 2 | "Sent only when you generate" + 3 items | "Sent only when a feature needs it": material and chats sent to the AI; a Study Room bank for up to 6 hours; backups if Google Drive is on |

## Data Models

The fact table is the source of truth for every statement. Paths are relative to the repo root.

| Statement | Source in code |
|---|---|
| Room TTL is 6 hours | `ROOM_LIMITS.ttlMs = 6 * 60 * 60 * 1000` in `worker/tools/studyRoom.ts`; alarm at `expiresAt + 1_000` in `#putRaw`, `worker/tools/roomStore.do.ts` |
| Close deletes the room | `DELETE /api/rooms/:code` → `RoomStoreDO.delete` → `#destroy()` (`deleteAll`, `deleteAlarm`) |
| What a room stores | `StudyRoomRecord`: `hostName`, `members[{ id, name, joinedAt }]`, `password { hash, salt }`, `hostSecretHash`, `bank { payload, title, questionCount }` |
| The bank copy equals the export | `JSON.stringify({ schemaVersion: 1, bank: currentBank, questions })` in `BankView.tsx`; same shape as `downloadBankJson` in `src/lib/bankFile.ts`; includes `QuestionStats` and bank fields such as `sourceSummary` (file names), `examDate`, `studentHobby` |
| Password is a salted hash | `hashRoomPassword`: PBKDF2-SHA256, 100,000 iterations, 16-byte salt |
| Anyone with the code sees names | `GET /api/rooms/:code` returns `toRoomSummary(room)` with no password check |
| Members keep their copy | `saveSharedBankBundles` in `src/lib/bankFile.ts` |
| AI routes and own-key rule | `worker/index.ts`: only `/api/generate-questions` and `/api/research-past-exams` accept the shared key; the others return 403 without `X-OpenRouter-Key` |
| Tutor Q payload | `buildContext` in `src/components/StudyChatPanel.tsx`; `sanitizeStudyChatRequest` in `worker/tools/studyChat.ts`; titles via `/api/study-chat/title` |
| Study Forge payload | up to 40 questions (`slice(0, 40)`) in `ForgeStudioPanel.tsx` and `StudyWorkspaceView.tsx` |
| Exam-time AI calls | Tutor only when `session.mode === 'practice'` and `useOnDemandTranslations` in `ExamSessionView.tsx`; `condenseLearnerMemory` after finalize (own key, 20+ notes) |
| Proxy stores no AI traffic | no KV, D1, R2 or cache use in `worker/` outside the room store; `failure()` and `logUpstreamFailure` log error text only |
| Rate limiting | `checkRateLimit` keys `${bucket}:${CF-Connecting-IP}` (`getClientKey`, `worker/tools/guards.ts`); `RATE_LIMITER` binding 100 per 60 s (`wrangler.toml`); in-memory windows of 1 hour; `shared: false` skips the check |
| Direct browser calls to OpenRouter | `https://openrouter.ai/api/v1/key` in `src/lib/apiKeyCheck.ts` (on save in Settings); `https://openrouter.ai/api/v1/models` in `src/lib/aiPricing.ts`, with `/api/models` as fallback |
| Google Drive backup | `src/lib/backup/googleDriveSync.ts`: GIS script loaded on connect, scope `drive.appdata`, upload to `appDataFolder`, plain JSON, `disconnectGoogleDrive` revokes the token and clears local auth only |
| Backup contents | `createFullBackupPayload` in `src/lib/backup/backupEngine.ts`; settings sanitized to `hasConfiguredKey` |
| Folder backups and safety copy | `initAutoBackupCoordinator(db)` in `App.tsx` writes only to a chosen folder with permission; `RestoreModal.tsx` downloads `practice-exam-safety-prerestore-*.json` |
| Self-hosted fonts and KaTeX | `index.html` links `/fonts/fonts.css`; `public/katex/`; `scripts/check-offline-assets.sh` |
| Chat embeds | `EMBED_HOST_SUFFIXES` in `src/lib/chatVisuals.ts`; `EmbedArtifactCard` in `src/tools/htmlArtifacts.tsx` |
| No cookies or analytics | no `document.cookie`, gtag, Plausible, Sentry or beacon code in `src`, `worker`, `index.html` or `public` |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These were checked by review in this change. They are candidates for wiring tests once new test
files are allowed.

### Property 1: Every AI route is disclosed

*For any* route in `worker/index.ts` that forwards request content to OpenRouter, the Privacy
Policy names the feature and what it sends.

**Validates: Requirements 1.2, 1.4**

### Property 2: The stated room lifetime equals the code

*For any* value of `ROOM_LIMITS.ttlMs`, the hours stated on the Privacy Policy and the landing page
equal `ttlMs / 3,600,000`.

**Validates: Requirements 2.2, 6.2**

### Property 3: Every stored room field is disclosed

*For any* field of `StudyRoomRecord` that holds student data, the Study Rooms section lists it.

**Validates: Requirements 2.1**

### Property 4: Every outside origin is listed

*For any* origin in the `connect-src`, `script-src` or `frame-src` lists of `public/_headers`, the
third-party section names its service.

**Validates: Requirements 3.1**

### Property 5: Every counted bucket is covered

*For any* `checkRateLimit` call that does not pass `shared: false`, the rate-limit section covers
that request type.

**Validates: Requirements 4.2, 4.3**

## Error Handling

Not applicable: no runtime code changed.

## Testing Strategy

- Gates: `npx tsc -b`, `npm run lint`, `npm run format:check`, `npx vitest run`.
- No test pins text in the changed files (searched all `*.test.ts(x)`), so no assertion needed
  updating, and the project rule for this change was no new test files.
- Review: each statement was checked against the Data Models table.

## Known limits

- The "deleted when the host closes it" sentence holds on the Worker deploy with the `ROOM_DO`
  binding. On a Pages deploy without it (audit item 18), `MemoryRoomStore` also writes rooms to the
  per-data-centre edge cache; closing removes only the local copy, and other copies expire by the
  room's `expiresAt`.
- A host tab that is still polling re-creates a room after a 404 (`StudyRoomPanel.tsx`
  rehydrate), so a room closed in one tab can reopen from another with a new 6-hour window.
- Members import the host's per-question practice counts (`normalizeStats` keeps them).
- Learner-memory condensing runs after an exam with the student's own key and no prompt.
- Copy outside this scope still disagrees with the code: the Settings text "Syncs encrypted JSON
  snapshots" (the file is plain JSON), the "Sync to cloud automatically when exams complete"
  switch (nothing reads it), the room panel's "hold only a copy of the questions — never your API
  key or answers" (practice counts are included), PRODUCT.md's "Study Rooms … without any
  server-side storage", the README's "no server-side storage", and FeaturesView's "up to 40
  classmates" (the host takes one of the 40 seats).
- Two statements depend on changes other engineers made on this branch at the same time:
  "Any images you uploaded" is true both before and after the per-batch image change in
  `compileRunner.ts`, and "When a request fails, it logs the error message" describes the new
  `failure()` logging.
