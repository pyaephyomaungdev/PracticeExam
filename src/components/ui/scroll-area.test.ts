import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

const scrollArea = read('src/components/ui/scroll-area.tsx');
const recommendation = read('src/components/ModelRecommendationPanel.tsx');

describe('ScrollArea sizes its viewport as a flex child', () => {
  /**
   * Reported: the model list would not scroll at all.
   *
   * The viewport was `size-full` (height: 100%). That only produces a scrollable box when the
   * outer element has a *definite* height. Every dropdown panel instead caps with `max-h-*`, which
   * leaves the height indefinite, so `height: 100%` resolves to `auto` and the viewport grows to
   * the whole content height — nothing overflows, so nothing scrolls. Measured in the picker: a
   * 273px box wrapped a 13,133px viewport and `scrollTop` refused to move.
   */
  it('does not pin the viewport to height: 100%', () => {
    // Assert on the class strings only: the component's own comment explains why `size-full` was
    // wrong, so a whole-file search would match that explanation.
    const classNames = scrollArea.slice(scrollArea.indexOf('function ScrollArea'));
    expect(classNames).not.toContain('size-full');
    expect(classNames).not.toContain('max-h-[inherit]');
  });

  it('clamps the viewport with flex-1 min-h-0 instead', () => {
    expect(scrollArea).toContain('min-h-0 w-full flex-1 overflow-auto');
    expect(scrollArea).toContain("'relative flex flex-col overflow-hidden'");
  });

  it('still exposes the viewport ref, scroll handler and data-slots consumers rely on', () => {
    expect(scrollArea).toContain('viewportRef');
    expect(scrollArea).toContain('onViewportScroll');
    expect(scrollArea).toContain('data-slot="scroll-area"');
    expect(scrollArea).toContain('data-slot="scroll-area-viewport"');
  });
});

describe('recommendation priority row', () => {
  /**
   * Reported: "Best quality" wrapped onto two lines and stood taller than "Balanced" and
   * "Cheapest", so the row read as misaligned. Equal grid tracks plus nowrap keeps one baseline.
   */
  it('gives each priority an equal track on a single line', () => {
    expect(recommendation).toContain('grid-cols-3');
    expect(recommendation).toContain('whitespace-nowrap');
    expect(recommendation).toContain('h-6');
  });

  it('no longer uses a wrapping justify-between row for the three buttons', () => {
    const row = recommendation.slice(
      recommendation.indexOf('RECOMMENDED FOR THIS BANK'),
      recommendation.indexOf('PRIORITY_LABEL[p].label')
    );
    expect(row).not.toContain('flex-wrap');
  });

  it('keeps the group labelled for assistive tech', () => {
    expect(recommendation).toContain('aria-label="Recommendation priority"');
  });
});
