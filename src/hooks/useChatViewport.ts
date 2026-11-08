import { useEffect, useState, type CSSProperties } from 'react';

/**
 * Keeps a full-height chat shell above the on-screen keyboard.
 *
 * `100dvh` follows the browser toolbars but not the keyboard: on iOS Safari, and on Chrome for
 * Android since v108, the keyboard only shrinks the *visual* viewport. The browser then pans the
 * page just far enough to show the focused textarea, which leaves the Send row under the keyboard
 * and pushes the header off the top. While the keyboard is open, the returned style pins the shell
 * to the visible area instead; when it closes the style is `undefined` and the shell's normal
 * `h-dvh` layout applies again.
 *
 * A keyboard is assumed when, at normal zoom, the visual viewport is well short of the layout
 * viewport. Pinch-zoom also shrinks the visual viewport, so a zoomed page is left alone.
 */
const KEYBOARD_MIN_GAP_PX = 120;

export function useKeyboardSafeShellStyle(): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!viewport) return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const layoutHeight = document.documentElement.clientHeight;
      const keyboardOpen =
        viewport.scale <= 1.01 && layoutHeight - viewport.height > KEYBOARD_MIN_GAP_PX;
      setBox((prev) => {
        if (!keyboardOpen) return prev === null ? prev : null;
        const next = { top: Math.round(viewport.offsetTop), height: Math.round(viewport.height) };
        return prev && prev.top === next.top && prev.height === next.height ? prev : next;
      });
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    measure();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
    };
  }, []);

  return box
    ? { position: 'fixed', left: 0, right: 0, top: box.top, height: box.height }
    : undefined;
}
