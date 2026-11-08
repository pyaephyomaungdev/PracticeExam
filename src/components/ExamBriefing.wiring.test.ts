import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Structural guards for the pre-start briefing + pacing + dwell features.
 *
 * Four components cooperate through the session record and refs, and every wire below is a
 * silent no-op if a refactor drops it: a missing briefing gate would start the clock on
 * load, a missing anchor write would resurrect briefing time on reload, a dropped pace
 * leaf would leave the readout dead. These tests fail loudly instead.
 */
const read = (relative: string) => readFileSync(join(process.cwd(), relative), 'utf8');

const session = read('src/components/ExamSessionView.tsx');
const app = read('src/App.tsx');
const readouts = read('src/components/ExamClockReadouts.tsx');
const finalize = read('src/lib/examFinalize.ts');
const sw = read('public/sw.js');

describe('pre-start briefing wiring', () => {
  it('fresh un-briefed sessions see the card; resumed papers skip it', () => {
    expect(session).toContain('<ExamBriefingCard');
    expect(session).toMatch(
      /useState\(\s*\(\)\s*=>\s*Boolean\(session\.briefedAt\)\s*\|\|\s*session\.elapsedSec > 0/
    );
  });

  it('Begin anchors the wall clock and mirrors the anchor for autosave', () => {
    // The clock must reanchor at Begin, never run from session creation.
    expect(session).toMatch(/const handleBegin = async/);
    expect(session).toMatch(/clock\.reanchor\(now\)/);
    // Autosave keeps the Begin-time startedAt instead of the stale prop value.
    expect(session).toMatch(/\.\.\.\(briefAnchorRef\.current \?\? \{\}\)/);
  });

  it('persists briefedAt so a reload never shows the cover twice', () => {
    expect(session).toMatch(/briefedAt: now/);
    expect(app).toMatch(/session\.briefedAt &&/);
  });

  it('the clock cannot auto-submit while the cover is up', () => {
    expect(session).toMatch(/if \(briefedRef\.current\) handleFinalizeExamRef\.current\(true\)/);
  });

  it('keyboard shortcuts stay dark until the paper begins', () => {
    expect(session).toMatch(/if \(!briefed\) return; \/\/ briefing card/);
  });
});

describe('pacing readout wiring', () => {
  it('the pace leaf subscribes to the external clock, not component state (PERF-04)', () => {
    expect(readouts).toContain('export function ExamPaceReadout');
    expect(readouts).toMatch(/useSyncExternalStore\(clock\.subscribe/);
    // Rendered on the exam surface, fed by progress (answered + 1), not the open item: the
    // verdict used to flip whenever the student browsed ahead or back.
    expect(session).toMatch(/<ExamPaceReadout/);
    expect(session).toMatch(/position=\{answeredCount \+ 1\}/);
    expect(session).not.toMatch(/position=\{currentIndex \+ 1\}/);
    // Phones get the compact chip in the sticky bar (the full strip is desktop-rail only).
    expect(session).toMatch(/<ExamPaceReadout\s+variant="compact"/);
  });

  it('pace is informational only: no crimson and no sr announcement', () => {
    // Crimson stays reserved for the final-two-minutes pulse (PRODUCT.md honest stakes).
    const paceBlock = readouts.slice(readouts.indexOf('ExamPaceReadout'));
    expect(paceBlock).not.toContain('crimson');
    expect(paceBlock).not.toContain('aria-live');
    // Emerald is for verified grading; the sentence is sr-only text, not aria-label on a span.
    expect(paceBlock).not.toContain('text-emerald');
    expect(paceBlock).not.toContain('aria-label');
    expect(paceBlock).toContain('sr-only');
  });

  it('section time comes from dwell through a clock-subscribed leaf', () => {
    expect(readouts).toContain('export function ExamSectionTime');
    expect(session).toMatch(/<ExamSectionTime/);
    expect(session).toMatch(/sectionDwellSec\(dwellMapRef\.current/);
  });
});

describe('progress persistence wiring', () => {
  it('cross-outs live on the item, so autosave keeps them', () => {
    expect(session).not.toMatch(/useState<Record<number, string\[\]>>/);
    expect(session).toMatch(/eliminated: item\.eliminated\.filter/);
    expect(session).toMatch(/eliminatedForCurrent = currentItem\?\.eliminated/);
  });

  it('the open question is saved and restored on resume', () => {
    expect(session).toMatch(/resumeItemIndex\(session\.currentIndex, session\.items\.length\)/);
    expect(session).toMatch(/currentIndex: currentIndexRef\.current/);
  });

  it('time spent is saved on hide, on pagehide and on every move between questions', () => {
    expect(session).toMatch(/document\.visibilityState === 'hidden'\) flushNow\(/);
    expect(session).toMatch(/addEventListener\('pagehide', handlePageHide\)/);
    expect(session).toMatch(/dwellIndexRef\.current = currentIndex;\s*persistProgress\(\);/);
    // Same guards as autosave: never before Begin, mid-submit, or after completion.
    expect(session).toMatch(
      /!briefedRef\.current \|\| isSubmittingRef\.current \|\| sessionCompletedRef\.current/
    );
  });

  it('entering a paper replaces the setup/drill entry, so Back never lands on Start again', () => {
    expect(app).toMatch(/navigate\(`\/exams\/\$\{s\.id\}`, \{ replace: true/);
    expect(app).toMatch(/navigate\(`\/exams\/\$\{sessionId\}`, \{ replace: true/);
    expect(app).toMatch(/navigate\(`\/exams\/\$\{completed\.id\}\/review`, \{\s*replace: true/);
    // Setup offers the paper already in progress before a second one can be made.
    expect(read('src/components/ExamSetupView.tsx')).toContain('<ResumeExamCard bankId={bank.id}');
  });

  it('a failed exam or results load ends on a card, not an endless loader', () => {
    expect(app).toMatch(/loadExamSessionView\(\)[\s\S]{0,200}\.catch\(fail\)/);
    expect(app).toMatch(/loadExamReviewView\(\)[\s\S]{0,200}\.catch\(fail\)/);
    expect(app).toContain('Your answers are saved in this browser.');
  });
});

describe('exam flow wiring', () => {
  const review = read('src/components/ExamReviewView.tsx');

  it('timed papers never call AI for translations', () => {
    const hook = read('src/hooks/useOnDemandTranslations.ts');
    expect(hook).toContain("const aiAllowed = session.mode === 'practice'");
    expect(hook).toMatch(/useEffect\(\(\) => \{\s*if \(!aiAllowed\) return;/);
    expect(session).not.toContain('Translating via Sub-Agent');
  });

  it('weak-topic drills open setup in practice mode instead of rebuilding a timed paper', () => {
    expect(app).toContain('&mode=practice');
    expect(read('src/components/ExamSetupView.tsx')).toContain(
      "searchParams.get('mode') === 'practice'"
    );
    expect(review).toContain('onDrillTopics(namedWeakTopics.map((t) => t.topic))');
  });

  it('results show matching pairs per prompt, a labelled report toggle and auto-submit', () => {
    expect(review).toContain('<MatchingPairsList pairs={item.pairs} answers={item.userAnswer} />');
    expect(review).toContain('aria-pressed={reportedIds.has(item.questionId)}');
    expect(review).toContain('Report a mistake');
    expect(review).toMatch(/session\.autoSubmitted && \(/);
  });

  it('short answers count Myanmar words with Intl.Segmenter', () => {
    expect(read('src/components/ShortAnswerBox.tsx')).toMatch(
      /new Intl\.Segmenter\(undefined, \{ granularity: 'word' \}\)/
    );
  });
});

describe('dwell capture wiring', () => {
  it('finalize commits the open item and persists the map once', () => {
    expect(session).toMatch(/itemDwellSec: dwellMapRef\.current/);
    expect(finalize).toMatch(/itemDwellSec\?: Record<string, number>/);
  });

  it('legacy sessions without dwell hide the review panel (no reconstructed guesses)', () => {
    const review = read('src/components/ExamReviewView.tsx');
    expect(review).toMatch(/topSlowItems\(session\.itemDwellSec/);
    expect(review).toMatch(/slowestItems\.length > 0/);
  });
});

describe('offline fonts', () => {
  it('the app shell and generated print documents reference the self-hosted stylesheet', () => {
    expect(read('index.html')).toContain('href="/fonts/fonts.css"');
    for (const f of ['src/lib/paperExport.ts', 'src/lib/slideExport.ts', 'src/lib/omrSheet.ts']) {
      expect(read(f)).toContain('href="/fonts/fonts.css"');
    }
    // The print popup uses the committed same-origin KaTeX stylesheet, not the CDN.
    expect(read('src/lib/paperExport.ts')).toContain('href="/katex/katex.min.css"');
  });

  it('the service worker serves /fonts with the same immutable cache-first policy', () => {
    expect(sw).toMatch(/url\.pathname\.startsWith\('\/fonts\/'\)/);
    expect(sw).toContain("CACHE_VERSION = 'practiceexam-v3'");
  });
});
