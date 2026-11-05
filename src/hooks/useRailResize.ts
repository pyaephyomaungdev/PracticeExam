import { useCallback, useRef, useState } from 'react';

/**
 * Shared resizable-rail state for the exam answer sheet (right side) and the study tools rail
 * (left side) — previously two divergent implementations (quality-round-7/8: window listeners
 * vs pointer capture, inverted vs plain deltas, hidden axis persisted vs ephemeral, unguarded
 * writes, exam leaked listeners on pointercancel).
 *
 * The hook owns state + interaction props only; each view keeps its own separator className,
 * layout var (--rail / --study-rail) and show/hide buttons.
 *
 * `side` encodes the sign trap: a rail on the RIGHT widens when the pointer moves LEFT
 * (drag delta inverted, ArrowLeft widens), a rail on the LEFT behaves plainly.
 */
export interface RailResizeOptions {
  side: 'left' | 'right';
  min: number;
  max: number;
  defaultWidth: number;
  widthStorageKey: string;
  /** Omit for an ephemeral hidden state (study rail); provided → persisted as '1'/'0'. */
  hiddenStorageKey?: string;
  keyboardStep?: number;
  label: string;
}

export function clampWidth(w: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, w));
}

/** Width after a drag gesture: delta is (clientX - startX); a right-side rail inverts it. */
export function dragWidth(
  side: 'left' | 'right',
  startWidth: number,
  delta: number,
  min: number,
  max: number
): number {
  return clampWidth(side === 'right' ? startWidth - delta : startWidth + delta, min, max);
}

/**
 * Width after an arrow/Home/End key on the separator. Returns null for unhandled keys.
 * side='right': ArrowLeft widens (mirrors the inverted drag); side='left': ArrowRight widens.
 */
export function keyboardWidth(
  side: 'left' | 'right',
  current: number,
  key: string,
  min: number,
  max: number,
  step: number
): number | null {
  const widen = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
  const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
  if (key === widen) return clampWidth(current + step, min, max);
  if (key === shrink) return clampWidth(current - step, min, max);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  return null;
}

function readStoredNumber(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null; // restricted-privacy modes throw even on access (quality-round-7 P3 class)
  }
}

export function useRailResize({
  side,
  min,
  max,
  defaultWidth,
  widthStorageKey,
  hiddenStorageKey,
  keyboardStep = 16,
  label
}: RailResizeOptions) {
  const [width, setWidthState] = useState<number>(() => {
    const saved = readStoredNumber(widthStorageKey);
    return saved !== null && saved >= min && saved <= max ? saved : defaultWidth;
  });
  const [hidden, setHiddenState] = useState<boolean>(() => {
    if (!hiddenStorageKey) return false;
    try {
      return localStorage.getItem(hiddenStorageKey) === '1';
    } catch {
      return false;
    }
  });
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  // Guarded writes: setItem throws in the same restricted-privacy modes reads do, and the
  // pre-hook implementations only guarded their reads.
  const persistWidth = useCallback(
    (w: number) => {
      try {
        localStorage.setItem(widthStorageKey, String(w));
      } catch {
        /* storage unavailable */
      }
    },
    [widthStorageKey]
  );

  const setWidth = useCallback(
    (w: number) => {
      const clamped = clampWidth(w, min, max);
      setWidthState(clamped);
      persistWidth(clamped);
    },
    [min, max, persistWidth]
  );

  const setHidden = useCallback(
    (h: boolean) => {
      setHiddenState(h);
      if (hiddenStorageKey) {
        try {
          localStorage.setItem(hiddenStorageKey, h ? '1' : '0');
        } catch {
          /* storage unavailable */
        }
      }
    },
    [hiddenStorageKey]
  );

  const reset = useCallback(() => setWidth(defaultWidth), [defaultWidth, setWidth]);

  const separatorProps = {
    role: 'separator' as const,
    'aria-orientation': 'vertical' as const,
    'aria-label': label,
    'aria-valuenow': width,
    'aria-valuemin': min,
    'aria-valuemax': max,
    tabIndex: 0,
    title: 'Drag to resize · double-click to reset · Arrow keys to resize, Home/End for min/max',
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      dragRef.current = { startX: e.clientX, startWidth: width };
      // Pointer capture routes move/up/cancel to this element even when the pointer leaves
      // it, and pointercancel now cleans up (the exam implementation leaked listeners).
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d) return;
      setWidth(dragWidth(side, d.startWidth, e.clientX - d.startX, min, max));
    },
    onPointerUp: () => {
      dragRef.current = null;
    },
    onPointerCancel: () => {
      dragRef.current = null;
    },
    onDoubleClick: reset,
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      const next = keyboardWidth(side, width, e.key, min, max, keyboardStep);
      if (next === null) return;
      // stopPropagation keeps each surface's own global ←/→ navigation (exam question nav,
      // study flashcard nav) from also firing while the handle has focus.
      e.preventDefault();
      e.stopPropagation();
      setWidth(next);
    }
  };

  // Keyboard steps use live state via the handler closure; width changes flow through
  // setWidth, so no effect bookkeeping is needed. Persist effects are unnecessary for the
  // same reason — persistWidth fires inside setWidth.

  return { width, setWidth, reset, hidden, setHidden, separatorProps };
}
