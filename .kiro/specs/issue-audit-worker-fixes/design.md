# Design Document

## Overview

Six audit findings are fixed with small, local changes. The largest is B8: upstream OpenRouter
failures now become a typed `OpenRouterError` at the place where the response arrives, and the
route layer, which is the only layer that knows whose key was used, picks the final status and
message. Everything else (room size, catalog proxy, streaming, artifact iframes) is a contained
edit in the file that owns the behaviour.

Files changed:

| Finding | Files |
|---|---|
| B6 room size | `worker/index.ts`, `worker/tools/studyRoom.ts` |
| B8 error mapping | `worker/index.ts`, `worker/tools/openrouterJson.ts`, `worker/tools/openrouterClient.ts`, `worker/tools/studyChat.ts` |
| B10 `/api/models` | `worker/index.ts` |
| B11 streaming | `worker/tools/studyChat.ts`, `worker/index.ts` |
| F04 CSP placement | `src/tools/htmlArtifacts.tsx` |
| F11 embed iframe | `src/tools/htmlArtifacts.tsx` |

## Architecture

```mermaid
flowchart LR
  Client -->|X-OpenRouter-Key?| Route[Hono route in worker/index.ts]
  Route --> Tool[orchestrator / studyForge / studyChat / learnerMemory]
  Tool --> Helper[callOpenRouterWithRetry / callOpenRouterJson / chat fetch]
  Helper -->|non-2xx| ORE[OpenRouterError: own-key wording, upstreamStatus, retryAfter]
  Helper -->|body| Log[console.warn, server only]
  ORE --> Failure["failure(err, fallback, status, keySource)"]
  Failure -->|keySource = shared and 401/402/403| S503[503 shared-key message]
  Failure -->|otherwise| Own[err.status + err.message, Retry-After on 429]
  Failure -->|not an HttpError| Fallback[route fallback + console.error]
```

The key source is decided in one place, `keySourceOf(c)` in `worker/index.ts`: a request is on
the own key when `X-OpenRouter-Key` is present and non-empty, and on the shared key otherwise.
This mirrors the existing `userKey || sharedKey` logic in the routes. Only
`/api/generate-questions` and `/api/research-past-exams` can run on the shared key; every other
AI route already requires the own key.

## Components and Interfaces

### `worker/tools/openrouterJson.ts`

- `type OpenRouterKeySource = 'own' | 'shared'`.
- `class OpenRouterError extends HttpError` with `upstreamStatus` and optional `retryAfter`.
  `status` and `message` assume the own key. `forKeySource('shared')` returns 503 and the
  shared-key message for upstream 401/402/403, and the error's own status and message otherwise.
- `openRouterError(upstreamStatus, model, retryAfter?)` builds the error from a fixed table:

  | Upstream | Status | Message |
  |---|---|---|
  | 429 | 429 | The AI service is busy — wait a moment and try again. |
  | 401, 403 | 401 | Your OpenRouter key was rejected — check it in Settings. |
  | 402 | 402 | Your OpenRouter account is out of credits. |
  | 504, timeout, network | 504 | The AI service did not respond in time. Try again in a moment. |
  | anything else | 502 | The AI service could not complete the request for '<model>' (error <status>). Try again, or pick another model. |

- `logUpstreamFailure(model, status, body)` logs the provider message with `console.warn`.
- `callOpenRouterJson` throws these errors. Key failures throw at once. A 429 or 502–504 gets one
  retry in total (the old loop could retry at every ladder rung). A ladder that ends on a
  rate limit still reports the rate limit; a ladder exhausted by parameter rejections reports
  `No provider could serve "<model>" for this request. Try another model.` (502).

### `worker/tools/openrouterClient.ts`

`callOpenRouterWithRetry` keeps its retry ladder and records `Retry-After` from the last response.
The `error.metadata.raw` / `error.message` echo is removed; the body is logged instead. Free models
keep their specific 429 and "no provider" messages, now with statuses 429 and 502. All other
failures go through `openRouterError`.

### `worker/tools/studyChat.ts`

- `chatUpstreamError(response, model)` replaces the duplicated non-2xx blocks of `runStudyChat` and
  `streamStudyChat`. It keeps the 415 (image on a text-only model) and 502 (model unavailable)
  copy, keeps the chat rate-limit copy as an `OpenRouterError` so `Retry-After` passes through,
  and maps everything else with `openRouterError`.
- `describeProviderError` no longer appends provider text to mid-stream error frames; the stream
  logs the provider message instead.
- `streamStudyChat` accepts `signal?: AbortSignal` (the route passes `c.req.raw.signal`). The fetch
  signal is `anySignal([connectTimeout, requestSignal])`, which uses `AbortSignal.any` when the
  runtime has it and a linked `AbortController` otherwise.
- The returned `ReadableStream` shares a `closed` flag and the upstream `reader` between `start`
  and `cancel`. `emit` is a no-op once closed, the `tool_calls` branch returns and lets `finally`
  close, `finally` closes only if not yet closed, and `cancel(reason)` sets the flag and calls
  `reader.cancel(reason)`.

### `worker/index.ts`

- `failure(err, fallback, defaultStatus, keySource = 'own')` returns `{ error, status, headers? }`.
  `OpenRouterError` goes through `forKeySource` and adds `Retry-After` on a 429. Other HttpErrors
  pass through. Anything else is logged with `console.error` and answered with the route fallback.
- AI routes pass `headers` to `c.json`. The two routes that can use the shared key pass
  `keySourceOf(c)`.
- The YouTube routes convert the tool's own "Invalid YouTube …" plain `Error` into an
  `HttpError(400)`, so that validation copy still reaches the student under the new rule.
- `/api/models`: `checkRateLimit(c, 'models', { max: 120, windowMs: HOUR_MS })`, a 5-second
  `AbortSignal.timeout` on the upstream fetch, and `Cache-Control: public, max-age=600` on the
  upstream success response only.
- `/api/rooms`: the bank size is `new TextEncoder().encode(payload).byteLength`, compared with
  `ROOM_LIMITS.maxBankBytes`, inside the existing `HttpError(413)` path.

### `worker/tools/studyRoom.ts`

`ROOM_LIMITS.maxBankBytes` becomes `1_500_000` (UTF-8 bytes) with a comment on why.

### `src/tools/htmlArtifacts.tsx`

- `withArtifactCsp` uses `/<head(?=[\s>])[^>]*>/i` and `/<html(?=[\s>])[^>]*>/i`, so `<header>`
  no longer matches. The wrap-in-a-document fallback is unchanged.
- The module comment now says the CSP blocks fetch/XHR and remote resources, and that it cannot
  stop the frame navigating itself.
- `EmbedArtifactCard`'s iframe gets `allow-same-origin` and `allow-popups`, the
  `strict-origin-when-cross-origin` referrer policy and the `allow` list. `HtmlArtifactCard`'s
  `srcdoc` iframe keeps `sandbox="allow-scripts"`.

## Data Models

No stored data changes shape. `ROOM_LIMITS.maxBankBytes` changes from `4 * 1024 * 1024` (compared
with UTF-16 length) to `1_500_000` (compared with UTF-8 bytes). The client imports `ROOM_LIMITS`
but does not read `maxBankBytes`.

Error responses keep the `{ error: string }` body. New statuses a client can now see: 402, 503
(shared key unavailable), 504 (upstream timeout), and 429 from upstream rate limits with an
optional `Retry-After` header.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These were checked by example in this change (see Testing Strategy). They are the candidates for
property-based tests once new test files are allowed.

### Property 1: Room size is the UTF-8 byte length

*For any* bank payload string, the size the room route compares with `ROOM_LIMITS.maxBankBytes`
equals `new TextEncoder().encode(payload).byteLength`, and the payload is refused with 413 exactly
when that size exceeds 1,500,000.

**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: The size in the 413 message never reads as the limit

*For any* byte count over 1,500,000, the formatted size is at least `bytes / 1,000,000` and is
greater than "1.5".

**Validates: Requirements 1.2**

### Property 3: Unexpected errors never reach the client

*For any* thrown value that is not an `HttpError`, `failure()` returns the route fallback and the
route's default status, and logs the value once with `console.error`.

**Validates: Requirements 2.1**

### Property 4: Provider text never reaches the client

*For any* upstream status and any upstream error body containing a marker string (in
`error.message` or `error.metadata.raw`), no HTTP response body or SSE frame from the Worker
contains the marker.

**Validates: Requirements 2.7, 2.8**

### Property 5: Upstream statuses map to fixed statuses

*For any* upstream failure status and key source, the response status is 429 for 429. On the own
key it is 401 for 401 or 403, and 402 for 402. On the shared key it is 503 for 401, 402 or 403. It
is 504 for 504 or a timeout, and 502 otherwise. `Retry-After` is passed through unchanged on a 429.

**Validates: Requirements 2.2, 2.4, 2.5, 2.6, 2.7**

### Property 6: One transient retry

*For any* sequence of upstream answers that are all 429 or 502–504, `callOpenRouterJson` calls
`fetch` at most twice before it throws.

**Validates: Requirements 2.9**

### Property 7: The chat stream ends cleanly

*For any* sequence of upstream SSE frames, and a client cancel at any point or none, consuming the
Worker's stream never throws, the stream is closed at most once, nothing is enqueued after it is
closed, and a cancel reaches the upstream reader.

**Validates: Requirements 4.1, 4.2, 4.4**

### Property 8: The CSP meta lands in the head

*For any* artifact document built from fragments that may include `<header>` elements, an
optional `<html>` tag and an optional `<head>` tag with any attributes or letter case,
`withArtifactCsp` output contains the CSP meta exactly once, inside the head, before any body
content.

**Validates: Requirements 5.1, 5.2, 5.3**

## Error Handling

- Messages sent to students come only from `HttpError` (including `OpenRouterError`) or from the
  route fallback.
- Provider bodies are logged with `console.warn` at the point of failure; unexpected errors are
  logged with `console.error` in `failure()`.
- The translation and OCR sub-agents (not changed here) swallow errors and put `err.message` into
  a 200 response's warnings. Because `OpenRouterError` messages never contain provider text, that
  path no longer leaks either.

## Testing Strategy

The task did not allow new test files, so verification uses the existing suites plus a throwaway
script kept outside the repository.

- Existing suites: `npx vitest run worker src/tools` and the full `npx vitest run`.
  One assertion changed: `openrouterJson.test.ts` expected the old 401 wording
  (`/rejected your API key/i`) and now expects `/key was rejected/i`.
- Throwaway checks (26 cases, run with vitest outside the repo and not committed): Burmese bank
  rejected by bytes with the exact 413 copy; a bank of exactly 1,500,000 bytes accepted; one byte
  over reads "1.6 MB"; storage failure answered with the route fallback and `console.error`; own-key
  429/401/402 and shared-key 401/402/403 mapped as in the table, with `Retry-After` passed
  through; `metadata.raw` absent from every body; `/api/models` timeout signal, cache header,
  uncached fallback and 120/hour limit; stream `cancel()` reaching the upstream reader; the
  `tool_calls` path ending cleanly; the request signal aborting the upstream fetch; no provider
  text in mid-stream error frames; CSP placement with `<header>`, `<HEAD attr>` and fragments; and
  both iframes' rendered attributes.
- Gates: `npx tsc -b`, `npx eslint worker src/tools/htmlArtifacts.tsx`,
  `npx prettier --check worker src/tools/htmlArtifacts.tsx`.

## Known limits

- Durable Object values are stored with V8 serialization, which writes a string that contains any
  character above U+00FF as UTF-16 (2 bytes per code unit). A 1.5 MB UTF-8 bank can therefore
  take up to about 3 MB in storage. That fits the current documented SQLite-backed limit (key and
  value combined up to 8 MB), but would not fit a 2 MB limit.
- The embed iframe change follows the audit's analysis and still needs a live check with real
  YouTube, GeoGebra and H5P URLs.
