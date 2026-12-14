'use client';

import React, { useEffect, useState } from 'react';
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
import { ChevronDown, Clock, RotateCcw } from 'lucide-react';
import { SafeTooltip } from './SafeTooltip';

interface Hour12SelectProps {
  value: number | null;
  onChange: (hour24: number | null) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  ariaLabel?: string;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function to12hParts(hour24: number): { hour12: number; period: 'AM' | 'PM' } {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  return {
    hour12: h % 12 === 0 ? 12 : h % 12,
    period: h >= 12 ? 'PM' : 'AM',
  };
}

function to24hHour(hour12: number, period: 'AM' | 'PM'): number {
  if (period === 'AM') return hour12 === 12 ? 0 : hour12;
  return hour12 === 12 ? 12 : hour12 + 12;
}

/**
 * Clean 12-hour AM/PM adjustable hour control replacing raw 0-23 number inputs.
 */
export function Hour12Selector({
  value,
  onChange,
  allowEmpty = false,
  emptyLabel = 'Global default',
  ariaLabel = 'Hour selector',
}: Hour12SelectProps) {
  const parts = value !== null ? to12hParts(value) : null;

  return (
    <div className="flex items-center gap-1.5" aria-label={ariaLabel}>
      <select
        value={parts ? String(parts.hour12) : ''}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) {
            onChange(null);
            return;
          }
          const h12 = Number(v);
          const period = parts?.period ?? 'PM';
          onChange(to24hHour(h12, period));
        }}
        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono text-xs text-[#0c0c0c] outline-none focus:border-[#08261e]"
      >
        {allowEmpty && <option value="">{emptyLabel}</option>}
        {HOURS_12.map((h) => (
          <option key={h} value={String(h)}>
            {h}:00
          </option>
        ))}
      </select>

      <div
        role="radiogroup"
        aria-label={`${ariaLabel} AM/PM`}
        className="inline-flex shrink-0 rounded-lg border border-black/15 bg-[#f7f7f3] p-0.5"
      >
        {(['AM', 'PM'] as const).map((p) => {
          const active = parts?.period === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={value === null}
              onClick={() => {
                if (parts) onChange(to24hHour(parts.hour12, p));
              }}
              className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition ${
                active
                  ? 'bg-[#08261e] text-[#eabf36]'
                  : 'text-[#555854] hover:text-[#0c0c0c] disabled:opacity-40'
              }`}
            >
              {p}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface SimClockPopoverProps {
  virtualNowIso: string;
  formattedTime: string;
  isQuietHoursNow: boolean;
  disabled?: boolean;
  onAction: (payload: Record<string, unknown>, label: string) => Promise<void> | void;
}

function getIstParts(iso: string): { hour12: number; minute: number; period: 'AM' | 'PM' } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: 'numeric',
      hour12: true,
    }).formatToParts(new Date(iso));
    const hour12 = Number(parts.find((p) => p.type === 'hour')?.value ?? '8');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const dayPeriod = (parts.find((p) => p.type === 'dayPeriod')?.value ?? 'AM').toUpperCase();
    return {
      hour12: Number.isFinite(hour12) ? hour12 : 8,
      minute: Number.isFinite(minute) ? minute : 0,
      period: dayPeriod === 'PM' ? 'PM' : 'AM',
    };
  } catch {
    return { hour12: 8, minute: 0, period: 'AM' };
  }
}

/**
 * Interactive 12-hour AM/PM adjustable simulation clock popover for Demo mode.
 */
export function SimClockPopover({
  virtualNowIso,
  formattedTime,
  isQuietHoursNow,
  disabled = false,
  onAction,
}: SimClockPopoverProps) {
  const [open, setOpen] = useState(false);
  const initial = getIstParts(virtualNowIso);
  const [hour12, setHour12] = useState(initial.hour12);
  const [minute, setMinute] = useState(initial.minute);
  const [period, setPeriod] = useState<'AM' | 'PM'>(initial.period);

  useEffect(() => {
    if (open) {
      const next = getIstParts(virtualNowIso);
      setHour12(next.hour12);
      setMinute(next.minute);
      setPeriod(next.period);
    }
  }, [open, virtualNowIso]);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss]);

  function applyCustomTime() {
    const hour24 = to24hHour(hour12, period);
    const label = `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
    setOpen(false);
    void onAction({ action: 'jump_ist', hour: hour24, minute }, `Set time ${label} IST`);
  }

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        disabled={disabled}
        {...getReferenceProps()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 text-xs font-medium text-[#0c0c0c] transition hover:border-[#08261e]/40 hover:bg-white disabled:opacity-50"
      >
        <Clock className="h-3.5 w-3.5 text-[#08261e]" />
        <span className="font-mono tabular-nums">{formattedTime}</span>
        <ChevronDown className="h-3 w-3 text-[#555854]" />
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className="z-[70] w-72 rounded-xl border border-black/15 bg-white p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-black/10 pb-2.5">
              <span className="text-xs font-semibold text-[#0c0c0c]">Adjust Clock (IST)</span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  isQuietHoursNow ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'
                }`}
              >
                {isQuietHoursNow ? 'Quiet Hours' : 'Active Window'}
              </span>
            </div>

            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#555854]">
                    Hour
                  </label>
                  <select
                    value={hour12}
                    onChange={(e) => setHour12(Number(e.target.value))}
                    aria-label="Simulation Hour"
                    className="mt-1 w-full rounded-lg border border-black/15 bg-[#f7f7f3] px-2 py-1.5 font-mono text-xs text-[#0c0c0c] outline-none focus:border-[#08261e]"
                  >
                    {HOURS_12.map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#555854]">
                    Min
                  </label>
                  <select
                    value={minute}
                    onChange={(e) => setMinute(Number(e.target.value))}
                    aria-label="Simulation Minute"
                    className="mt-1 w-full rounded-lg border border-black/15 bg-[#f7f7f3] px-2 py-1.5 font-mono text-xs text-[#0c0c0c] outline-none focus:border-[#08261e]"
                  >
                    {[0, 5, 10, 15, 20, 30, 45, 55].map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, '0')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#555854]">
                    Period
                  </label>
                  <div className="mt-1 grid grid-cols-2 rounded-lg border border-black/15 bg-[#f7f7f3] p-0.5">
                    {(['AM', 'PM'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPeriod(p)}
                        className={`rounded-md py-1 font-mono text-[11px] font-semibold ${
                          period === p ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854]'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={disabled}
                onClick={applyCustomTime}
                className="w-full rounded-lg bg-[#eabf36] py-1.5 text-xs font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
              >
                Set Time ({hour12}:{String(minute).padStart(2, '0')} {period})
              </button>

              <div className="flex items-center justify-between gap-1.5 border-t border-black/10 pt-2.5">
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setOpen(false);
                      void onAction({ action: 'advance', hours: 1 }, '+1 hour');
                    }}
                    className="rounded-md border border-black/10 bg-[#f7f7f3] px-2 py-1 font-mono text-[11px] text-[#0c0c0c] hover:bg-black/5"
                  >
                    +1 hr
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setOpen(false);
                      void onAction({ action: 'advance', hours: 4 }, '+4 hours');
                    }}
                    className="rounded-md border border-black/10 bg-[#f7f7f3] px-2 py-1 font-mono text-[11px] text-[#0c0c0c] hover:bg-black/5"
                  >
                    +4 hrs
                  </button>
                </div>

                <SafeTooltip content="Reset back to live system time">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setOpen(false);
                      void onAction({ action: 'reset' }, 'Reset Clock');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-black/10 px-2 py-1 text-[11px] font-medium text-[#555854] hover:bg-black/5 hover:text-[#0c0c0c]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </SafeTooltip>
              </div>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
