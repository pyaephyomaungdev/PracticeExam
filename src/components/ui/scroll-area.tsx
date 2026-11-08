import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Hand-rolled scroll container — no Radix. The app themes native scrollbars
 * globally (6px ink rails in `index.css`, `scrollbar-width: thin`), so the
 * previous primitive's custom overlay scrollbars were a second, off-system
 * look. Dropping `radix-ui` removes a whole-primitives dependency that this
 * one component carried (DEPS-04).
 *
 * API-compatible with the previous Radix-backed implementation: `className`
 * (outer box), `viewportClassName` / `viewportRef` / `onViewportScroll` (the
 * scrolling element), and the `data-slot` attributes some consumers query for
 * scroll resets. `ScrollBar` is kept as a no-op export for API compatibility —
 * the native scrollbar renders inside the viewport.
 *
 * ## Why the viewport is a flex child, not `size-full`
 *
 * The viewport used to be `size-full` (height: 100%). That only scrolls when the
 * outer box has a *definite* height. Any caller that caps the box with a
 * `max-h-*` instead — every dropdown panel does — leaves the height indefinite,
 * so `height: 100%` resolves to `auto` and the viewport grows to the full
 * content height. Nothing then overflows, so nothing scrolls, and the list just
 * runs past the bottom of the panel. Measured in the model picker: a 273px box
 * held a 13,133px viewport, and `scrollTop` could not move.
 *
 * Sizing the viewport as a flex child (`flex-1 min-h-0`) instead lets the flex
 * algorithm clamp it to the box's real height whether that height came from
 * `height`, `max-height`, or a parent's flex track.
 */
export interface ScrollAreaProps extends React.ComponentProps<'div'> {
  viewportClassName?: string;
  viewportRef?: React.Ref<HTMLDivElement>;
  onViewportScroll?: React.UIEventHandler<HTMLDivElement>;
  /**
   * Extra attributes for the scrolling element. A region that scrolls sideways needs
   * `tabIndex={0}`, a `role="region"` and a label, or a keyboard user cannot reach its far end.
   */
  viewportProps?: Omit<React.ComponentProps<'div'>, 'ref' | 'className' | 'onScroll' | 'children'>;
}

function ScrollArea({
  className,
  viewportClassName,
  viewportRef,
  onViewportScroll,
  viewportProps,
  children,
  ...props
}: ScrollAreaProps) {
  return (
    <div
      data-slot="scroll-area"
      className={cn('relative flex flex-col overflow-hidden', className)}
      {...props}
    >
      <div
        ref={viewportRef}
        onScroll={onViewportScroll}
        data-slot="scroll-area-viewport"
        className={cn('min-h-0 w-full flex-1 overflow-auto rounded-[inherit]', viewportClassName)}
        {...viewportProps}
      >
        {children}
      </div>
    </div>
  );
}

/** No-op for API compatibility: native scrollbars are themed globally in index.css. */
const ScrollBar = (_props: { orientation?: 'vertical' | 'horizontal'; className?: string }) => null;

export { ScrollArea, ScrollBar };
