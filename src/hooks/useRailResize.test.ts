import { describe, expect, it } from 'vitest';
import { clampWidth, dragWidth, keyboardWidth } from './useRailResize';

describe('clampWidth', () => {
  it('clamps into the min/max band', () => {
    expect(clampWidth(200, 340, 520)).toBe(340);
    expect(clampWidth(999, 340, 520)).toBe(520);
    expect(clampWidth(400, 340, 520)).toBe(400);
  });
});

describe('dragWidth — the side sign trap', () => {
  it('inverts the delta for a right-side rail (exam): moving left widens', () => {
    // Pointer moves LEFT 60px (delta -60) on a right-anchored rail → rail grows.
    expect(dragWidth('right', 400, -60, 340, 520)).toBe(460);
    expect(dragWidth('right', 400, 60, 340, 520)).toBe(340); // clamps at min
  });

  it('keeps plain deltas for a left-side rail (study): moving right widens', () => {
    expect(dragWidth('left', 300, 60, 240, 380)).toBe(360);
    expect(dragWidth('left', 300, -60, 240, 380)).toBe(240); // clamps at min
  });

  it('clamps both sides mid-drag', () => {
    expect(dragWidth('right', 360, -9999, 340, 520)).toBe(520);
    expect(dragWidth('left', 280, 9999, 240, 380)).toBe(380);
  });
});

describe('keyboardWidth', () => {
  it('mirrors arrows for a right-side rail: ArrowLeft widens, ArrowRight shrinks', () => {
    expect(keyboardWidth('right', 360, 'ArrowLeft', 340, 520, 16)).toBe(376);
    expect(keyboardWidth('right', 360, 'ArrowRight', 340, 520, 16)).toBe(344);
  });

  it('uses plain arrows for a left-side rail: ArrowRight widens', () => {
    expect(keyboardWidth('left', 280, 'ArrowRight', 240, 380, 16)).toBe(296);
    expect(keyboardWidth('left', 280, 'ArrowLeft', 240, 380, 16)).toBe(264);
  });

  it('maps Home/End to min/max and returns null for other keys', () => {
    expect(keyboardWidth('right', 360, 'Home', 340, 520, 16)).toBe(340);
    expect(keyboardWidth('left', 280, 'End', 240, 380, 16)).toBe(380);
    expect(keyboardWidth('right', 360, 'a', 340, 520, 16)).toBeNull();
  });
});
