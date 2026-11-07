# Requirements Document

## Introduction

This spec covers six open findings from `reports/issue-audit-2026-11-07.md`, section 2: B6 (room
size), B8 (error leakage and status codes), B10 (`/api/models`), B11 (chat streaming), F04 (CSP
injection in HTML artifacts) and F11 (embed iframe sandbox). All of them are in the Cloudflare
Worker (`worker/`) except F04 and F11, which are in `src/tools/htmlArtifacts.tsx`.

The goal is that students get accurate, actionable errors with the right HTTP status, that no
provider text reaches the client, that a stopped chat reply also stops the upstream generation,
and that tutor-written artifacts and trusted embeds render as intended.

## Glossary

- **Worker**: the Hono app in `worker/index.ts` and its tools in `worker/tools/`.
- **Own key**: the student's OpenRouter key, sent in the `X-OpenRouter-Key` header.
- **Shared key**: the operator's `OPENROUTER_API_KEY`, used when no own key is sent.
- **Upstream**: OpenRouter's API (`https://openrouter.ai/api/v1/...`).
- **HttpError**: `worker/tools/guards.ts` error whose message is written for students.
- **Route fallback**: the generic message each route passes to `failure()`, such as
  "Study Forge failed".
- **Bank payload**: the serialized bank snapshot a host sends to `POST /api/rooms`.
- **Artifact iframe**: the `srcdoc` iframe that renders a `pe:html` document.
- **Embed iframe**: the iframe that renders an allowlisted `pe:embed` URL (YouTube, GeoGebra, H5P).

## Requirements

### Requirement 1: Room bank size is measured in bytes (B6)

**User Story:** As a host, I want an oversize bank to be refused with a clear message, so that I
know to share the .json file instead of seeing a server error.

#### Acceptance Criteria

1. WHEN a host opens a room, THE Worker SHALL measure the bank payload in UTF-8 bytes.
2. IF the bank payload is larger than 1,500,000 bytes, THEN THE Worker SHALL respond with HTTP 413
   and the message "This bank is too large to share in a room (X MB; the limit is 1.5 MB). Share
   it as a .json file instead.", where X is the size in decimal megabytes rounded up to one
   decimal.
3. WHEN the bank payload is 1,500,000 bytes or smaller, THE Worker SHALL create or reuse the room
   as before.

### Requirement 2: Errors never leak internal or provider text (B8)

**User Story:** As a student, I want error messages I can act on and the right status code, so
that I know whether to wait, fix my key, or switch models.

#### Acceptance Criteria

1. IF a route fails with an error that is not an HttpError, THEN THE Worker SHALL respond with the
   route fallback and the route's default status, and SHALL log the error with `console.error`.
2. WHEN Upstream answers 429, THE Worker SHALL respond with HTTP 429 and the message "The AI
   service is busy — wait a moment and try again.", and SHALL pass through `Retry-After` when
   Upstream sent it.
3. WHERE the model is a free model on the compiler path, or the request is Study Chat, THE Worker
   SHALL keep its existing, more specific rate-limit message, still with HTTP 429 and
   `Retry-After`.
4. WHEN Upstream answers 401 or 403 to a request on the own key, THE Worker SHALL respond with
   HTTP 401 and the message "Your OpenRouter key was rejected — check it in Settings."
5. WHEN Upstream answers 402 to a request on the own key, THE Worker SHALL respond with HTTP 402
   and the message "Your OpenRouter account is out of credits."
6. WHEN Upstream answers 401, 402 or 403 to a request on the shared key, THE Worker SHALL respond
   with HTTP 503 and the message "The shared AI key is unavailable right now. Add your own
   OpenRouter key in Settings to keep going."
7. WHEN Upstream fails in any other way, THE Worker SHALL respond with HTTP 502 and a message
   that names the upstream status but not its body, or with HTTP 504 for a timeout or network
   failure.
8. THE Worker SHALL NOT include Upstream response bodies or metadata (for example
   `error.metadata.raw`) in any HTTP response or stream frame, and SHALL log them server-side
   instead.
9. WHEN a request runs on the own key and Upstream answers 429 or a transient 5xx,
   THE Worker SHALL retry the JSON call (`callOpenRouterJson`) at most once before failing.

### Requirement 3: The model catalog proxy is bounded (B10)

**User Story:** As an operator, I want `/api/models` to be fast, cached and rate-limited, so that a
slow or abused upstream cannot hold Worker requests open.

#### Acceptance Criteria

1. WHEN the Worker fetches the Upstream model catalog, THE Worker SHALL abort the fetch after 5
   seconds and serve the curated fallback list instead.
2. WHEN the Upstream catalog fetch succeeds, THE Worker SHALL respond with
   `Cache-Control: public, max-age=600`.
3. WHEN the Worker serves the curated fallback list, THE Worker SHALL NOT mark it cacheable.
4. IF one client makes more than 120 catalog requests in an hour, THEN THE Worker SHALL respond
   with HTTP 429 and `Retry-After`, using `checkRateLimit` like the other routes.

### Requirement 4: Chat streaming closes once and honours Stop (B11)

**User Story:** As a student, I want Stop to end the tutor's reply for real, so that the model
stops generating (and charging) after I press it.

#### Acceptance Criteria

1. THE Worker SHALL close the Study Chat SSE stream at most once, including when the reply ends
   with a `tool_calls` frame.
2. WHEN the client cancels the SSE stream, THE Worker SHALL cancel the Upstream response reader.
3. WHEN the incoming request is aborted, THE Worker SHALL abort the Upstream fetch, by combining
   the request's signal with the 60-second connect timeout (`AbortSignal.any` where available,
   a linked `AbortController` otherwise).
4. WHILE the stream is closed or cancelled, THE Worker SHALL NOT enqueue further frames.

### Requirement 5: The artifact CSP lands in the head (F04)

**User Story:** As a student, I want tutor-written HTML artifacts to run under their CSP, so that
an artifact cannot load remote content.

#### Acceptance Criteria

1. WHEN an artifact document has a `<head>` tag, THE client SHALL insert the CSP meta directly
   after it, and SHALL NOT treat `<header>` as a head tag.
2. WHEN an artifact document has an `<html>` tag but no `<head>` tag, THE client SHALL insert a
   new head holding the CSP meta directly after the `<html>` tag.
3. WHEN an artifact document has neither tag, THE client SHALL wrap it in a full document whose
   head holds the CSP meta.
4. THE module documentation SHALL NOT claim that the CSP blocks the artifact from navigating
   itself.

### Requirement 6: Trusted embeds can play (F11)

**User Story:** As a student, I want embedded YouTube, GeoGebra and H5P activities to load, so
that the tutor's suggested interactives work.

#### Acceptance Criteria

1. THE embed iframe SHALL use `sandbox="allow-scripts allow-same-origin allow-presentation
   allow-popups"`, `referrerPolicy="strict-origin-when-cross-origin"` and
   `allow="fullscreen; picture-in-picture; encrypted-media"`.
2. THE embed iframe SHALL only render URLs accepted by `isSafeEmbedUrl`, which admits HTTPS
   cross-origin player hosts only.
3. THE artifact iframe SHALL keep `sandbox="allow-scripts"` without `allow-same-origin`.
