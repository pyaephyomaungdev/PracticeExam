# Practice Exam

Local-first exam preparation platform. Students turn their own notes, textbooks, past quizzes and
screenshots into a reusable **Question Bank** (compiled once by AI), then sit timed mock exams or
untimed practice sessions that run **100% offline** — parametric questions re-roll their numbers,
auto-grade instantly, and show step-by-step KaTeX derivations. Around that core: Study Chat (a
per-question AI tutor), Study Forge (generated study aids), and Study Rooms (local-network sharing).

Product context: [PRODUCT.md](PRODUCT.md) · Design system: [DESIGN.md](DESIGN.md) ·
Decision history: [plans/README.md](plans/README.md) · UI audits: [reports/](reports/)

## Stack

- **Client**: React 19 + TypeScript + Vite + Tailwind 4. All user data lives in the browser
  (IndexedDB via Dexie) — no accounts, no server-side storage.
- **AI proxy**: Hono on Cloudflare Workers (`worker/`), a stateless proxy to OpenRouter that uses
  either the student's own key (encrypted in their browser) or the operator's shared key (rate
  limited, model-allowlisted).

## Development

```bash
npm install
npm run dev          # Vite dev server (shared-key middleware reads OPENROUTER_API_KEY)
npm run dev:worker   # wrangler dev for the AI proxy (reads .dev.vars instead)
npm run verify       # typecheck + vitest + production build
#                     (CI additionally runs lint, format:check, token/bundle-size/offline-asset
#                     guards, and a production-dependency npm audit)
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
them. CI (`.github/workflows/ci.yml`) runs typecheck + tests + build on every push to `main`.

## Conventions worth keeping

- **Design system**: consume colors/elevation/type only through the token utilities bridged in
  `src/index.css` (`text-ink`, `bg-sheet`, `shadow-lift`, `press-tack`, …) — raw hex in class
  strings is drift; DESIGN.md documents the exceptions.
- **Tests**: colocated `*.test.ts`; `vitest` (`npm test`). Some "wiring tests" assert on component
  source text by design — they pin behavior that render tests cannot reach.
- **Bank writes** go through the shared helpers in `src/lib/bankFile.ts` (save/delete cascade) and
  `src/lib/bankStats.ts` (cost/stats transactions) — hand-rolled read-modify-write on Dexie
  records has been the source of lost-update bugs before.
