---
version: 1
slug: "src-components-landingview-tsx"
primary_target: "src/components/LandingView.tsx"
related_targets: ["src/components/SampleSheet.tsx","src/components/MarketingLayout.tsx"]
---

# Surface Brief: Marketing site (landing page)

## Mode
persuade

## Scope & Audience
Public marketing page at `/`, separate from the app (`/app`). Visitors are university and high school students a few weeks from finals who have notes but no good way to test themselves. Primary action: create a question bank. Footer and marketing header exist only on marketing pages (landing, features, privacy, terms), never inside the app.

## Direction contract
THESIS: The page is a printed exam paper and its posted timetable, not a SaaS hero over a card grid. The product proves itself in the first viewport: a live sample question whose numbers change every attempt, beside an answer-sheet rail that logs each attempt.
OWN-WORLD: Booklet paper ground, white sheets framed in 1px graphite ink, hairline rules, square corners, no shadows or gradients. Source Serif 4 sets headlines at poster scale, Atkinson Hyperlegible sets copy, JetBrains Mono only for measurements and sheet labels. Magenta is the action colour and floods the closing band; ink floods the privacy band; amber appears only on parametric variables.
STORY: A student understands in one line that their own notes become practice exams that never repeat, sees it work, learns it costs AI once, shows the working, aims at weak topics and speaks their language, and starts a bank.
FIRST VIEWPORT: Wide serif headline top-left with a short paragraph and the two actions at right, then the full-width framed sample sheet: question and options on the left, answer-sheet rail with the attempts ledger on the right.
FORM: Exam timetable and answer sheet (position 5 of 7, the dealt lead, seed:d325b13b56c0e15d). Signature interaction: roll new numbers, answer, and the rail logs every attempt; the study-plan timetable highlights today's weekday.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
