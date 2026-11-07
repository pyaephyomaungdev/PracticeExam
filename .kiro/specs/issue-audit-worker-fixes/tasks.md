# Implementation Plan: Issue audit worker fixes (B6, B8, B10, B11, F04, F11)

## Overview

Each task is one audit finding, done in the file that owns the behaviour. B8 comes first because
the room, chat and catalog work reuse its `failure()` and `OpenRouterError` changes. The project
rule for this change was no new test files, so verification uses the existing suites and the
standard gates.

## Tasks

- [x] 1. Map upstream failures to safe statuses and messages (B8)
  - [x] 1.1 Add `OpenRouterError`, `openRouterError`, `logUpstreamFailure` and the
    `OpenRouterKeySource` type to `worker/tools/openrouterJson.ts`
    - Fixed wording for 429, 401/403, 402 and 504; 502 naming the status otherwise
    - `forKeySource('shared')` turns 401/402/403 into 503 with the shared-key message
    - _Requirements: 2.2, 2.4, 2.5, 2.6, 2.7, 2.8_
  - [x] 1.2 Throw the new errors from `callOpenRouterJson`
    - Key failures throw at once; one transient retry in total; a ladder ending on a rate limit
      still reports it; provider bodies only logged
    - _Requirements: 2.2, 2.4, 2.5, 2.7, 2.8, 2.9_
  - [x] 1.3 Throw the new errors from `callOpenRouterWithRetry` in
    `worker/tools/openrouterClient.ts`
    - Drop the `error.metadata.raw` echo; record `Retry-After`; keep the free-model copy with
      statuses 429 and 502
    - _Requirements: 2.2, 2.3, 2.7, 2.8_
  - [x] 1.4 Share one non-2xx handler between `runStudyChat` and `streamStudyChat`, and stop
    `describeProviderError` echoing provider text
    - _Requirements: 2.3, 2.4, 2.5, 2.7, 2.8_
  - [x] 1.5 Rework `failure()` in `worker/index.ts`
    - Non-HttpError: route fallback plus `console.error`; `OpenRouterError`: `forKeySource` plus
      `Retry-After` on 429; AI routes pass `headers`; shared-key routes pass `keySourceOf(c)`
    - Keep the YouTube tools' own "Invalid YouTube …" copy as an `HttpError(400)`
    - _Requirements: 2.1, 2.2, 2.6_
  - [x] 1.6 Update the `openrouterJson.test.ts` assertion that expected the old 401 wording
    - _Requirements: 2.4_

- [x] 2. Measure room banks in UTF-8 bytes and cap them at 1.5 MB (B6)
  - [x] 2.1 Set `ROOM_LIMITS.maxBankBytes` to `1_500_000` in `worker/tools/studyRoom.ts`
    - _Requirements: 1.2_
  - [x] 2.2 Compare `TextEncoder` byte length in `POST /api/rooms` and return the 413 copy with
    the size rounded up to 0.1 MB
    - _Requirements: 1.1, 1.2, 1.3_

- [x] 3. Bound `/api/models` (B10)
  - [x] 3.1 Add a 5-second `AbortSignal.timeout`, `Cache-Control: public, max-age=600` on upstream
    success, and `checkRateLimit(c, 'models', { max: 120, windowMs: HOUR_MS })`
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 4. Close the chat stream once and honour Stop (B11)
  - [x] 4.1 Add the `closed` flag, guard `emit` and `close`, and drop the inner close in the
    `tool_calls` branch of `streamStudyChat`
    - _Requirements: 4.1, 4.4_
  - [x] 4.2 Add `cancel()` that cancels the upstream reader
    - _Requirements: 4.2_
  - [x] 4.3 Accept `signal`, combine it with the connect timeout through `anySignal`
    (`AbortSignal.any` or a linked controller), and pass `c.req.raw.signal` from the route
    - _Requirements: 4.3_

- [x] 5. Fix the HTML artifact and embed iframes (F04, F11)
  - [x] 5.1 Use `/<head(?=[\s>])[^>]*>/i` and `/<html(?=[\s>])[^>]*>/i` in `withArtifactCsp`, keep
    the wrap fallback, and soften the module comment about what the CSP blocks
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [x] 5.2 Give the embed iframe `allow-same-origin allow-popups`,
    `strict-origin-when-cross-origin` and the `allow` list; leave the `srcdoc` iframe at
    `allow-scripts`
    - _Requirements: 6.1, 6.2, 6.3_

- [x] 6. Checkpoint: run the gates
  - `npx tsc -b`, `npx eslint worker src/tools/htmlArtifacts.tsx`,
    `npx prettier --check worker src/tools/htmlArtifacts.tsx`, `npx vitest run worker src/tools`,
    then the full `npx vitest run`

- [ ] 7. Follow-up checks outside this change
  - [ ] 7.1 Check the embed iframe live with real YouTube, GeoGebra and H5P URLs
    - _Requirements: 6.1_
  - [ ] 7.2* Add property tests for Properties 1–8 in design.md once new test files are allowed
    - _Requirements: 1.1, 2.1, 2.8, 4.1, 5.1_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "5.1", "5.2"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "2.2", "4.1", "4.2", "4.3"] },
    { "id": 2, "tasks": ["1.6", "6"] },
    { "id": 3, "tasks": ["7.1", "7.2"] }
  ]
}
```

Task 1.1 adds the error types that 1.2–1.5 throw and map. Task 2.2 reports its 413 through the
`failure()` from 1.5. Tasks 4.1–4.3 build on the shared chat error handler from 1.4. The
checkpoint (6) runs after everything else in this change.

## Notes

- Tasks marked with `*` are optional.
- No commits were made; the change is left in the working tree of
  `fix/ui-ux-audit-2026-11-07` for review.
