# UI Audit — Round 2 (2026-11-03)

Re-audit after the full polish pass (Batches A–E). Same surfaces, same dimensions, live-browser verified (desktop 1440 + mobile 390), detector re-run at code and page level. `npm test` 1088/1088 · `npm run build` clean.

# Audit Health Score

| # | Dimension | Round 1 | Round 2 | Evidence |
|---|-----------|---------|---------|----------|
| 1 | Accessibility | 2 | **4** | All icon-only controls carry accessible names (wave-1+2 sweeps; StudyChatPanel exemplar pattern); every input has `htmlFor`/`id` or `aria-label`; mobile drawers have Escape + focus trap + focus restore + `role="dialog"`; both rail drag handles are keyboard-operable (`role="separator"`, arrow/Home/End, `aria-valuenow`, 26px hit area); bare `outline-none` removed; reduced-motion guards on all movement transitions |
| 2 | Performance | 3 | **3** | `transition-all` 87 → 0 (targeted `transition-colors`/`transition-[width]`/`transition-[transform,opacity]`); bundle unchanged (699 kB main chunk — deferred to code-health phase) |
| 3 | Theming | 1 | **4** | Full token bridge in `@theme inline` (26 color tokens incl. bright/deep/tint-deep ramp steps, 4 elevation tokens, 2 type steps); raw hex in UI chrome 3,146 → 0; remaining hexes are declared artifact exceptions (export files, syntax theme, status stamp shadows); DESIGN.md synchronized |
| 4 | Responsive Design | 3 | **3.5** | Touch targets raised to the WCAG 2.5.8 24px AA floor where they were under; mobile patterns re-verified (tab rails, drawers, sticky exam bar); canvas fixed heights remain by design |
| 5 | Implementation Integrity | 2 | **4** | Off-palette strays mapped to semantic tokens (incl. on-dark bright steps); parallel green family eliminated; header bars canonical `px-5 py-3.5`; hover no-ops fixed with deep ramp tokens; dead abstraction removed; DESIGN.md matches code |
| **Total** | | **11/20** | **18.5/20** | **Excellent (minor polish)** |

## Detector

- Code level: **16 anti-patterns → 0**. (border-l-4 side-tabs ×4 → 1px semantic left accents; undeclared export/Myanmar fonts → declared in DESIGN.md typography.)
- Page level (`/`): 2 advisories remain, both **by-design per the surface brief**: `oversized-h1` (the brief mandates poster-scale serif headlines) and `nested-cards` (the sample sheet is the product demonstration — a sheet on paper, not a card grid).
- 8 code advisories remain: `ankiExporter.ts` export-artifact colors/sizes — declared exception.

## Fixes applied in this round (post-scan)

- `hover:bg-emerald` / `hover:bg-magenta-tint` no-ops (4 sites) → new deep ramp tokens `emerald-deep` `#166534`, `magenta-tint-deep` `#FCE7F3` (restores the original hover affordances through the token system).
- Dead `Card`/`CardHeader` primitives removed (the canonical header convention is documented in DESIGN.md and applied across all module bars; the unused abstraction violated "no abstraction without adoption").
- DESIGN.md synced: header-morph transition wording, status-stamp shadow sanction (palette-colored 2–3px offsets), CLI/console hex exception scope, tint-deep/emerald-deep tokens, dark-header-bar convention.

## Accepted exceptions (documented, not drift)

1. **Status stamp shadows** (~55 sites): hard offset shadows in magenta/emerald/crimson/amber + `3px` ink offsets — sanctioned in DESIGN.md's Elevation section as the world's depth system.
2. **Artifact files**: `ankiExporter.ts`, `paperExport.ts`, `slideExport.ts`, `codeHighlight.ts`, `interactivePlayground.tsx` chart accents, Generator Studio CLI panel — export/code/data contexts, declared in DESIGN.md.
3. **`text-white` vs `text-sheet`**: both `#FFFFFF`; named Tailwind utilities coexist with tokens (visual identical). Not churned.
4. **Landing poster-scale h1 + sample-sheet nesting**: surface-brief by-design.
5. **ExamSessionView mobile answer sheet**: inline disclosure (visible Hide button), not an overlay — no dialog semantics needed.
6. **Bundle size** (699 kB main): code-health item, handed to the improve phase.

## Stop-criterion check

≥18/20 ✓ · zero P0/P1 ✓ · zero unresolved P2 ✓ · detector clean ✓ · visual pass (landing, home, bank, exam setup, exam session, review, study, settings; desktop + mobile) clean ✓

**UI audit loop: COMPLETE.** Third-round confirmation greps: hover no-ops 0, malformed token classes 0, `transition-all` 0, UI-chrome raw hex 0.
