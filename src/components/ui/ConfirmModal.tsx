'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
  title: string;
  blastRadiusSummary: string;
  confirmLabel?: string;
  requireReason?: boolean;
  typeToConfirmSlug?: string;
  danger?: boolean;
}

/**
 * Tiered confirmation dialog:
 * - Tier 2: Blast radius summary + mandatory audit reason (5-300 chars)
 * - Tier 3: GitHub-style type-to-confirm slug for high-impact publishes/rollbacks
 */
export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  blastRadiusSummary,
  confirmLabel = 'Confirm Action',
  requireReason = true,
  typeToConfirmSlug,
  danger = false,
}: ConfirmModalProps) {
  const [reason, setReason] = useState('');
  const [typedSlug, setTypedSlug] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setReason('');
    setTypedSlug('');
    setError(null);
    setSubmitting(false);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  if (!open) return null;

  const reasonOk = !requireReason || reason.trim().length >= 5;
  const slugOk = !typeToConfirmSlug || typedSlug.trim() === typeToConfirmSlug;
  const canSubmit = reasonOk && slugOk && !submitting;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative z-10 w-full max-w-md rounded-xl border border-black/15 bg-white p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${
                danger ? 'bg-red-50 text-red-700' : 'bg-[#08261e]/10 text-[#08261e]'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
            <h3 className="text-base font-semibold text-[#0c0c0c]">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel confirmation"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#555854] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-2.5 text-xs leading-relaxed text-[#0c0c0c]">
          {blastRadiusSummary}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {requireReason && (
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Audit Justification <span className="text-[#555854]">(5–300 chars)</span>
              </label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                maxLength={300}
                placeholder="Explain why this override or change is needed..."
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#0c0c0c] outline-none focus:border-[#08261e]"
                required
              />
              <div className="mt-0.5 text-right font-mono text-[11px] text-[#555854]">
                {reason.trim().length}/300
              </div>
            </div>
          )}

          {typeToConfirmSlug && (
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Type <span className="font-mono font-semibold text-[#08261e]">{typeToConfirmSlug}</span> to confirm
              </label>
              <input
                type="text"
                value={typedSlug}
                onChange={(e) => setTypedSlug(e.target.value)}
                placeholder={typeToConfirmSlug}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 font-mono text-sm text-[#0c0c0c] outline-none focus:border-[#08261e]"
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                danger
                  ? 'bg-red-700 text-white hover:bg-red-800'
                  : 'bg-[#eabf36] text-[#002c45] hover:bg-[#d4af37]'
              }`}
            >
              {submitting ? 'Applying...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
