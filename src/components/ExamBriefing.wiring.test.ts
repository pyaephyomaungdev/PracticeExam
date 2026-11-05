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
    // Rendered on the exam surface, fed by the live item position.
    expect(session).toMatch(/<ExamPaceReadout/);
    expect(session).toMatch(/position=\{currentIndex \+ 1\}/);
  });

  it('pace is informational only: no crimson and no sr announcement', () => {
    // Crimson stays reserved for the final-two-minutes pulse (PRODUCT.md honest stakes).
    const paceBlock = readouts.slice(readouts.indexOf('ExamPaceReadout'));
    expect(paceBlock).not.toContain('crimson');
    expect(paceBlock).not.toContain('aria-live');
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
