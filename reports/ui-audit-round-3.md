# UI Audit — Round 3 (2026-11-04)

Scope: post-animate-text re-audit. All surfaces re-scanned (impeccable detector code + page level on 7 routes), browser-verified at desktop 1440 + mobile 390, with focus on the four new text-animation moments and their reduced-motion guards.

# Audit Health Score

| # | Dimension | Round 2 | Round 3 | Note |
|---|-----------|---------|---------|------|
| 1 | Accessibility | 4 | **4** | New animations fully guarded: `hero-word`/`fade-up`/`bubble-enter` render final state instantly under `prefers-reduced-motion`; `animate-pulse` stopped, `animate-spin` slowed (2.5s, same rationale as the logo loop) |
| 2 | Performance | 3 | **3** | No new JS; animations are CSS keyframes; count-up is one rAF loop for ~0.9s on mount |
| 3 | Theming | 4 | **4** | Animation classes live in index.css beside `roll-in`; no new colors |
| 4 | Responsive | 3.5 | **3.5** | Hero reflow verified at 390px after the spacing fix |
| 5 | Implementation Integrity | 4 | **4** | Animations follow the established `roll-in` pattern (key-remount + one CSS block); catalog ids documented in comments |
| **Total** | | 18.5 | **18.5/20** | **Excellent — held** |

# Detector

- Code level: **0 anti-patterns** (8 advisories = declared ankiExporter artifact exceptions, unchanged).
- Page level: `/` 2 (oversized-h1 + nested-cards — by-design per the surface brief, documented in round 2); `/features` 0 anti-patterns (6 numbered-label advisories, kept deliberately); `/app`, `/settings`, `/progress`, `/privacy` clean.

# The loop caught a real bug

1. **[P1 — fixed during this audit] Hero words collapsed together on all viewports.** The
   per-word `soft-blur-in` spans were `display: inline-block` with trailing spaces INSIDE each
   span — inline-block boxes trim trailing whitespace, so the headline rendered as
   *"Yournotes,turned intopracticeexams…"*. Fix: each word span is wrapped in a plain span and
   the space renders between spans (outside the inline-block). Verified: h1 innerText now
   exactly `"Your notes, turned into practice exams that never repeat."` at 390px.

# New animation moments — verification results

| Moment | Spec applied | Verified |
|---|---|---|
| Landing hero entrance | `soft-blur-in` per-word (catalog note: >40 chars → per-word, 15ms stagger), 900ms; subcopy +420ms, CTAs +520ms, sample sheet +640ms | ✓ 9 words, delay chain, settles to opacity 1 / blur 0 / no transform; spacing fixed |
| Exam review score reveal | one-shot count-up (`useCountUp`, easeOutCubic 900ms) + `fade-up` stagger on CORRECT/MISSED/FLAGGED (+120/200/280ms) | ✓ screenshot caught the stagger mid-flight; reduced-motion stamps instantly |
| Exam parametric re-roll | existing `roll-in` (260ms settle) via key-remount on the stem — SampleSheet's language finally shared by the real exam | ✓ class + counter wired; typed answers unaffected (input outside remount) |
| Chat tutor response entry | `rise-in` 300ms on the LATEST bubble only (`animateEntry={isLast}`) — thread switches replay one bubble, not the transcript; streaming never re-triggers (element persists) | ✓ class logic wired (`isLast` already computed); no typewriter (would fight chunk flushes) |

# Stop-criterion check

≥18.5/20 ✓ · detector code 0 ✓ · page-level only documented by-design items ✓ · visual pass clean after the spacing fix ✓ · no new P2 findings ✓

**Round 3: PASS after one in-loop fix. Loop stable — no further UI rounds needed unless new surfaces land.**

## Residual (documented, unchanged from round 2)

- Google Fonts still CDN (offline typography gap — recorded in `_headers` comment; KaTeX is self-hosted).
- `/` by-design detector items; `/features` numbered journey labels.
- Chat transcript column remains conversational width (prose paragraphs measure-capped).
