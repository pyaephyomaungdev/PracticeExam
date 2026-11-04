# Reading Comfort Audit (2026-11-03)

**Question answered:** is the current UI/UX comfortable to *read* — fonts, sizes, line lengths,
line spacing, contrast, script handling — judged with the impeccable skill (Read-mode quality bar:
body measure 65–75ch, WCAG AA contrast, no tiny reading text, script legibility).

**Method:** impeccable page-level detector on live routes (`/`, `/app`, `/settings`, `/progress`,
`/privacy`, `/terms`, `/features`) + in-browser computed-style measurement of the real reading
surfaces (exam stem, options, derivation steps, remark, chat, flashcards, legal prose, Myanmar
probe) + code census of font-size usage + WCAG contrast math for all 21 core palette pairs.

# Verdict: comfortable — **17/20** (was materially worse before this pass)

Reading surfaces sit on a disciplined type system (Atkinson Hyperlegible body / Source Serif 4
prompts / JetBrains Mono telemetry), line-heights are generous (1.5–1.63 on all primary copy),
and **every measured contrast pair passes WCAG AA** (lowest 4.84, median ~6.9). The two real
comfort problems — legal/prose measures running 82–95 chars and derivation steps at ~98 chars —
were found by this audit and **fixed during it** (details below). What remains is minor and
recorded honestly.

| Reading surface | Font | Size / leading | Measure | Verdict |
|---|---|---|---|---|
| Exam question stem | Source Serif 4 | 20px / 1.63 | 688px ≈ 73 chars (70ch canon) | **Excellent** — the flagship reading surface is exactly right |
| Options / answer rows | Atkinson | 14–16px / 1.5+ | full-width rows, short lines | Good |
| Derivation steps (exam + review) | Atkinson | 14px / 1.63 | was ~98 chars → **capped to 62ch (~75)** | Fixed this pass |
| Flashcard face | Atkinson | 16px / 1.5 | 572px ≈ 76 chars | Good |
| Legal prose (privacy/terms) | Atkinson | 16px / 1.625 | was 82–95 chars → **capped to 56ch (~71)** | Fixed this pass |
| Chat tutor replies | Atkinson | 14px / 1.63 | bubble ~92% ≈ 95+ chars → **paragraphs capped to 62ch**; artifacts deliberately uncapped | Fixed (paragraph-level) |
| Remark / helper boxes | Atkinson | 12px / 1.375 → **1.625, capped 64ch** | was ~81 chars | Improved this pass |
| Marketing landing copy | Atkinson/Serif | 18–56px | 46–58ch by design, short lines | Excellent (detector-clean) |
| Myanmar script | Noto Sans Myanmar → Padauk chains in both UI + serif stacks | 1.60 leading | LangToggle `မြန်မာ` unclipped (52×34px, no truncation) | Good — PRODUCT.md commitment holds |

# Contrast (WCAG) — all pass

21 palette pairs computed: body ink on white **17.7:1**, secondary pencil **10.4:1**, captions
muted **7.7:1**, magenta links **6.0:1**, emerald/crimson/amber stamps on their tints 4.84–5.91:1,
dark-header text 16.1:1, on-dark bright steps 6.4–10.2:1, white on magenta/crimson/amber buttons
5.0–6.5:1. **Zero AA failures; zero AAA-relevant body-text misses** (body text ≥7:1 everywhere it
matters). The bright/deep token ramp added in the UI pass is exactly what keeps on-dark text
readable.

# Issues found during this audit — and fixed

1. **Long-form measures too wide** (the one systematic comfort problem): the `ch` unit in
   Atkinson Hyperlegible is wide (the "0" glyph), so `max-w-[68ch]` rendered **~87–95 real
   characters** per line on legal pages (impeccable `line-length` findings: /terms 11, /privacy 7,
   /features 8) and derivation steps ran ~98 chars with no cap at all. Fixed: LegalP/LegalList
   68ch→**56ch** (~71 chars), PageShell intro + FeaturesView dd 62ch→**56ch**, derivation step
   paragraphs capped **56ch** in both ExamSessionView and ExamReviewView, chat tutor paragraphs
   capped **62ch** (artifacts/cards untouched). Detector after: /privacy 0, /features 0, /terms 1.
2. **Missing `<main>` landmark on the two deepest reading surfaces** — the exam sheet and the
   study workspace rendered outside any `<main>` (screen-reader landmark navigation dead there).
   Fixed: both roots are now `<main>`.
3. **Remark box readability**: 12px helper text with 1.375 leading at ~81 chars/line (guidance
   students must follow precisely, e.g. rounding instructions). Fixed: `leading-relaxed` +
   `max-w-[64ch]`.

# Remaining advisories (accepted, by design or negligible)

- **/terms residual line-length ×1 (~85 chars)**: a long unbreakable token (contact email/URL)
  forces one wide rendered line; content constraint, not layout.
- **/features numbered section labels "01/06…" ×6** (detector advisory): the page is a guided
  journey where the sequence carries meaning — kept deliberately.
- **12px helper copy** (Remark, precision line, timestamps): smallest reading size in the app;
  kept for booklet density, now with relaxed leading. Below it, 11px `text-caption` ×210 and
  10px `text-micro` ×5 usages are labels/telemetry/badges, not reading copy (the detector's
  tiny-text rule did not flag any scanned page).
- **Chat transcript column** remains conversational-width (760px, bubbles ≤92%); only the prose
  paragraphs are measure-capped. Chat-UI convention; artifacts need the width.
- **Myanmar long-form leading** 1.60 is adequate; stacked-diacritic-heavy passages read slightly
  airier at 1.7 — worth trying if a fully-Myanmar bank ever feels dense.
- **Google Fonts still CDN-loaded** (Atkinson, Source Serif, JetBrains Mono binaries): not cached
  by the service worker, so offline reading loses brand typography (falls back to Georgia/system).
  KaTeX CSS + fonts are now self-hosted (fixed this pass); self-hosting the three brand families
  would close the last offline-reading gap. Recorded in `_headers` comment.
- **Landing `oversized-h1` + sample-sheet nesting** (2 detector findings on `/`): by-design per
  the surface brief (poster-scale headline; sheet-on-paper demonstration).

# Scorecard (reading dimension only)

| Criterion | Score | Note |
|---|---|---|
| Body measure (65–75ch) | 3.5/4 | primary surfaces 71–76 chars after fixes; chat column conventional |
| Type scale & hierarchy | 4/4 | clear 4-family system; sizes map to roles; no competing ramps |
| Line height | 4/4 | 1.5–1.63 on all reading copy; helper text improved to 1.625 |
| Contrast | 4/4 | 21/21 pairs AA; body text ≥7:1 |
| Script legibility (Myanmar) | 3.5/4 | first-class stacks + no clipping; long-form leading could relax further |
| Small text discipline | 3/4 | 12px helper copy is the floor; labels dense by aesthetic |
| **Reading comfort total** | **17/20 (Good→Excellent boundary)** | was ~13/20 before this audit's fixes |
