# UI Audit — Round 1 (2026-11-03)

Scope: project-wide audit of all surfaces (Landing/marketing, Home, Bank, Exam Setup, Exam Session, Exam Review, Study Workspace [Flashcards/Make/Tutor + Full chat], Progress, Settings, Legal) at desktop 1440px and mobile 390px, verified in a live browser against the running dev server, plus a code-level scan of `src/` (165 files) and the impeccable detector (code + page level).

Baseline health: `npm test` 1078/1078 pass · `npm run build` passes (chunk-size warning only).

# Audit Health Score

| # | Dimension | Score | Key Finding |
|---|-----------|-------|-------------|
| 1 | Accessibility | 2/4 | 247 raw `<button>`s with very uneven accessible naming (GeneratorStudioView 28 buttons/1 aria-label); 34 placeholder-only labeled inputs; mobile drawers lack Escape handling |
| 2 | Performance | 3/4 | `transition-all` ×87 (layout-thrash risk, mostly unguarded by `motion-reduce:`); 704 kB main chunk |
| 3 | Theming | 1/4 | ~1,589 hardcoded hex color instances across components; palette lives as CSS vars but Tailwind `@theme` maps only 2, so no token utilities exist; 25 off-palette hex strays |
| 4 | Responsive Design | 3/4 | Good mobile patterns (drawers, tab rails, sticky exam bar); sub-44px touch targets on text-[11px] chip buttons; ad-hoc fixed heights in canvas tools |
| 5 | Implementation Integrity | 2/4 | System is strongly expressed but drift is systemic: parallel green family (#16A34A…), amber used as generic attention color vs Semantic Stamp Rule, 16 different dark-header padding combos, duplicate CSS blocks |
| **Total** | | **11/20** | **Acceptable (significant work needed)** |

## Implementation Integrity Verdict

**Pass (with drift).** The implementation expresses a coherent, product-specific system — the "Standardized Exam Booklet & OMR" world is unmistakably present on every surface (ink borders, hairline rules, square corners, OMR ovals, JetBrains Mono telemetry, magenta actions). No generic SaaS patterns detected. The drift is in discipline, not direction: colors bypass the token layer wholesale, one parallel green family competes with `--grade-emerald`, and amber's "attention band" usage is consistent in practice but contradicts DESIGN.md's Semantic Stamp Rule as written.

## Findings by Severity

### P1 — Major (fix before release)

1. **Token layer missing → 1,589 hardcoded hex instances** (Theming)
   - Location: `src/index.css:13-16` (`@theme inline` maps only `--color-border`/`--color-ring`); hex usage across ~29 files. Top: GeneratorStudioView 475, StudyWorkspaceView 264, StudyChatPanel 219, ExamSessionView 191, ExamReviewView 183, LandingView 174, BankView 151, StudyRoomPanel 110.
   - Impact: no single place to evolve the palette; every color change is a 29-file grep; off-palette colors can enter unnoticed (already have).
   - Recommendation: map the full palette (and type ramp) in `@theme`, then mechanically replace hex classes with token utilities. Canonical mapping: `--ink-primary→color-ink`, `--ink-secondary→color-slate`, `--ink-muted→color-muted`, `--surface-*→color-booklet/sheet/panel`, `--rule-hairline→color-hairline`, `--omr-magenta(-dark/-tint)→color-magenta(-deep/-tint)`, `--grade-emerald(-tint)→color-emerald(-tint)`, `--grade-crimson(-tint)→color-crimson(-tint)`, `--stamp-amber(-tint)→color-amber(-tint)`.
2. **25 off-palette hex strays including a parallel green family** (Integrity)
   - Location: `#16A34A`/`#DCFCE7`/`#86EFAC` (GeneratorStudioView 2502-2517, StudyWorkspaceView flashcard "I knew this" button — competes with `--grade-emerald #15803D`); `#F472B6`/`#F87171` (ExamSessionView:1061-1062,1500,1505; GeneratorStudioView:2050,2075; MarketingLayout:64,121,195); `#DC2626`/`#71717A` (SettingsView:362-369); `#F8F8FA` one step off `--surface-booklet` (ChatFullscreenView:67).
   - Impact: same semantic role rendered in two different greens/pinks; visual inconsistency between sibling surfaces.
   - Recommendation: map each stray to its semantic token; document any genuine additions in DESIGN.md.
3. **Icon-only interactive elements without accessible names** (Accessibility, WCAG 4.1.2)
   - Location: StudyWorkspaceView flashcard toolbar (shuffle/reset/download — verified on mobile), GeneratorStudioView (28 buttons/1 aria-label), BankView (13/1), HomeView (6/1), ChatCheckpoint (7/1), ForgeStudioPanel (3/0), SettingsView (2/0), ReviewDrillLauncher (2/0).
   - Impact: screen-reader users hear "button" with no name; WCAG AA fail.
   - Recommendation: sweep all icon-only buttons for `aria-label` (StudyChatPanel is the in-repo exemplar, lines 262-289).
4. **Placeholder-only form inputs without programmatic labels** (Accessibility, WCAG 1.3.1/3.3.2)
   - Location: 34 `<input>`s across 8 files use visible text/placeholder only; e.g. SettingsView API key input has a visible heading but no `<label>` association.
   - Recommendation: associate visible labels or add `aria-label` where a visible label genuinely doesn't exist.

### P2 — Minor

5. **Mobile drawers: click-to-dismiss only, no Escape handling** — ChatFullscreenView.tsx:75-80, StudyWorkspaceView.tsx:1431. PRODUCT.md commits to full keyboard operability. Add Escape-to-close and focus return.
6. **Hand-rolled native `<dialog>` bypasses ModalDialog** — App.tsx:916-917 ("return to landing on double-click"). Second modal implementation to maintain; migrate to `ui/ModalDialog` or document as intentional.
7. **Three coexisting loading idioms** — shared LogoLoader (7 views), inline `animate-spin` ×13 with 4 different spinner styles (Loader2, RefreshCw, Sparkles, hand-rolled border circle SettingsView:338), skeletons ×5. Unify on shared Spinner + LogoLoader.
8. **No shared EmptyState** — "No attempts yet." re-implemented in ProgressView:197, BankView:588, BankProgressPanel:135, TodaySuggestionCard:114 with different markup/spacing.
9. **`transition-all` ×87 without motion-reduce guards** — replace with targeted `transition-colors/transform/shadow` and guard hover-motion with `motion-reduce:`.
10. **Dark card-header padding: 16 distinct combos** (`px-5 py-3.5` ×8, `px-5 py-3` ×3, `px-4 py-2.5` ×3, …) — normalize to one canonical header pattern via shared CardHeader.
11. **Missing Card/CardHeader primitives** — the `border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]` chrome is re-typed 30+ times across 12 files; tactile press pattern hand-repeated everywhere (should be a utility).
12. **Sub-44px touch targets on chip buttons** — `text-[11px] px-2.5 py-1` interactive chips (ProgressView:123, StudyChatPanel:2366, LangToggle 32px) sit under the 44px guideline on touch surfaces.
13. **ui/Button adoption partial** — Button exists (6 variants × 5 sizes) but StudyChatPanel (32), GeneratorStudioView (28), ExamSessionView (16), ExamReviewView (11), ChatFullscreenView, ProgressView, ChatCheckpoint hand-roll the same class string hundreds of times; Button.tsx itself hardcodes hex (lines 24-30, 58).
14. **Bare `outline-none` without replacement focus style** — StudyWorkspaceView.tsx:416 (flip-card button). Other 7 `outline-none` spots add custom replacement styles; this one removes keyboard focus visibility.
15. **Landing `oversized-h1` (detector)** — 82px h1, 57 chars, 31vh. Surface brief mandates "poster scale" headlines, so this is by-design; noted as judgment call, no action unless copy tightens.
16. **Nested-cards (detector)** — LandingView sample sheet region has a card inside a card; flatten hierarchy or accept as sheet-on-paper metaphor.

### P3 — Polish

17. **Duplicate `dialog:modal`/`dialog::backdrop` CSS blocks** — index.css:76-84 and 297-304 (second block also drops `background-color`). Remove the later duplicate.
18. **Question stem line-break artifact** — ". Calculate" wraps to line start (exam session, seed bank content; KaTeX inline flow). Content-level fix in seedBanks spacing or renderer `overflow-wrap` handling.
19. **Amber as generic attention color** — key-setup bands (StudyChatPanel, GeneratorStudioView), "WHAT TO REVISE NEXT" band (ExamReviewView), "8 unanswered" strip (ExamSessionView OMR rail) use amber for non-parametric attention. Usage is consistent app-wide; recommend **canonizing "attention band" amber semantics in DESIGN.md** rather than repainting (Semantic Stamp Rule update).
20. **md: breakpoint nearly unused** (19 uses vs sm ×335, lg ×105) — tablet range relies on sm/lg jumps; acceptable, monitor new work.
21. **Container widths ad hoc** — `max-w-6xl` (marketing) vs `max-w-[62ch]`/`[68ch]`/`[480px]` (app); document the app-content measure in DESIGN.md.
22. **Detector font findings (export files)** — paperExport/slideExport use `Noto Sans Myanmar` + `Menlo`, index.css uses `Padauk` (Myanmar first-class script support per PRODUCT.md); these are legitimate but undeclared. Declare in DESIGN.md typography as export/Myanmar-context additions.
23. **ankiExporter off-palette colors** (#0D9488, #4F46E5, #374151…) — exported Anki HTML artifact context; declare as export-context exception in DESIGN.md.
24. **ProgressView "8 questions" label placement** on mobile bank row (mid-right, awkward optical alignment).

## Positive Findings

- The exam-booklet world is executed with real craft: OMR rail states, tabular-nums timers, KaTeX everywhere, monospace telemetry, ConfirmModal matching DESIGN.md spec exactly (header bar + mono progress box + panel-gray footer strip).
- Solid a11y bones: global `*:focus-visible` outline, placeholder contrast fix with measured ratios, `prefers-reduced-motion` handling on keyframes, `aria-live` regions (StudyChatPanel:1971, ExamSessionView:1052), real focus trap in ModalDialog, `min-h-11` touch targets ×33.
- Mobile patterns are thoughtful: horizontal tab rail on study, sticky exam bar, full-width primary actions, `hidden lg:flex` desktop rails.
- Loading states use the shared LogoLoader with minimum-duration logic in 7 views.

## Recommended Actions (priority order)

1. **[P1] Token bridge + sweep** — `@theme` mapping, then per-file mechanical replacement (Batch A+B below).
2. **[P1] Off-palette stray mapping** — fold into the sweep with semantic judgment.
3. **[P1] Accessible-name + form-label sweep** — Batch D.
4. **[P2] Design-system completion** — Card/CardHeader, EmptyState, Spinner, press utility, Button adoption, modal/drawer consolidation (Batch A+C).
5. **[P2] Motion + spacing normalization** — Batch E.
6. **[P3] DESIGN.md updates** — amber attention-band semantics, export fonts, content measure.
7. **Final**: `$impeccable polish`-style verification pass, then re-audit.

> Re-run `$impeccable audit` after fixes to see the score improve. Stop criterion for the loop: ≥18/20, zero P0/P1, and no new P2 findings in a confirmation round.
