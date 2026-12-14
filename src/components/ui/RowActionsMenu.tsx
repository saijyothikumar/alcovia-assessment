'use client';

import React, { useState } from 'react';
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { Archive, Eye, MoreVertical, UserPlus, Wrench } from 'lucide-react';
import { SafeTooltip } from './SafeTooltip';

interface RowActionsMenuProps {
  studentName: string;
  onInspect: () => void;
  onFixContact: () => void;
  onAssignCro?: () => void;
  onArchive?: () => void;
}

/**
 * Portal-mounted 3-dot row menu anchored cleanly outside table scroll/overflow containers.
 */
export function RowActionsMenu({
  studentName,
  onInspect,
  onFixContact,
  onAssignCro,
  onArchive,
}: RowActionsMenuProps) {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-end',
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss]);

  return (
    <div onClick={(e) => e.stopPropagation()} className="inline-flex justify-end">
      <SafeTooltip content="Student actions">
        <button
          ref={refs.setReference}
          type="button"
          aria-label={`Actions for ${studentName}`}
          aria-expanded={open}
          {...getReferenceProps()}
          className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-transparent text-[#555854] hover:border-black/10 hover:bg-[#f7f7f3] hover:text-[#0c0c0c] sm:h-8 sm:w-8"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </SafeTooltip>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            onClick={(e) => e.stopPropagation()}
            className="z-[75] w-56 rounded-xl border border-black/15 bg-white p-1.5 text-left shadow-xl"
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onInspect();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
            >
              <Eye className="h-3.5 w-3.5 text-[#08261e]" />
              <span>Inspect Details &amp; Logs</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onFixContact();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
            >
              <Wrench className="h-3.5 w-3.5 text-[#08261e]" />
              <span>Fix Contact &amp; Resend</span>
            </button>
            {onAssignCro && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAssignCro();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
              >
                <UserPlus className="h-3.5 w-3.5 text-[#08261e]" />
                <span>Assign Advisor / Credentials</span>
              </button>
            )}
            {onArchive && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onArchive();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
              >
                <Archive className="h-3.5 w-3.5" />
                <span>Move to Recently Left</span>
              </button>
            )}
          </div>
        </FloatingPortal>
      )}
    </div>
  );
}
