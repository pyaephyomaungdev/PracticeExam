---
inclusion: always
---

# Tech Stack & Tooling

## Core Stack

- **Frontend**: React 19 + TypeScript (`~5.7.2`) + Vite 6 + Tailwind CSS 4 (`@tailwindcss/vite`) + React Router 7
- **Local Persistence**: Dexie.js (`dexie`, `dexie-react-hooks`) over browser IndexedDB
- **Edge AI Proxy & Peer Rooms**: Hono (`hono`) on Cloudflare Workers (`worker/index.ts`) and Cloudflare Pages Functions (`functions/api/[[route]].ts`), with Durable Objects (`RoomStoreDO`) and Cloudflare rate-limit bindings (`RATE_LIMITER`)
- **Document & Study Engines**:
  - `pdfjs-dist` for PDF text extraction and canvas rendering (scanned PDF Vision OCR)
  - `mammoth` for `.docx` extraction
  - `katex` (self-hosted CSS/fonts) for math typesetting
  - `@xyflow/react` for Study Forge mind maps
  - `pptxgenjs` for Study Forge presentation export
  - `jszip` for archive/backup packaging
- **Testing & Quality**: Vitest 5 (`vitest run`), ESLint 9, Prettier 3, TypeScript (`tsc -b`)

## Deploy Topology

Two deploy targets wrap the same Hono app:

- `wrangler.toml` (`main = "worker/index.ts"`): Standalone Cloudflare Worker with `ROOM_DO` Durable Object and `RATE_LIMITER` binding.
- `functions/api/[[route]].ts`: Cloudflare Pages adapter (`https://practiceexam.pages.dev`) with `public/_headers` (CSP, HSTS, caching) and `public/_redirects`.

## Verification Commands

Always run before committing or shipping:

```bash
npm run verify         # typecheck + vitest + production build
npm run lint           # eslint .
npm run format:check   # prettier --check .
npm run check:tokens   # design token guardrail (scripts/check-design-tokens.sh)
npm run check:size     # bundle size budget (scripts/check-bundle-size.sh)
npm run check:offline  # offline asset guardrail (scripts/check-offline-assets.sh)
```
