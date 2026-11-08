---
name: Standardized Exam Booklet & Parametric Compiler
description: Local-first final exam preparation platform with optical answer sheet (OMR) navigation, dynamic parametric number mutation, and KaTeX step-by-step grading.
colors:
  omr-magenta: "#BE185D"
  omr-magenta-deep: "#9D174D"
  omr-magenta-bright: "#F472B6"
  omr-magenta-tint: "#FDF2F8"
  omr-magenta-tint-deep: "#FCE7F3"
  graphite-ink: "#18181B"
  graphite-ink-raised: "#27272A"
  pencil-slate: "#3F3F46"
  muted-graphite: "#52525B"
  booklet-paper: "#F4F4F6"
  sheet-white: "#FFFFFF"
  panel-gray: "#E4E4E7"
  hairline-rule: "#D4D4D8"
  grading-emerald: "#15803D"
  grading-emerald-deep: "#166534"
  grading-emerald-bright: "#4ADE80"
  grading-emerald-tint: "#F0FDF4"
  grading-crimson: "#B91C1C"
  grading-crimson-deep: "#991B1B"
  grading-crimson-bright: "#F87171"
  grading-crimson-tint: "#FEF2F2"
  parametric-amber: "#B45309"
  parametric-amber-deep: "#92400E"
  parametric-amber-tint: "#FFFBEB"
typography:
  display:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.3
  headline:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "Atkinson Hyperlegible, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.4
  caption:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.35
  micro:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "10px"
    fontWeight: 700
    lineHeight: 1.2
  myanmar-script:
    fontFamily: "Noto Sans Myanmar, Padauk, Pyidaungsu, Myanmar Text"
  export-code:
    fontFamily: "Menlo, monospace"
rounded:
  none: "0px"
  scrollbar: "3px"
  pill: "9999px"
spacing:
  xs: "6px"
  sm: "12px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.omr-magenta}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.none}"
    padding: "10px 18px"
  button-primary-hover:
    backgroundColor: "{colors.omr-magenta-deep}"
  button-ink:
    backgroundColor: "{colors.graphite-ink}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
---

# Design System: Standardized Exam Booklet & Parametric Compiler

## Overview

**Creative North Star: "The Standardized Exam Booklet & Optical Answer Sheet"**

This platform rejects generic SaaS card grids and conversational AI chat wrappers in favor of the high-focus, tactile authority of an university examination booklet paired with a precision Scantron Optical Answer Sheet (OMR). Raised by Japanese high-density hairline module discipline, every screen organizes dense academic content—question banks, parametric variable inspectors, timers, and multi-step KaTeX derivations—into crisp, edge-to-edge ruled work planes with zero wasted whitespace.

**Key Characteristics:**
- Tactile examination hierarchy combining editorial serif question stems (`Source Serif 4`), high-legibility UI copy (`Atkinson Hyperlegible`), and tabular monospace serial codes and timers (`JetBrains Mono`).
- Scantron Optical Magenta (`#BE185D`) interactive oval bubbles and primary submission triggers contrasted against Deep Graphite Ink (`#18181B`) headers and neutral Booklet Paper (`#F4F4F6`).
- Dedicated semantic ink stamps for grading and dynamic compilation: Emerald Grading Ink (`#15803D`) for verified derivations, Crimson Ink (`#B91C1C`) for errors and flagged items, and Parametric Amber (`#B45309`) for live variable mutations.

## Colors

The palette pairs high-contrast examination inks with archival neutral paper surfaces and functional grading stamps.

### Primary
- **Scantron Optical Magenta** (`#BE185D`): Used for OMR answer bubble fills, active navigation tabs, and primary exam submission/compilation actions.
- **Deep Optical Magenta** (`#9D174D`): Hover and active state for primary magenta triggers.
- **Optical Rose Tint** (`#FDF2F8`): Selected row and active question highlight background.

### Secondary
- **Parametric Amber Stamp** (`#B45309`): Reserved exclusively for dynamic parametric variable badges, formula mutation triggers, and live sandbox borders (`#FFFBEB` tint).

### Tertiary
- **Emerald Grading Ink** (`#15803D`): Marks verified correct answers, high topic mastery badges, and completed compiler steps (`#F0FDF4` tint).
- **Crimson Grading Ink** (`#B91C1C`): Marks incorrect answers, flagged/bookmarked exam items, and validation alerts (`#FEF2F2` tint).

### Neutral
- **Deep Graphite Ink** (`#18181B`): Primary text, structural container borders (`1px solid`), and the top examination utility bar.
- **Number-2 Pencil Slate** (`#3F3F46`): Secondary copy, unselected OMR bubble strokes, and subheaders.
- **Booklet Paper Ground** (`#F4F4F6`): Outer application canvas background.
- **Pure Sheet White** (`#FFFFFF`): Active exam booklet sheet and primary module work surfaces.
- **Panel Header Gray** (`#E4E4E7`): Module subheaders, status footers, and control strips.
- **Hairline Rule** (`#D4D4D8`): Internal table dividers and step-by-step derivation card borders.

### Named Rules
**The Structural Ink Border Rule.** Primary workspace modules are framed with crisp `1px solid #18181B` borders and subdivided internally with `1px solid #D4D4D8` hairlines, never soft drop shadows.
**The Semantic Stamp Rule.** Emerald, Crimson, and Amber appear only where they encode grading truth, item flags, parametric variable mutation, or an **attention band** — the established amber-tint strip (`#FFFBEB` ground, amber border/lead icon, amber-deep action) used app-wide for setup-or-action-required notices (adding an API key, revising weak topics, unanswered questions). Amber never marks neutral or informational states.

## Typography

**Display & Question Stem Font:** `Source Serif 4` (with `Georgia, serif` fallback)
**UI & Explanation Body Font:** `Atkinson Hyperlegible` (with system sans-serif fallback)
**Serial Code, Timer & Variable Font:** `JetBrains Mono` (with `tabular-nums` enforced)

**Character:** Scholarly and authoritative on exam prompts, effortlessly scannable on bilingual English/Myanmar explanations, and mathematically exact on timers and variable pills.

**Myanmar script (first-class):** Every font stack chains `Noto Sans Myanmar` → `Padauk` (self-hosted in `public/fonts/fonts.css`, precached by the service worker; Tailwind's `font-sans`/`font-serif`/`font-mono` carry the same chains) so Myanmar glyphs never clip or fall back to system serif. Exported documents (exam paper PDF, slides) additionally declare `Noto Sans Myanmar` for body script and `Menlo` for serial/code blocks — export-context declarations, not UI fonts.

**The Myanmar Line-Box Rule.** Every element that shows student or AI text (bank titles, topics, question stems, options, explanations, chat, flashcards, file and member names) spreads `scriptAttrs(text)` from `src/lib/lang.ts`. Mostly-Myanmar text gets `lang="my"`, mixed text `data-script="my"`, and `index.css` gives both a `1.8` line height (unlayered, so it beats `leading-*`). Such text wraps (`min-w-0 break-words`) and is never `truncate`d, line-clamped to one line, set `leading-none/tight/snug`, or boxed in a fixed height. `MathText` sets the attributes on its root.

**The Readable Floor Rule.** Text a student must read (labels, helper text, status, topics, chips with names) is at least `text-xs` (12px); topics and explanations are `text-sm`. `text-caption` (11px) and `text-micro` (10px) remain for OMR bubble letters, dense compiler telemetry and decorative stamps only.

### Hierarchy
- **Display / Exam Prompt** (`600-700`, `1.125rem–1.25rem`, `1.5` line-height): Used for question stems and section titles, capped at `70ch` measure for optimal reading speed during timed exams.
- **Headline / Module Header** (`700`, `1.125rem`, `1.35` line-height): Identifies active workspaces (Question Bank Library, Compiler Studio, Graded Examination Ledger).
- **Body / Derivation Explanation** (`400`, `0.875rem–0.9375rem`, `1.6` line-height): Carries English and Myanmar Unicode step-by-step explanations alongside inline KaTeX formulas.
- **Label / OMR & Telemetry** (`600–700`, `0.6875rem–0.75rem`, `tabular-nums`): Powers question serial codes (`Q-301-P01`), countdown timers (`24:52`), and parametric variable badges (`x0=20`).

### Named Rules
**The Tabular Numeral Rule.** Every countdown clock, score fraction, and parametric variable pill must enforce `font-variant-numeric: tabular-nums` so digits never jitter during live countdowns or variable mutations.

## Layout

**Page model.** The app is a set of single-purpose pages (Home, Bank, Exam setup, Create bank, Settings, Exam, Result). Each page shows only what its task needs, with one primary action. Examples are never shown by default; the empty Home page is plain and offers an opt-in "Load an example bank" link.

**Exam page is a framed full-screen sheet.** No app header or footer. On desktop the page fills the viewport (`100vh`) inside a `20px` margin of Booklet Paper, with the exam as one `1px` Graphite-Ink framed sheet (not edge-to-edge). The question column and the answer-sheet rail scroll independently, so the timer and Submit stay visible. Question content is centered in a `max-w-3xl` column.

**Fixed Header & Body-Only Scroll with Contextual Morph.**
- `html, body, #root` are locked to `height: 100%; overflow: hidden` so the document window never renders a scrollbar over the top `<header>`.
- The top `<header>` (`shrink-0 h-14`) stays permanently fixed at the top, while the body container (`flex-1 overflow-y-auto`) scrolls independently underneath it.
- When the user scrolls down past a page's inline back button (`scrollTop > 44`), the left slot of the fixed header smoothly transitions (`transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none`) from `[Logo] Practice Exam` to `[← Back Button] | [Page or Form Title]`.

**Answer-sheet rail is resizable and hideable (desktop) & collapsible sticky drawer (mobile).** Default `360px`, minimum `340px`, maximum `520px` (so bubbles, numeric slots and the Submit button never break). A `6px` drag handle sits between the sheet and the rail (hover turns Magenta; double-click resets to 360). A "Hide sheet / Show sheet" button in the sheet's top bar collapses the rail; while hidden, the countdown timer moves into that top bar so time is never lost. Width and hidden state persist in `localStorage` (`exam-rail-width`, `exam-rail-hidden`). On mobile (`<1024px`), a sticky top exam bar displays the live countdown timer, an `Answer Sheet (answered/total)` toggle button, and an `Exit` button so students can jump to any question or submit without scrolling past the question stem.

**Mobile responsiveness across all pages.**
- Inner container padding adapts from `16px` (`p-4`) on mobile viewports (`<640px`) to `32px` (`sm:p-8`) on tablet/desktop so inputs, options, and equations retain maximum horizontal reading width.
- Primary action triggers (`Create question bank`, `Take an exam`, `Start`, `Next`, `Save`) expand to full width (`w-full sm:w-auto`) on mobile screens with touch-friendly vertical padding (`py-2.5` to `py-3`).
- Inline and block KaTeX mathematical expressions wrap in `max-w-full overflow-x-auto` containers so long derivations scroll cleanly inside their formula box without causing horizontal page overflow.

**Breathing room (spacing rules).**
- Form pages use `max-w-lg` to `max-w-2xl` centered columns; page content has `16px` (`p-4`) mobile / `32px` (`sm:p-8`) desktop inner padding and `24px–32px` (`space-y-6 sm:space-y-8`) between field groups.
- Every field label sits `8px` (`mb-2`) above its input, is `text-sm` bold sentence case in Graphite Ink, and is never set in tiny uppercase mono. Helper text sits `8px` below the field.
- Inputs and textareas use `14px × 10px` minimum padding (`px-3.5 py-2.5`), `16px` for textareas; drop zones use `24px–32px` (`p-6 sm:p-8`) padding.
- Never stack a label, a control and its neighbour with less than `8px` between them.
- Inputs and textareas are `16px` on phones (`text-base sm:text-sm`), so iOS never zooms the page on focus.
- Tap targets: primary actions are at least `44px` tall on phones (`ui/Button size="lg"` or `min-h-11 sm:min-h-0`); every other target is at least `24px`.

**The One-Column Rule (Study workspace).** Each tool pane has bars (toolbars, tab rows, the conversation bar) that run the full width of the pane, and content that sits in one centred column. In Tutor Q the transcript, the composer and the key panel share one 760px column, and every message is a full-width box in it (the label and the tint tell YOU from the tutor); in Make the notices, the empty state and the generated material share one 896px column. Boxes are never right- and left-aligned at different widths, and a composer is never wider than the messages above it. The left rail lists the tools the same way in every tool, so nothing in it moves or changes style when the student switches; the title bar always names the open tool, so its height never depends on a conversation title. The resize handle has no width of its own (it sits on the rail's border), so a bar's bottom rule meets the rail instead of stopping short of it.

**Phone chrome.** A tool screen spends its first 200px on chrome at most: a one-row title bar (back arrow, title, code line), the tool switcher, and one or two rows of controls. Controls that would wrap into many rows (Make's seven kinds) scroll along one row instead; controls a student rarely needs while typing (follow-up actions under the composer) hide while the touch keyboard is up.

**Page states.** Every page has a loading state (a `LogoLoader` under the header, never an endless one), an error state (`ErrorCard`: what happened, "Try again"/"Reload this page", and a way back), an empty state with one next step, and an offline line wherever a control needs the network ("You're offline. … needs a connection."). A new build announces itself in a quiet strip under the header ("A new version is ready." + Reload), never inside an exam.


The interface uses a 12-column hairline-ruled split workspace (`max-w-7xl` centered container) that divides primary authoring/answering sheets (7–8 columns) from persistent control/navigation rails (4–5 columns). On mobile viewports (`<1024px`), the two planes stack vertically with full-width hairline dividers.

## Elevation & Depth

Depth is tactile and structural: the world's chosen system is the zero-blur offset ink shadow, not diffuse blur. Buttons and chips rest on the `2px` **tack** shadow and swap to the `1px` **press** shadow while held (the `press-tack` utility); cards and sheets rest on the `4px` **lift** shadow; hero sheets may use the `6px` **slab** shadow. A `3px` offset appears on emphasized CTAs and status cards — part of the ramp in practice. Diffuse drop shadows, glassmorphism, and colored halos remain banned.

**Status stamp shadows.** Selected/correct/incorrect/warning emphasis may carry its offset shadow in the stamp's own ink (`magenta` selected, `emerald` verified, `crimson` wrong, `amber` warning) instead of graphite — the offset stays hard and zero-blur.

### Named Rules
**The Flat-Sheet Rule.** Never apply diffuse drop shadows or glassmorphism to exam sheets; boundaries are defined by `1px`/`2px` ink and hairline rules, plus the offset ink shadows above.
**The One-Elevation Rule.** Declare one elevation per element — never a border *and* a lift shadow on the same nested plane unless the border is the sheet's structural frame.

### Tokens (`src/index.css`)
Colors and type are consumed only through Tailwind token utilities bridged in `@theme inline` — never raw hex:
- Ink: `ink` `#18181B`, `ink-raised` `#27272A` (hover on dark), `pencil` `#3F3F46`, `muted` `#52525B`
- Surfaces: `booklet` `#F4F4F6`, `sheet` `#FFFFFF`, `panel` `#E4E4E7`, `hairline` `#D4D4D8`
- Magenta: `magenta` `#BE185D`, `magenta-deep` `#9D174D`, `magenta-bright` `#F472B6` (on-dark readable step), `magenta-tint` `#FDF2F8`, `magenta-tint-deep` `#FCE7F3` (hover on tint)
- Emerald: `emerald` `#15803D`, `emerald-deep` `#166534` (hover), `emerald-bright` `#4ADE80` (on-dark), `emerald-tint` `#F0FDF4`; Crimson: `crimson` `#B91C1C`, `crimson-deep` `#991B1B`, `crimson-bright` `#F87171` (on-dark), `crimson-tint` `#FEF2F2`
- Amber: `amber` `#B45309`, `amber-deep` `#92400E`, `amber-tint` `#FFFBEB`
- Elevation: `shadow-press` `shadow-tack` `shadow-lift` `shadow-slab` + the `press-tack` press-feedback utility
- Type steps below Tailwind's `text-xs` (12px): `text-caption` (11px, mono), `text-micro` (10px, mono)

**Declared exceptions (artifact contexts, not UI chrome):** `lib/codeHighlight.ts` (syntax-highlight theme), `tools/ankiExporter.ts` (exported Anki HTML), `lib/paperExport.ts`, `lib/slideExport.ts`, `qtiExporter.ts` (exported documents), terminal/console panels (the compiler CLI output in Generator Studio, the sandbox terminal in `tools/`) may use colors outside the palette for code/data accents. Otherwise, in-app UI never uses raw hex.

## Shapes

All structural containers, inputs, and buttons use crisp `0px` square corners (`rounded: 0px`) echoing trimmed paper sheets and ruled index tables. Only Scantron Optical Answer Sheet bubbles use pill geometry (`9999px` radius, `24px × 16px` oval proportions) to distinguish clickable OMR bubbles from structural chrome.

## Components

### Logo
- **Mark:** A `32 × 32` square in Scantron Optical Magenta (`#BE185D`) holding three stacked white OMR ovals (`rx 9, ry 3.2`), the middle one filled — an answer sheet with one bubble marked. Square corners, no gradient, no shadow.
- **Files:** `public/logo.svg` (favicon) and `src/components/Logo.tsx` (inline, size prop). Used at `28px` in the header next to the "Practice Exam" wordmark (Source Serif 4, bold) and at `56px` on the empty Home page.
- **Don't** recolor the mark, round the square, or add text inside it.

### Buttons
- **Shape:** Crisp rectangular (`0px` radius).
- **Primary:** Scantron Optical Magenta (`#BE185D`) background with white bold text, shifting to `#9D174D` on hover.
- **Secondary / Utility:** White (`#FFFFFF`) or Panel Gray (`#E4E4E7`) background with a `1px solid #18181B` border and `#18181B` monospace label.
- **Component:** Use `ui/Button` (variants: primary, secondary, danger, warning, dark, ghost; sizes xs–lg; `tactile` press feedback). Hand-rolled button class strings are drift.

### Dark Header Bar & EmptyNote (`EmptyNote.tsx`)
- **Dark header bar convention:** every module header is `bg-ink` with white/booklet content, `px-5 py-3.5`, a leading icon + serif title on the left, and a right slot for badges/actions. This replaces the 16 hand-typed padding combos the codebase drifted into; compact strips inside rails/toolbars keep their tighter padding by exception.
- **EmptyNote:** Canonical muted empty-state line ("No attempts yet.") in `text-sm muted` graphite.

### Spinner (`src/components/ui/Spinner.tsx`)
- Shared inline busy indicator (ink stamp spinning, `currentColor`). Buttons may also use `ui/Button loading` (animated logo). Page-level loads use `LogoLoader`. Inline spinners are never hand-rolled.

### Optical Answer Sheet (OMR) Navigator
- **Character:** Persistent right-hand Scantron rail displaying all exam items in a compact scrollable ledger.
- **States:** Unanswered items show hollow `#3F3F46` oval bubbles (`A`, `B`, `C`, `D` or `T`, `F`) or `----` numeric slots; answered items fill solid `#BE185D` with white text; flagged items display a `#B91C1C` bookmark icon.

### Parametric Variable Stamp & Sandbox
- **Character:** Amber-bordered (`#B45309` on `#FFFBEB`) interactive bar that displays the current mutated variable values (`R1 = 40`, `R2 = 30`, `Vs = 108`) and lets students roll fresh numbers and recompute the step-by-step derivation on the spot without calling AI.

### Custom Modals, Dropdowns & Context Action Menus
- **No Native Browser Popups:** Native `<select>`, `window.confirm()`, and `window.alert()` are forbidden. All dropdowns, confirmation dialogs, and context menus use custom components framed with `1px` or `2px solid #18181B` borders and `0px` square corners.
- **Custom Select (`src/components/ui/CustomSelect.tsx`):** Displays selected option label + optional monospace pricing/status badge (`#E4E4E7` fill), opening a hairline-ruled listbox with `#FDF2F8` active row tint and `#BE185D` checkmark.
- **Confirm Modal (`src/components/ui/ConfirmModal.tsx`):** Used when exiting an active exam session (`Leave exam session?`), deleting a question bank, or reporting import errors. Features a `#18181B` header bar, optional monospace progress summary box, and `#E4E4E7` footer action strip.
- **Action & Context Menu (`src/components/ui/ActionMenu.tsx`):** Supports both button-triggered dropdown actions and right-click (`onContextMenu`) context menus on Question Bank rows (`Open Bank`, `Export JSON File`, `Delete Bank`).

### AI Token & Cost Estimator (Minimum 100 Questions)
- **Character:** Before compiling a Question Bank, Step 2 displays a live token and cost ledger (`src/lib/aiPricing.ts`) calculating estimated Input Tokens (from uploaded files + pasted text + batch system prompts), Output Tokens (`~185` tokens per question across a default of `100` questions — any custom user count `5–1000`), and total one-time USD cost based on the selected OpenRouter model's per-1M rates.

## Do's and Don'ts

### Do:
- **Do** consume color, elevation, and the sub-12px type steps only through the token utilities bridged in `src/index.css` (`@theme inline`): `text-ink`, `bg-sheet`, `border-hairline`, `shadow-lift`, `text-caption`, `press-tack`, and so on. A raw hex in a class string is drift — extend the system instead.
- **Do** render every mathematical expression and step-by-step formula through KaTeX and display step-by-step derivations for both correct and incorrect answers.
- **Do** keep all Question Banks, Parametric Templates, and Exam Sessions stored locally in IndexedDB (`Dexie.js`) with one-click `.json` Export/Import.

### Don't:
- **Don't** invoke OpenRouter AI during an active exam session or retry; runtime randomization and parametric variable mutation must execute 100% client-side.
- **Don't** use rounded SaaS cards, decorative gradients, or floating drop shadows.
