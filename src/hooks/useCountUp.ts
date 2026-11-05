import { useEffect, useState } from 'react';

/**
 * One-shot count-up for the exam-results score reveal: animates from 0 to `target` over
 * `durationMs` with an ease-out curve on a rAF loop. Honors prefers-reduced-motion by
 * jumping straight to the final value (the stamp appears instantly, like print).
 *
 * Returns the current displayed value — render it with tabular-nums so digits never jitter.
 */
export function useCountUp(target: number, durationMs = 900): number {
  const [value, setValue] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? target
      : 0
  );

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setValue(target);
      return;
    }
    if (target === 0) {
      setValue(0);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      // easeOutCubic — fast settle, soft landing
      const eased = 1 - Math.pow(1 - t, 3);
      // Integer steps during flight, but the final stamp must be the EXACT target: a 1.5/31
      // paper rounded to "2 / 31" contradicted the score chip on the same page (critique P1).
      setValue(t < 1 ? Math.round(eased * target) : target);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  return value;
}
