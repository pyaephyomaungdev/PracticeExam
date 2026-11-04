# Plan 005: Cache KaTeX rendering in MathText (characterization tests first)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 35ea0a4..HEAD -- src/components/MathText.tsx src/lib/mathSanitize.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S/M
- **Risk**: LOW
- **Depends on**: none (its own Step 1 supplies the safety net)
- **Category**: perf
- **Planned at**: commit `35ea0a4`, 2026-11-01

## Why this matters

`MathText` renders every math string through `katex.renderToString` on **every
React render pass**, with no memoization and no cache. It is consumed by the
exam view (11 sites), the review view (11), the landing page, the study
workspace, forge artifacts, and the chat. The cost compounds with the exam's
per-second clock (the whole session view re-renders each tick) and with chat
streaming (every previously rendered math span is re-converted on every
token). Identical input strings produce identical output — a pure-function
cache is safe and removes the hot path entirely.

Because `mathSanitize.ts` (the pipeline feeding MathText) is mostly untested,
this plan writes characterization tests **first**, so the memoization lands on
a safety net instead of faith.

## Current state

- `src/components/MathText.tsx` (whole file is ~87 lines) — plain function
  component, no `React.memo`/`useMemo`/cache:
  ```ts
  export const MathText: React.FC<MathTextProps> = ({ text: rawText, className = '', block = false }) => {
    const lang = useDisplayLang();
    const base = block ? fixDoubleEscapes(String(rawText ?? '')) : String(rawText ?? '');
    const withMath = wrapBareLatex(base);
    const normalizedRaw = block ? withMath : normalizeInlineMath(withMath);
    const text = block ? normalizedRaw : pickLang(normalizedRaw, lang);
    if (!text) return null;
    if (block) {
      const html = katex.renderToString(sanitizeFormula(text) || text, { displayMode: true, throwOnError: false });
      return <ScrollArea ...><div dangerouslySetInnerHTML={{ __html: html }} /></ScrollArea>;
    }
    const tokens = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
    return (<span className={className}>{tokens.map((part, idx) => { ... katex.renderToString(expr, ...) ... })}</span>);
  };
  ```
- `src/lib/mathSanitize.ts` — exports `fixDoubleEscapes` (:19), `wrapBareLatex`
  (:161), `normalizeInlineMath` (:188), `sanitizeFormula` (:286),
  `sanitizeExplanation` (:298). Only `wrapBareLatex` has tests
  (`src/lib/bareLatex.test.ts`).
- `src/components/MathText.tsx` uses `useDisplayLang()` from
  `src/lib/lang.ts` — the cache key must include the language-dependent input
  (for inline mode the pipeline output depends on `lang`).
- Repo conventions: pure-logic tests are table-driven vitest — see
  `src/lib/safeMath.test.ts` and `src/lib/answerMatching.test.ts`.

## Commands you will need

| Purpose   | Command | Expected on success |
|-----------|---------|---------------------|
| Install   | `npm install` | exit 0 |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| Tests     | `npx vitest run` | all pass (785+ baseline) |
| Focused   | `npx vitest run src/lib/mathSanitize.test.ts` | all pass |

## Scope

**In scope** (the only files you should modify):
- `src/lib/mathSanitize.test.ts` (create — characterization tests)
- `src/components/MathText.tsx` (memo + cache only)

**Out of scope** (do NOT touch, even though they look related):
- The sanitize pipeline's **behavior** — fixDoubleEscapes/normalizeInlineMath/sanitizeFormula must produce byte-identical output. If a characterization test reveals behavior that looks like a bug, STOP and report it; do not fix it here.
- `ChatMarkdown.tsx`, exam view re-render structure (timer split, OMR memoization) — separate findings.
- KaTeX options or CSS.

## Git workflow

- Branch: `advisor/005-mathtext-cache`
- Commit per step; style: `perf(math): cache katex render output and memoize MathText` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Characterization tests for mathSanitize

Create `src/lib/mathSanitize.test.ts`. For each of `fixDoubleEscapes`,
`normalizeInlineMath`, `sanitizeFormula`, `sanitizeExplanation`, write table
tests covering at minimum:

- identity on plain text without `$` or backslashes;
- a `$...$` inline expression; a `$$...$$` block expression;
- bare LaTeX (`\frac{1}{2}` without delimiters) — assert whatever the current
  output is (these are *characterization* tests: capture behavior, don't judge it);
- double-escaped input (`\\\\frac`) through `fixDoubleEscapes`;
- `sanitizeFormula` with a dangerous-ish string (e.g. containing `<script>`)
  — assert current output verbatim (this documents the existing safety property, changes here would be a security finding);
- empty string and `undefined`-ish inputs where the signature accepts `unknown`.

Model the file on `src/lib/bareLatex.test.ts` style (plain vitest, no jsdom).

**Verify**: `npx vitest run src/lib/mathSanitize.test.ts` → all pass.

### Step 2: Memoize the component

In `src/components/MathText.tsx`:

- Wrap the exported component in `React.memo`: rename the inner function to
  `MathTextInner` and export `export const MathText = React.memo(MathTextInner);`.
- The component still reads `useDisplayLang()` internally — `React.memo` only
  helps when props are equal; that is the common case for the per-second timer
  (identical `text` props) and completed chat messages.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 3: Add the render cache

In `src/components/MathText.tsx`, add a module-level cache around
`katex.renderToString` and use it at all three call sites (block, `$$`, `$`):

```ts
const KATEX_CACHE = new Map<string, string>();
const KATEX_CACHE_MAX = 500;

function renderKatexCached(expr: string, displayMode: boolean): string {
  const key = `${displayMode ? 'b' : 'i'}\u0000${expr}`;
  const hit = KATEX_CACHE.get(key);
  if (hit !== undefined) return hit;
  const html = katex.renderToString(expr, { displayMode, throwOnError: false });
  if (KATEX_CACHE.size >= KATEX_CACHE_MAX) {
    // Simple bound: drop the oldest entry. KaTeX output is deterministic, so
    // eviction only costs re-render time, never correctness.
    const first = KATEX_CACHE.keys().next().value;
    if (first !== undefined) KATEX_CACHE.delete(first);
  }
  KATEX_CACHE.set(key, html);
  return html;
}
```

Replace each `katex.renderToString(expr, { displayMode: X, throwOnError: false })`
call with `renderKatexCached(expr, X)`, keeping the surrounding `try`/`catch`
fallbacks (`return <code key={idx}>{part}</code>` etc.) exactly as they are.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass (the characterization tests from Step 1 prove the pipeline is untouched).

## Test plan

- New: `src/lib/mathSanitize.test.ts` characterization tables (~15–25 assertions).
- No new tests for the cache itself (deterministic pure function; the suite + typecheck cover it). Optionally assert in a test that `renderKatexCached('x', true) === renderKatexCached('x', true)` is trivially true is NOT needed — skip.
- Verification: `npx vitest run` → all pass; run twice to confirm no order dependence.

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0 twice in a row
- [ ] `grep -n "React.memo" src/components/MathText.tsx` matches
- [ ] `grep -cn "katex.renderToString" src/components/MathText.tsx` returns exactly 1 (only inside `renderKatexCached`)
- [ ] `src/lib/mathSanitize.test.ts` exists with tests for all four exported functions
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- Any characterization test fails **intermittently** (nondeterministic sanitize output) — report the input.
- The live `MathText.tsx` differs structurally from the excerpt (e.g. someone added memoization already).
- A characterization test exposes a security-relevant behavior change you are tempted to make (e.g. `sanitizeFormula` passing HTML through) — report it as a security finding instead of fixing.

## Maintenance notes

- The cache is module-level and unbounded per session at 500 entries — revisit if MathText ever renders user-unbounded unique formulas in a long-lived view.
- The exam clock still re-renders the whole session view per second (separate finding, PERF-1); with this cache the per-tick cost drops to reconciliation only, which is why the timer split can be scheduled later.
- If `pickLang` output starts depending on more context than `lang`, the inline-mode cache key must grow that context — the key currently covers `text + displayMode` and the component memo covers props.
