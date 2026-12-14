'use client';

import React, { useState } from 'react';
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
  type Placement,
} from '@floating-ui/react';

interface SafeTooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  placement?: Placement;
  className?: string;
}

/**
 * Floating UI tooltip/hovercard with safePolygon aiming cone so moving the mouse
 * diagonally from trigger into the floating panel never prematurely closes it.
 */
export function SafeTooltip({
  content,
  children,
  placement = 'top',
  className = 'inline-flex items-center',
}: SafeTooltipProps) {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  });

  const hover = useHover(context, {
    delay: { open: 120, close: 100 },
    handleClose: safePolygon({ buffer: 4 }),
  });
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });

  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);

  return (
    <>
      <span ref={refs.setReference} className={className} {...getReferenceProps()}>
        {children}
      </span>
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className="z-[70] max-w-xs rounded-lg border border-black/15 bg-[#08261e] px-3 py-2 text-xs leading-relaxed text-[#f7f7f3] shadow-lg transition-opacity duration-150"
          >
            {content}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
