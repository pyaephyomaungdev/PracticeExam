# Practice Exam

Local-first exam preparation platform. Students turn their own notes, textbooks, past quizzes and
screenshots into a reusable **Question Bank** (compiled once by AI), then sit timed mock exams or
untimed practice sessions that run **100% offline** — parametric questions re-roll their numbers,
auto-grade instantly, and show step-by-step KaTeX derivations. Around that core: Study Chat (a
per-question AI tutor), Study Forge (generated study aids), and Study Rooms (local-network sharing).

Product context: [PRODUCT.md](PRODUCT.md) · Design system: [DESIGN.md](DESIGN.md) ·
Decision history: [plans/README.md](plans/README.md) · UI audits: [reports/](reports/)

**Live Demo**: https://practiceexam.pages.dev · **License**: [MIT](LICENSE)

## Stack

- **Client**: React 19 + TypeScript + Vite + Tailwind 4. All user data lives in the browser
  (IndexedDB via Dexie) — no accounts. The only server-side store is a Study Room while it is
  open (Durable Object, 6-hour limit); see the Privacy Policy.
- **AI proxy**: Hono on Cloudflare Workers (`worker/`), a stateless proxy to OpenRouter that uses
  either the student's own key (encrypted in their browser) or the operator's shared key (rate
  limited, model-allowlisted).

## Development

```bash
npm install
npm run dev          # Vite dev server on localhost (shared-key middleware reads OPENROUTER_API_KEY)
VITE_LAN=1 npm run dev   # same, but reachable from other devices on your network
npm run dev:worker   # wrangler dev for the AI proxy (reads .dev.vars instead)
npm run verify       # typecheck + vitest + production build
#                     (CI additionally runs lint, format:check, the token/bundle-size guards,
#                     the offline guard (needs a build: it checks dist/sw.js precaches the
#                     exam chunks), `wrangler deploy --dry-run`, and a production npm audit)
```

Secrets are loaded from **two different places** depending on the command: `npm run dev` reads
`OPENROUTER_API_KEY` from the environment (Vite middleware, see `vite.config.ts`), while
`npm run dev:worker` reads `.dev.vars` (wrangler convention). Both files are git-ignored — copy
`.env.example` / `.dev.vars.example` if present, or create them with:

```
OPENROUTER_API_KEY=sk-or-v1-…
ALLOWED_MODELS=…            # optional allowlist
```

## Deploy topology (read before shipping)

There are **two deploy targets** for the same Hono app — only one is canonical per environment:

| Path                                         | What it is                                                                                                                                  | Headers?                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `wrangler.toml` → `main = "worker/index.ts"` | Standalone Cloudflare **Worker** — Study Rooms live in the `ROOM_DO` Durable Object (one instance per room, `worker/tools/roomStore.do.ts`) | security headers in `public/_headers` do **not** apply |
| `functions/api/[[route]].ts`                 | Cloudflare **Pages** adapter wrapping the same app                                                                                          | `public/_headers` applies (CSP, HSTS, caching)         |

`public/_redirects` and the `/assets/*` immutable-cache rules are likewise Pages-only. If you
deploy as a standalone Worker, replicate the headers in the Worker response path before relying on
them.

**Study Rooms need the `ROOM_DO` binding.** Pages Functions cannot host the Durable Object, so on a
Pages deploy without it the worker falls back to per-isolate memory: a classmate served by another
isolate is told the room has closed, and "deleted when the host closes it" only covers one copy.
Do not copy `public/_redirects` to a Worker assets deploy: Workers apply `_redirects` before
assets, so `/* /index.html 200` would answer every asset request with the HTML shell; use
`not_found_handling = "single-page-application"` there instead.

**Decision (2026-11-08): Pages stays the canonical deploy** (it builds every push from GitHub).
To make rooms durable on it:

1. Deploy the standalone Worker once (`npx wrangler deploy`). That creates the `RoomStoreDO`
   namespace defined in `wrangler.toml`.
2. In the Pages project: Settings → Bindings → add a Durable Object binding named `ROOM_DO`,
   pointing at the Worker `practice-exam-proxy` and the class `RoomStoreDO`, for Production and
   Preview. Redeploy.
3. `RATE_LIMITER` is not available to Pages Functions, so the shared-key limits there stay on the
   per-isolate memory layer (best effort). Moving the SPA onto the Worker with static assets
   would give both bindings; do that if the shared key is ever abused.

Until step 2 is done, every room response carries `storage: 'memory'`, and the host sees "On this
server, some classmates may not be able to join. If someone can't, share the bank as a file
instead." instead of rooms failing without explanation.

**Other environment settings.** `VITE_CONTACT_EMAIL` (Pages → Settings → Environment variables,
build time) adds a contact section to the Privacy Policy and Terms; without it the section is
hidden. The CSP is still Report-Only and now reports to `/api/csp-report` (logged in the Worker /
Pages logs as `csp-violation`); see the comment in `public/_headers` for when to enforce it.

CI (`.github/workflows/ci.yml`) runs on every push to `main` and on pull requests: lint,
format:check, typecheck, tests, build, the token/size/offline guards, a `wrangler deploy
--dry-run`, and `npm audit --omit=dev --audit-level=high`.

## Conventions worth keeping

- **Design system**: consume colors/elevation/type only through the token utilities bridged in
  `src/index.css` (`text-ink`, `bg-sheet`, `shadow-lift`, `press-tack`, …) — raw hex in class
  strings is drift; DESIGN.md documents the exceptions.
- **Tests**: colocated `*.test.ts`; `vitest` (`npm test`). Some "wiring tests" assert on component
  source text by design — they pin behavior that render tests cannot reach.
- **Bank writes** go through the shared helpers in `src/lib/bankFile.ts` (save/delete cascade) and
  `src/lib/bankStats.ts` (cost/stats transactions) — hand-rolled read-modify-write on Dexie
  records has been the source of lost-update bugs before.
