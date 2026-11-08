# Project issue audit — 2026-11-07

Scope: the whole repo (client, worker, deploy/PWA, marketing). Method: five parallel code audits
(exam, banks/settings/backup, Generator Studio, study surfaces, worker/infra), each finding
checked against the code, plus a browser pass at 1440 px and 360/390 px on 13 routes. Items
already marked DONE / by-design in `plans/README.md` were excluded.

Starting state: lint, format, typecheck, 1,522 tests, build, token/size/offline guards and
`npm audit --omit=dev` all passed. The issues below are ones those gates do not catch.

Browser-confirmed before fixing:

- Settings re-read its record about **2,100 times per second** (effect loop) and reverted
  model/language changes. After the fix: 4 reads on load, then 0.
- Reloading on the exam briefing skipped the briefing; the countdown had been running since the
  paper was created (`elapsedSec` 41 with no `briefedAt`). After the fix: the briefing returns
  and `elapsedSec` stays 0.
- The empty Home screen led with an amber "Did your browser cache get cleared?" banner. Its
  magenta button competed with "Create question bank", which fell below the fold at 360 px.

## 1. Fixed in this branch (UI/UX)

### Exam

| Fix | Files |
|---|---|
| Briefing no longer skipped and the clock no longer runs before Begin. Autosave waits for Begin. | `ExamSessionView.tsx` |
| The briefing has a way out ("Not now — back to the bank"). The Resume card shows "Paper not started" instead of a false countdown or "time ran out". | `ExamBriefingCard.tsx`, `ResumeExamCard.tsx` |
| Shortcuts: T/F answer true/false items, A–H reach every option (F included), flag moved to **M**. Both shortcut lists updated. | `ExamSessionView.tsx`, `ExamBriefingCard.tsx` |
| Review: "All banks" → "Back to bank" in the page and in the header (it opens the bank). The fallback is `/app`, not the landing page. Late header lookups can no longer show the previous route's title. | `ExamReviewView.tsx`, `App.tsx` |
| "Retry missed" → "New + missed first", which matches what the strategy does. Accessible names now contain the visible text. | `ExamReviewView.tsx` |
| Retake buttons lock while the new paper is built (a double-click made two papers). An empty bank shows an error instead of creating a 0-item paper. | `ExamReviewView.tsx`, `App.tsx` |
| Item numbers keep their paper position under filters. The SHOW/HIDE chip follows the real state. "Read only the N missed answers" now scrolls the list into view. | `ExamReviewView.tsx` |
| A11y: `aria-pressed` on options and filter tabs; rail rows announce answered/flagged. The word counter is no longer read out after every word. | `ExamSessionView.tsx`, `ExamReviewView.tsx`, `ShortAnswerBox.tsx` |
| Matching answers use the design-system select instead of a native `<select>`. `CustomSelect` gained `disabled` and `wrapLabels`. | `MatchingAnswer.tsx`, `ui/CustomSelect.tsx` |
| Copy, colour and size: mobile "OMR (n/m)" → "Sheet (n/m)". In the submit dialog, unanswered is amber and flagged is crimson. Contrast of the "/" divider fixed. "Discard paper" got a 44 px touch target. | `ExamSessionView.tsx`, `ResumeExamCard.tsx` |

### Home, bank, settings, shared UI

| Fix | Files |
|---|---|
| Settings effect loop fixed. Model and language choices persist (verified: change → Save → reload). | `SettingsView.tsx` |
| `window.alert` replaced by a dialog. "Back to Dashboard" → "All banks", "Done" → "Cancel". The misleading "Auto-save active • N triggers" caption is gone. Added links to Features/Privacy/Terms, which the app had no visible route to. | `SettingsView.tsx` |
| Empty Home has one primary action. Restore now sits in a quiet, collapsed "Lost your banks…?" section. | `HomeView.tsx` |
| With two dialogs open, only the top one handles Tab and Escape. Before, Tab kept jumping back and Escape closed both. Dialog title ids are unique, titles wrap instead of truncating, and the close buttons got bigger. | `useUIPrimitives.ts`, `ConfirmModal.tsx`, `ModalDialog.tsx` |
| Action menu: focus returns to its trigger after a dialog closes, and the visible label is the accessible name. | `ui/ActionMenu.tsx` |
| App-shell routes sit behind an error boundary (a render error blanked the whole app). | `App.tsx` |
| Edit-bank dialog resets level and hobby. Delete and join failures show an alert. "Fix automatically" only appears when something can be fixed and reports the real result. An imported copy is named "(copy)". | `BankView.tsx`, `HomeView.tsx` |
| Restore dialog copy no longer says "Cloud Snapshot" for files, "ACTIVE CLUSTER" or "AppData". Its badge is neutral. | `backup/RestoreModal.tsx` |
| Raw hex and tofu glyphs replaced (sparkline dots; ✕ rendered as a box). | `BankProgressPanel.tsx`, `ui/ModelPicker.tsx` |

### Generator Studio

| Fix | Files |
|---|---|
| "Upload folder/files" are real buttons. They were labels pointing at `display:none` inputs, which keyboard users could not reach. | `GeneratorStudioView.tsx` |
| Dropping unsupported items no longer leaves the spinner running forever. Skipped files are listed with reasons. `.doc` and binary files are rejected with a clear message instead of being read as garbage. | `GeneratorStudioView.tsx`, `lib/documentParser.ts` |
| YouTube failures are reported (`allSettled` had swallowed them), and the pasted links are kept. A translation attempt without a key shows a notice. | `hooks/useYouTubeTranscripts.ts`, `hooks/useOnDemandTranslations.ts` |
| The toolbelt shows the tools the compile will actually use in Auto mode. | `GeneratorStudioView.tsx` |
| Cancel shows "Cancelling after this batch…". The browser asks before a reload or close mid-compile. A stale error is cleared on Back. | `GeneratorStudioView.tsx` |
| PDF page-range fields commit on blur/Enter (they were clamped on every keystroke). | `GeneratorStudioAtoms.tsx`, `GeneratorStudioView.tsx` |
| Scanned-PDF block: honest copy, design tokens, shared Spinner. Starting OCR on a second PDF can no longer re-enable the first one's button. A warning appears when more than 3 images are added. | `GeneratorStudioView.tsx` |
| A11y and copy: `aria-pressed`/`switch` on selections, `role="alert"` on errors, a live status line, a progressbar, real labels on the URL fields, Enter submits. Step titles wrap on phones, and the step-1 error points to controls the student can reach. | `GeneratorStudioView.tsx` |
| The auto-filled title and code never overwrite what the student typed. | `GeneratorStudioView.tsx`, `hooks/useYouTubeTranscripts.ts` |

### Study (tutor, flashcards, Forge)

| Fix | Files |
|---|---|
| Flashcard review no longer skips every other card, and its counter no longer runs backwards. Double-tap is guarded. The dead "Review again" button became "Practise all N cards (schedule unchanged)". | `FlashcardReview.tsx` |
| Screen readers can read flashcard text (an `aria-label` replaced it). | `FlashcardReview.tsx`, `ChatFlashcards.tsx` |
| Deleting a conversation from the chat panel asks first, and a reply still streaming into it is aborted. The end of a reply is announced. The edit hint now matches branching. | `StudyChatPanel.tsx` |
| The full-page chat uses `h-dvh`, which keeps the composer visible on phones. The drawer closes after you pick a conversation. The route waits for the questions to load. | `ChatFullscreenView.tsx`, `App.tsx` |
| Inputs are 16 px on phones, so iOS no longer zooms in on focus. | chat, studio, Forge, short answer |
| Forge: picking a tile no longer discards the paid artifact. The focus field has a visible label, tile descriptions show without hover, Generate explains why it is disabled, and PPTX shows busy and error states. | `ForgeStudioPanel.tsx` |
| The artifact "Expand" button is visible on touch and no longer covers counters. Copy/Retry/checkpoint-dot targets reach 24 px. The tablist became a group. Rounded corners were removed. | `ArtifactPreview.tsx`, `CopyButton.tsx`, `ChatCheckpoint.tsx`, `StudyChatThreadsRail.tsx` |

### Marketing and PWA

| Fix | Files |
|---|---|
| Skip link added. The legal contents list moves focus to the chosen section. The header fits 320–360 px. Card links reach 44 px on phones. "32-character alphabet" corrected to 31. | `MarketingLayout.tsx`, `LegalDocument.tsx`, `LandingView.tsx`, `App.tsx` |
| Manifest name is now "Practice Exam". Added `id`, PNG 192/512, a maskable icon and an apple-touch-icon, Open Graph tags and `<noscript>`. The offline page shows the brand name. | `public/manifest.webmanifest`, `public/icons/*`, `index.html`, `public/sw.js` |

Verification after the fixes: typecheck, lint, format, **1,522/1,522 tests**, build, token,
size and offline guards are all green. The flows above were re-checked in the browser.

## 2. Open issues (not changed here — functional, security or a product decision)

### P1

1. **"New numbers" strips marks, penalty and section from a blueprint item.** The re-rolled
   item is worth 1 mark, so full marks become unreachable. `ExamSessionView.tsx`
   `runMutateCurrentParametric`; only `stampSection` in `parametricEngine.ts` adds those fields.
2. **Backup switches do nothing.** The folder triggers and cloud auto-sync are written but never
   read, and automatic Drive sync never runs (`autoBackupCoordinator.ts`). Decide: wire them or
   remove them.
3. **Offline exams depend on luck.** `sw.js` precaches only `/`, `/index.html` and `/logo.svg`.
   A lazy exam chunk never fetched since the last deploy fails offline, and old assets are never
   pruned. A build-time precache manifest is needed.
4. **The Privacy Policy and landing copy contradict the code.** Study Rooms store the bank, names
   and a password hash in Durable Objects for up to 6 h. Chat, Forge, OCR and translation also
   send material. Google Drive is not listed. The rate limiter is keyed by IP. Google Fonts and
   jsDelivr are no longer used. Owner/legal review required (`PrivacyView.tsx`, `LandingView.tsx`).

### P2

5. A retake loses the topic scope (the session has no `topics` field). Per-item dwell is lost on
   resume.
6. Overwrite restore proceeds even when the safety copy fails (`RestoreModal.tsx`).
7. Import keeps question ids, so importing the same file twice can move questions out of the
   first bank (`questionQuality.ts` / `HomeView.tsx`).
8. Expand-bank writes a stale bank record: concurrent cost and metadata changes are lost and
   serial codes can repeat (`GeneratorStudioView.tsx`).
9. The cost estimate ignores tools and the number of languages. The recovery buttons quote fixed
   prices. OCR cost is neither estimated nor recorded, and OCR sends up to 30 PNG pages in one
   request (20 MB cap).
10. Images go only with batch 1 and at most 3 are read. The UI now warns; the root cause is
    still open.
11. The chat spend cap is enforced only on Send/Enter. Retry, teach-back, suggestions and
    resend bypass it.
12. A checkpoint finished inside the artifact preview does not record its result.
13. In `htmlArtifacts.tsx` the CSP-injection regex also matches `<header>`, so the meta tag can
    land in the body and be ignored. The embed iframe sandbox and `no-referrer` probably break
    YouTube/GeoGebra (needs a live test).
14. Stale-build recovery can reload forever because its guard is cleared on every boot.
15. The CSP is still Report-Only. Its documented flip would break openrouter.ai, Google Drive and
    GIS, and there is no report endpoint.
16. Offline print loses KaTeX styling (`/katex/` is not cached by the service worker).
17. Creating a room fails with a raw 500 for banks around 2–4 MB (Durable Object value limit).
18. On a Pages deploy, ROOM_DO and RATE_LIMITER are missing, so rooms fall back to per-isolate
    memory. A standalone Worker deploy lacks the `_headers` security headers.
19. The worker returns raw upstream error text, and every OpenRouter failure becomes HTTP 500.
20. The dev server binds to the LAN (`host: true`) with the developer's key as the shared key.
    The dev middleware also buffers streams.

### P3

- `/api/models` has no timeout, rate limit or cache. The chat SSE stream closes twice and Stop
  does not cancel upstream.
- `scripts/check-bundle-size.sh`: the backticks in its error message run `npm run build`. CI has
  no `permissions:` block, runs `tsc` twice, and has no `wrangler deploy --dry-run`.
- The entry chunk is now about 550 kB against the 452 kB recorded in `plans/` (budget 600 kB).
- Every route waits at least 1.5 s on the logo loader (`MIN_LOGO_LOAD_MS`; product decision).
- The Studio re-renders the hidden step 2 on every keystroke (performance).
- The Resume card's remaining time does not tick. Retakes copy `briefedAt` and skip the briefing
  (confirm this is intended).
- The bank page has two primary "Take an exam" buttons in its empty state. Setup-page field
  labels are tiny mono, against DESIGN.md's label rule.
- `plans/README.md` links `reports/quality-round-7.md` and `quality-round-8.md`, which do not
  exist.

## 3. Requirements and gaps (what the product still needs)

- **Study loop:** a real "retry the questions I missed" paper. Cross-outs and section timing that
  survive resume. A pace readout on phones. A "show all" for past attempts (only 8 are listed).
- **Compile:** save each batch so a compile can resume, keep a wizard draft, add a cross-tab
  compile lock, per-page OCR for mixed PDFs, `.pptx` support, and studio file-size limits with
  reasons.
- **Data:** itemised import reports, and recognising a full backup when it is dropped on Home
  Import. Persist Forge artifacts generated from the bank page.
- **Quality:** browser E2E tests (offline exam, service-worker update, marketing routes,
  axe/Lighthouse). Component tests for `ExamSessionView` and `ExamReviewView`.
- **Operations:** error reporting (Sentry/Logpush, CSP reports, `[observability]`), one
  canonical deploy target with all bindings and headers, preview environments, and a
  service-worker update prompt with a "ready offline" indicator.
- **Legal/SEO:** operator contact (`CONTACT_EMAIL` is empty), a way to delete room data, an
  updated privacy policy, `robots.txt`/`sitemap.xml`, and prerendered marketing pages for link
  previews.
- **To run it:** `OPENROUTER_API_KEY` (dev) or `.dev.vars` (worker), a Cloudflare account with
  the Durable Object and rate-limiter bindings, and a Google OAuth client for Drive backup.

## 4. Round 2 — status of the open issues (same day)

Specs for each track are in `.kiro/specs/` (`student-experience-round-2`,
`issue-audit-worker-fixes`, `offline-precache-hardening`, `generator-studio-audit-fixes`,
`privacy-data-claims`). After round 2: lint, format, typecheck, **1,551 tests**, build, the token,
size (560 kB) and offline guards, the wrangler dry-run and `npm audit --omit=dev` all pass.

| # | Issue | Status |
|---|---|---|
| 1 | Re-roll strips marks/penalty/section | **Fixed** — browser-checked: a 5-mark item stays "+5" |
| 2 | Backup switches do nothing | **Fixed** — one real folder switch; Drive auto-sync after changes (≤ every 10 min, no popups; asks for "Sync now" once the sign-in is about an hour old) |
| 3 | Offline exams depend on luck | **Fixed** — build-time precache list in `sw.js` (40 files, about 2.1 MB), stale assets pruned, `/katex/` cached; checked offline in headless Chrome |
| 4 | Privacy copy contradicts the code | **Fixed** — rewritten from verified facts; needs owner/legal review before release |
| 5 | Retake loses topics; dwell lost on resume | **Fixed** — retakes also open on the briefing card |
| 6 | Overwrite restore without a safety copy | **Fixed** |
| 7 | Import moves questions between banks | **Fixed** |
| 8 | Expand-bank stale write, repeated serials | **Fixed** |
| 9 | Estimate ignores tools/languages; fixed prices; OCR size and cost | **Fixed** |
| 10 | Images only in batch 1 | **Fixed** — up to 3 different images per batch, round-robin |
| 11 | Chat spend cap bypass | **Fixed** |
| 12 | Checkpoint result lost in preview | **Fixed** |
| 13 | Artifact CSP regex; embed sandbox | **Fixed** — embeds still need a live check |
| 14 | Stale-build reload loop | **Fixed** |
| 15 | CSP flip incomplete | **Partly** — policy now lists every origin the app uses; still Report-Only until a report endpoint exists and `pe:html`/jsSandbox stop inheriting it |
| 16 | Offline print loses KaTeX | **Fixed** |
| 17 | Large-bank room creation fails | **Fixed** — UTF-8 byte cap of 1.5 MB with a clear 413 message |
| 18 | Pages deploy lacks ROOM_DO/RATE_LIMITER | **Open (owner decision)** — options documented in README |
| 19 | Worker leaks upstream text, always 500 | **Fixed** — 429/401/402/503/504/502 mapped, no provider text |
| 20 | Dev server on the LAN, no dev streaming | **Fixed** — localhost by default (`VITE_LAN=1` to opt in), streams |
| P3 | `/api/models`, SSE close/cancel, scripts/CI, loader floor, studio typing, resume tick, duplicate CTA, plan links | **Fixed** |
| P3 | Entry chunk growth; setup-page label style | **Open (minor)** |

New for students in round 2: "Retry the N I missed" (an untimed paper with fresh numbers),
"Show all N attempts", "Ask Tutor Q about this bank" in Bank Actions, an itemised import report,
full backups accepted by Home → Import, a Studio draft that survives a reload, a Tutor Q offline
notice, and faster page changes (a 450 ms loader floor instead of 1.5 s).

Still open from section 3: resumable compiles and a cross-tab compile lock, cross-outs and
section timing that survive resume, a pace readout on phones, browser E2E tests, error
monitoring, operator contact details, and saving Forge artifacts generated from the bank page.

## 5. Round 4 (2026-11-08): owner decisions and a full UI/UX pass

The owner delegated the open decisions ("decide as you see fit") and asked for every UI/UX
problem to be fixed.

| Open item | Decision |
|---|---|
| 15 CSP still Report-Only | Stays Report-Only for now. It now reports to `/api/csp-report`, which logs only the directive, blocked origin and page path (`csp-violation`). Enforce after a clean week or two of reports, once `pe:html` and the JS sandbox stop inheriting the policy (`public/_headers`). |
| 18 Pages lacks ROOM_DO / RATE_LIMITER | Pages stays the canonical deploy. Bind `ROOM_DO` in the Pages dashboard to the standalone Worker's `RoomStoreDO` (steps in README). `RATE_LIMITER` is not available to Pages Functions, so the memory limiter stays there. Room responses now say `storage: 'memory' \| 'durable'`, and the host is told plainly when classmates may fail to join. |
| Empty contact email | Set at build time with `VITE_CONTACT_EMAIL`. No address is hard-coded; the contact section stays hidden until it is set. |
| Spec questions (4 specs) | Recorded under "Decisions" in each spec's `requirements.md`. |

UI/UX method: five code audits (exam flow; home, bank, progress, settings and backup; Generator
Studio; Tutor Q, flashcards, Forge and rooms; shell, marketing, typography and first load) plus
axe-core and layout checks in headless Chromium at 390 px and 1280 px. Fixes ran in five tracks
with separate file ownership. Main results:

- **Myanmar text:** a `scriptAttrs()` helper sets `lang="my"` / `data-script="my"`, and those
  elements get a 1.8 line height. Truncation and tight leading were removed from titles, topics,
  questions, options, chat, flashcards and names across the app. The Myanmar font is precached,
  and Tailwind's font utilities carry the Myanmar chain.
- **Exam:** cross-outs, the open question, time per question and the clock survive a reload;
  Back can no longer make a second paper; a compact pace chip on phones; section time; Submit
  shows progress; plain copy; setup labels follow the design rules; results explain auto-submit;
  timed papers never call AI.
- **Studio:** each paid batch is saved as it arrives; cancel and short runs say what was saved,
  with "Open bank" and "Add the rest"; a compile lock across tabs; offline states; images are
  downscaled; simpler phone layout with a sticky action bar; the header asks before stopping a
  compile.
- **Home, bank, settings:** model and language save on change; a Drive restore path that works
  after data loss; one primary action per page; consistent names; plain backup copy and local
  times; an export dialog; questions listed 50 at a time; error cards instead of endless loaders.
- **Study:** flashcards show the answer before grading; a clear Tutor Q key panel with "How do I
  get a key?"; the composer stays above the keyboard; Forge saves what the bank page generates;
  plain room errors.
- **Shell and first load:** the entry chunk fell from 560 kB to 124 kB (marketing and app pages
  are lazy chunks; the offline precache still covers them); service-worker updates wait for the
  student ("A new version is ready" + Reload); route focus and tab titles; the confusing
  logo double-tap was removed.

Verified in the browser: the phone exam flow (answer, cross out, Next, reload → resumes on the
same question with the cross-out and answer kept), desktop submit → results, flashcards, the
Tutor Q key panel, settings, studio and landing. Gates: lint, format, typecheck,
**1,631 tests**, build, size (124 kB ≤ 142 kB), offline (91 files precached), tokens, wrangler
dry-run and `npm audit --omit=dev` all pass.

Still open: a bank-level "Translate this bank" action (timed papers now point to practice for
translation); moving the app-shell route wrappers out of the entry so landing visitors skip
Dexie (101 kB); a Myanmar UI translation (the UI is English by product decision).

## 6. Round 5 (2026-11-08): Study workspace consistency and phone layout

The owner noticed that parts of the UI did not line up and asked for the phone to work as well.
Both screenshots were the Study workspace on a laptop. Reproduced at 1440×780, 820 and 360–390 px
with a seeded Tutor Q conversation.

Found and fixed:

| Where | Problem | Fix |
|---|---|---|
| Tutor Q | A student's message and the tutor's reply were right- and left-aligned at 85% and 92%, so their edges were out of line with each other and with the composer, which ran the full pane width. | Every message is a full-width box; the transcript, composer and key panel share one 760px column. |
| Left rail | Flashcards and Make got icon cards with shadows; Tutor Q got one-line rows with a different selected style and no group rules, so the rail changed shape when switching tool. | One tool list in every tool. |
| Title bar | In Tutor Q the title became the conversation's name; a Myanmar name grew the bar and moved everything below it. | The title is always the open tool. The conversation's title has its own bar above the transcript (with Chats and Full chat). |
| Pane edges | A 6px resize handle sat between the rail and the pane, so every bar's bottom rule stopped short of the rail's border. | The handle has zero width and sits on the border. |
| Flashcards | The "Topic" tab had no padding (`sm:not-sr-only` resets it). A bordered "Question" chip in the card header looked like a button. "All topics 100" read as 100 topics. Two toolbar rows. | Real label plus a decorative tab; chip removed; badges say "100 cards"; one toolbar. |
| Make | The key notice ran the full width while the card beside it stopped at 576px. | One 896px column. |
| Tutor Q replies | Markdown tables showed as raw `\| a \| b \|` lines. | Tables render (pipes inside `$…$` and code stay in their cell) in a keyboard-scrollable region; code blocks got the same. |

Phone:

- The study title bar is one row (back arrow, title, code line) instead of three; Make's seven kinds scroll along one row instead of wrapping into four; the flashcard toolbar is two rows.
- The Tutor Q composer is one row (attach, cost, model, Send) and its follow-up actions hide while the keyboard is up.
- The full-page chat header no longer spends five lines on a long bank title.
- Verified at 360 px on landing, bank, setup, exam, results, progress, settings, studio, all three study tools and the full chat: no horizontal overflow.

Checked, not changed: the full-page chat keeps its dark header and the Study workspace its light one;
say if they should match.
