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
 */
export interface ScrollAreaProps extends React.ComponentProps<'div'> {
  viewportClassName?: string;
  viewportRef?: React.Ref<HTMLDivElement>;
  onViewportScroll?: React.UIEventHandler<HTMLDivElement>;
}

function ScrollArea({
  className,
  viewportClassName,
  viewportRef,
  onViewportScroll,
  children,
  ...props
}: ScrollAreaProps) {
  return (
    <div data-slot="scroll-area" className={cn('relative overflow-hidden', className)} {...props}>
      <div
        ref={viewportRef}
        onScroll={onViewportScroll}
        data-slot="scroll-area-viewport"
        className={cn(
          'size-full max-h-[inherit] overflow-auto rounded-[inherit]',
          viewportClassName
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** No-op for API compatibility: native scrollbars are themed globally in index.css. */
const ScrollBar = (_props: { orientation?: 'vertical' | 'horizontal'; className?: string }) => null;

export { ScrollArea, ScrollBar };
