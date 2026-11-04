# Plan 010: Add security headers (CSP report-only first) via Pages `_headers`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md`. Before reporting, audit every
> claim in your report against an actual tool result from this session. When
> finished, reply with exactly the report format at the end.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: MED (a strict CSP can break the production bootstrap — hence report-only first)
- **Depends on**: none
- **Category**: security
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

The page renders model output and peer-shared bank JSON as HTML (KaTeX via
`dangerouslySetInnerHTML`, markdown renderers). Today's sinks are
React-escaped / KaTeX-default-safe, but there is **zero second line of
defense**: no Content-Security-Policy, no `X-Content-Type-Options`, no
`Referrer-Policy` anywhere (`index.html` has no CSP meta; `public/` ships only
`_redirects`, `sw.js`, logo, manifest). Any future sink regression — or the
known low-severity katex advisory chaining with a pollution source — executes
in the page that holds the user's decrypted BYOK key in memory.

After this plan: hardening headers ship for the Pages deployment, with CSP in
**Report-Only** mode so nothing breaks; flipping it to enforcing is a one-line
follow-up once no reports appear.

## Current state

- `public/` contains `_redirects`, `sw.js`, `logo.svg`, `manifest` files (verify; no `_headers`).
- `index.html` — no CSP meta tag (verify).
- The app is a Vite SPA deployed via Cloudflare Pages (`functions/api/[[route]].ts` mounts the worker; `dist/` is the Pages output) AND as a standalone Worker (`wrangler.toml`). `_headers` is a **Pages** feature — that is the canonical web deploy for the SPA; note this in the commit message.
- The app loads: same-origin scripts (Vite bundles), Google Fonts? (grep `fonts.googleapis` in `index.html` — check), inline styles (React/Tailwind inject `<style>`), KaTeX uses inline `style` attributes, images from data: URLs (attachment thumbnails), the service worker `sw.js`, and API calls to same-origin `/api/*` (plus `https://openrouter.ai` is NOT called client-side — the worker proxies).
- Conventions: `public/_redirects` exists — read it to match the file's syntax conventions (one rule per line, comment lines with `#`).

## Commands you will need

| Purpose   | Command                                 | Expected |
|-----------|-----------------------------------------|----------|
| Install   | `npm install`                           | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0   |
| Tests     | `npx vitest run`                        | all pass |
| Build (verification only) | `npm run build` | exit 0; `dist/_headers` exists |

## Scope

**In scope** (the only files you should modify):
- `public/_headers` (create)

**Out of scope** (do NOT touch):
- `index.html` (a meta CSP would be enforcing and duplicate the header — header wins, keep one source).
- `sw.js`, `_redirects`, any route logic, the worker.
- Flipping CSP to enforcing.

## Git workflow

- Branch: `advisor/010-security-headers`
- One commit; style: `chore(security): add hardening headers with report-only CSP` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Create `public/_headers`

Read `public/_redirects` first for tone. Then create `public/_headers`:

```
/*
  Content-Security-Policy-Report-Only: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
```

Rationale to keep as a comment above the block (comments in `_headers` start with `#`):
- `style-src 'unsafe-inline'` is required — KaTeX and React inject inline styles.
- Report-Only first: watch the browser console / reporting endpoint before enforcing.
- If Google Fonts or other CDNs are actually used (verify with the grep below), extend
  `font-src`/`style-src`/`script-src` accordingly — do not guess.

**Verify**: `grep -n "fonts.googleapis\|fonts.gstatic\|cdn\." index.html src/index.css` — if any external origin appears, add it to the relevant directive and note it in the report; if none, the file above stands as-is.

### Step 2: Verify the build ships it

**Verify**: `npm run build` → exit 0, and `test -f dist/_headers && echo SHIPPED` prints SHIPPED (Vite copies `public/` verbatim). Clean the build artifacts afterwards is NOT required (`dist/` is gitignored).

### Step 3: Sanity

**Verify**: `npx vitest run` → all pass; `npx tsc --noEmit -p tsconfig.app.json` → exit 0 (unchanged code — guards against accidental edits).

## Test plan

- No unit tests (static config). The build-ships check is the gate.
- Report: list the exact header block you shipped and any external origins you found/handled.

## Done criteria

- [ ] `public/_headers` exists with the four headers, CSP in Report-Only mode
- [ ] `npm run build` exits 0 and `dist/_headers` exists
- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0; `npx vitest run` exits 0
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- The app is deployed some way where `_headers` does not apply (e.g. you find evidence the standalone Worker serves the SPA HTML — report what you found; the Worker would need header code instead).
- External origins are used that make the Report-Only directives obviously incomplete (e.g. a script CDN) — report the list; do not widen `script-src` beyond what evidence shows.
- `npm run build` fails for pre-existing reasons unrelated to this plan.

## Maintenance notes

- Follow-up (one line): after a deploy cycle with zero CSP reports, flip `Content-Security-Policy-Report-Only` → `Content-Security-Policy`.
- The standalone-Worker deploy path (`wrangler.toml`) does not read `_headers` — if that path ever serves the SPA, add the same headers in `worker/index.ts` static-asset handling (out of scope here).
