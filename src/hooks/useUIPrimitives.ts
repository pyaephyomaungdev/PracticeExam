import React, { useCallback, useEffect, useRef, useState } from 'react';

/* -------------------------------------------------------------------------- */
/* 1. Loading State Hooks & Helpers                                           */
/* -------------------------------------------------------------------------- */

/** Minimum time (ms) any logo-based loading indicator remains visible once triggered. */
// 450 ms, down from 1,500: IndexedDB answers in milliseconds, and the forced floor made every
// page change (Home → Bank → Setup → Exam) wait 1.5 s on the loader. Long enough for the
// logo's entrance to read as intentional, short enough not to stall a student between pages.
export const MIN_LOGO_LOAD_MS = 450;

/**
 * Resolves only after at least `minDurationMs` (default 3000ms) has elapsed since `startedAt`.
 */
export async function waitMinLoadingDuration(
  startedAt: number,
  minDurationMs: number = MIN_LOGO_LOAD_MS
): Promise<void> {
  const elapsed = Date.now() - startedAt;
  const remaining = minDurationMs - elapsed;
  if (remaining > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, remaining));
  }
}

/**
 * Ensures any logo-based loading state stays visible for at least `minDurationMs` (default 3000ms),
 * even when local IndexedDB queries or route chunks resolve in a few milliseconds.
 */
export function useMinLoadingDuration(
  isLoading: boolean,
  minDurationMs: number = MIN_LOGO_LOAD_MS,
  resetKey?: unknown
): boolean {
  const [completedKey, setCompletedKey] = useState<unknown>(() =>
    isLoading ? Symbol('initial-loading') : resetKey
  );
  const [holding, setHolding] = useState<boolean>(isLoading);
  const startTimeRef = useRef<number | null>(isLoading ? Date.now() : null);
  const prevKeyRef = useRef<unknown>(resetKey);

  useEffect(() => {
    const keyChanged = prevKeyRef.current !== resetKey;
    if (keyChanged) {
      prevKeyRef.current = resetKey;
      startTimeRef.current = Date.now();
      setHolding(true);
    } else if (isLoading && startTimeRef.current === null) {
      startTimeRef.current = Date.now();
      setHolding(true);
    }

    if (isLoading) {
      return;
    }

    const startedAt = startTimeRef.current ?? Date.now();
    const elapsed = Date.now() - startedAt;
    const remaining = Math.max(0, minDurationMs - elapsed);

    const timer = setTimeout(() => {
      startTimeRef.current = null;
      setHolding(false);
      setCompletedKey(resetKey);
    }, remaining);

    return () => clearTimeout(timer);
  }, [isLoading, minDurationMs, resetKey]);

  const keyPending = resetKey !== undefined && completedKey !== resetKey;
  return isLoading || holding || keyPending;
}

/**
 * Hook for button/panel async actions that must keep their loading indicator visible
 * for at least `minDurationMs` (default 3000ms) before applying post-load state transitions.
 */
export function useAsyncLoading(minDurationMs: number = MIN_LOGO_LOAD_MS) {
  const [isLoading, setIsLoading] = useState(false);

  const runWithLoading = useCallback(
    async <T>(task: (waitMinDelay: () => Promise<void>) => Promise<T>): Promise<T | undefined> => {
      const startedAt = Date.now();
      const waitMinDelay = () => waitMinLoadingDuration(startedAt, minDurationMs);
      setIsLoading(true);
      try {
        const result = await task(waitMinDelay);
        await waitMinDelay();
        return result;
      } finally {
        setIsLoading(false);
      }
    },
    [minDurationMs]
  );

  return {
    isLoading,
    setIsLoading,
    runWithLoading
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Dropdown, Popover & Context Menu Hooks & Helpers                        */
/* -------------------------------------------------------------------------- */

/**
 * Closes a floating dropdown, select menu, or context menu when the user clicks outside
 * `containerRef` or presses `Escape`.
 */
export function useDismissableLayer(
  isOpen: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onDismiss: () => void
): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onDismissRef.current();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismissRef.current();
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, containerRef]);
}

/**
 * Keyboard navigation handler for listbox / dropdown menu items (`ArrowDown`, `ArrowUp`,
 * `Home`, `End`, `Escape`, `Tab`).
 */
export function useListboxKeyboardNav(
  optionsCount: number,
  optionRefs: React.MutableRefObject<Array<HTMLElement | null>>,
  onClose: () => void,
  triggerRef?: React.RefObject<HTMLElement | null>
) {
  return useCallback(
    (e: React.KeyboardEvent) => {
      if (optionsCount <= 0) return;
      const idx = optionRefs.current.findIndex((el) => el === document.activeElement);
      const focusAt = (next: number) => {
        e.preventDefault();
        optionRefs.current[Math.max(0, Math.min(next, optionsCount - 1))]?.focus();
      };
      if (e.key === 'ArrowDown') focusAt(idx + 1);
      else if (e.key === 'ArrowUp') focusAt(idx - 1);
      else if (e.key === 'Home') focusAt(0);
      else if (e.key === 'End') focusAt(optionsCount - 1);
      else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        triggerRef?.current?.focus();
      } else if (e.key === 'Tab') {
        onClose();
      }
    },
    [optionsCount, optionRefs, onClose, triggerRef]
  );
}

export interface ContextMenuPosition {
  x: number;
  y: number;
}

/**
 * Computes viewport-clamped `fixed` positioning style for context menus so they never overflow
 * off the right or bottom edge of the screen.
 */
export function getContextPositionStyle(
  pos: ContextMenuPosition | null | undefined,
  menuWidth = 200,
  menuHeight = 160
): React.CSSProperties | undefined {
  if (!pos) return undefined;
  const maxTop = typeof window !== 'undefined' ? window.innerHeight - menuHeight : pos.y;
  const maxLeft = typeof window !== 'undefined' ? window.innerWidth - menuWidth : pos.x;
  return {
    position: 'fixed',
    top: Math.max(8, Math.min(pos.y, maxTop)),
    left: Math.max(8, Math.min(pos.x, maxLeft))
  };
}

export interface ContextMenuState<T = string> {
  targetId: T;
  x: number;
  y: number;
}

/**
 * Reusable hook for managing right-click context menu state on list rows or cards.
 */
export function useContextMenu<T = string>() {
  const [contextMenu, setContextMenu] = useState<ContextMenuState<T> | null>(null);

  const openContextMenu = useCallback((e: React.MouseEvent, targetId: T) => {
    e.preventDefault();
    setContextMenu({
      targetId,
      x: e.clientX,
      y: e.clientY
    });
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const getContextPosFor = useCallback(
    (targetId: T): ContextMenuPosition | null => {
      if (!contextMenu || contextMenu.targetId !== targetId) return null;
      return { x: contextMenu.x, y: contextMenu.y };
    },
    [contextMenu]
  );

  return {
    contextMenu,
    openContextMenu,
    closeContextMenu,
    getContextPosFor
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Modal Dialog Hooks                                                      */
/* -------------------------------------------------------------------------- */

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs in opening order; only the last one (the topmost) handles Tab and Escape. */
const openDialogStack: object[] = [];

/**
 * Manages modal dialog accessibility:
 * - Moves focus into the dialog when opened and restores focus to the trigger when closed.
 * - Closes on `Escape`.
 * - Traps `Tab` / `Shift+Tab` inside `panelRef`.
 */
export function useDialogFocusTrap(
  open: boolean,
  panelRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocusRef?: React.RefObject<HTMLElement | null>
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const target = initialFocusRef?.current ?? panelRef.current;
    target?.focus();
    return () => {
      previouslyFocused?.focus?.();
    };
  }, [open, panelRef, initialFocusRef]);

  useEffect(() => {
    if (!open) return;
    // Stacked dialogs (Discard-changes over the question editor, an error over the import
    // dialog): every open dialog used to handle every key, so Tab bounced focus back to the
    // top dialog's first control on each press and Escape closed both. Only the topmost
    // dialog handles keys now.
    const token = {};
    openDialogStack.push(token);
    const handleKey = (e: KeyboardEvent) => {
      if (openDialogStack[openDialogStack.length - 1] !== token) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (!focusables || focusables.length === 0) return;
      const list = Array.from(focusables);
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !panelRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      const idx = openDialogStack.lastIndexOf(token);
      if (idx >= 0) openDialogStack.splice(idx, 1);
    };
  }, [open, panelRef]);
}

/**
 * Light-dismiss fallback for native `<dialog>` elements in browsers where `closedby="any"`
 * is not yet supported.
 */
export function useNativeDialogLightDismiss(
  dialogRef: React.RefObject<HTMLDialogElement | null>
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (
      !dialog ||
      (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype)
    ) {
      return;
    }
    const isOutside = (e: PointerEvent, el: HTMLDialogElement) => {
      const r = el.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e, dialog);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [dialogRef]);
}
