---
inclusion: always
---

# Project Structure & Invariants

## Directory Layout

- `src/`: React 19 client application, exam/practice engines, Study Chat, Study Forge, Study Rooms UI, and `src/lib/` core modules.
- `worker/`: Hono API proxy (`worker/index.ts`) and Durable Object store (`worker/tools/roomStore.do.ts`) for Study Rooms.
- `functions/`: Cloudflare Pages Functions catch-all adapter (`functions/api/[[route]].ts`).
- `public/`: Static assets, self-hosted fonts (`public/fonts/fonts.css`), PWA manifest, logo (`public/logo.svg`), `_headers`, and `_redirects`.
- `scripts/`: CI guardrail scripts (`check-design-tokens.sh`, `check-bundle-size.sh`, `check-offline-assets.sh`).
- `plans/`: Architecture decision records and remediation plans (`plans/README.md`).

## Architectural Invariants

1. **Design System Tokens**: Consume colors, elevation, and typography through token utilities bridged in `src/index.css` (`text-ink`, `bg-sheet`, `shadow-lift`, `press-tack`, etc.) — avoid raw hex values in component class strings (`npm run check:tokens` enforces this).
2. **Dexie Write Integrity**: All Question Bank mutations and deletions must go through `src/lib/bankFile.ts`, and cost/stats updates through `src/lib/bankStats.ts` (atomic Dexie transactions prevent lost updates).
3. **Colocated Tests**: Unit and wiring tests live alongside source files as `*.test.ts` / `*.test.tsx` and run under Vitest.
4. **100% Offline Exam Assets**: Fonts and KaTeX stylesheets must remain self-hosted under `public/` or bundled via npm (`npm run check:offline` enforces zero external runtime font/CSS dependencies).
