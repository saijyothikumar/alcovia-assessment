'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Info, ShieldAlert, X } from 'lucide-react';
import type { PlaqueNoticeConfig } from '@/db/config-repo';

interface PhysicalPlaqueProps {
  notice?: PlaqueNoticeConfig | null;
  viewerRole?: 'student' | 'parent';
  previewInline?: boolean;
}

function noticeSignature(n: PlaqueNoticeConfig): string {
  return `org_notice_dismissed:${n.tone}:${n.displayMode ?? 'banner'}:${n.title}:${n.message}`.slice(0, 120);
}

export function shouldRenderNoticeForRole(
  notice: PlaqueNoticeConfig | null | undefined,
  viewerRole?: 'student' | 'parent'
): notice is PlaqueNoticeConfig {
  if (!notice || !notice.enabled) return false;
  const aud = notice.audience ?? 'both';
  if (!viewerRole) return true;
  return aud === 'both' || aud === viewerRole;
}

/**
 * Physical layered notice shown on Student & Parent portals (`displayMode === 'banner'` or modal popup).
 * Dismissal persists cleanly per notice version in localStorage.
 */
export function PhysicalPlaque({ notice, viewerRole, previewInline = false }: PhysicalPlaqueProps) {
  const [dismissed, setDismissed] = useState(false);
  const [mounted, setMounted] = useState(false);

  const valid = shouldRenderNoticeForRole(notice, viewerRole);
  const isPopup = !previewInline && notice?.displayMode === 'popup';
  const sig = notice ? noticeSignature(notice) : '';

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 40);
    try {
      if (sig && window.localStorage.getItem(sig) === '1') {
        setDismissed(true);
      }
    } catch {
      // Ignore storage access errors
    }
    return () => clearTimeout(t);
  }, [sig]);

  function dismiss() {
    setDismissed(true);
    try {
      if (sig) window.localStorage.setItem(sig, '1');
    } catch {
      // Ignore
    }
  }

  if (!valid || (!previewInline && dismissed)) return null;

  const isCaution = notice.tone === 'caution';
  const isExternalCta = Boolean(notice.ctaHref && notice.ctaHref.startsWith('https://'));

  if (isPopup) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={notice.title}
          className={`w-full max-w-md rounded-2xl p-6 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            isCaution
              ? 'bg-gradient-to-b from-[#fffdf6] to-[#faf3dc] text-[#2b2005]'
              : 'bg-gradient-to-b from-[#ffffff] to-[#f4f4ee] text-[#0c0c0c]'
          } ${mounted ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-[0.98] opacity-0'}`}
          style={{
            border: '1px solid rgba(12, 12, 12, 0.14)',
            boxShadow:
              '0 2px 6px rgba(8, 38, 30, 0.08), 0 18px 36px rgba(8, 38, 30, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  isCaution ? 'bg-[#eabf36]/30 text-[#664b00]' : 'bg-[#08261e] text-[#eabf36]'
                }`}
              >
                {isCaution ? <ShieldAlert className="h-5 w-5" /> : <Info className="h-5 w-5" />}
              </span>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#555854]">
                  Important Notice
                </p>
                <h3 className="text-base font-semibold text-[#0c0c0c]">{notice.title}</h3>
              </div>
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close notice"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#555854] hover:bg-black/5 hover:text-[#0c0c0c]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-[#333633]">{notice.message}</p>

          <div className="mt-5 flex items-center justify-end gap-2">
            {notice.ctaLabel && notice.ctaHref && (
              isExternalCta ? (
                <a
                  href={notice.ctaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={dismiss}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#08261e] hover:bg-[#f7f7f3]"
                >
                  {notice.ctaLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
              ) : (
                <Link
                  href={notice.ctaHref}
                  onClick={dismiss}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#08261e] hover:bg-[#f7f7f3]"
                >
                  {notice.ctaLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )
            )}
            <button
              type="button"
              onClick={dismiss}
              className="cursor-pointer rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45] hover:brightness-95"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mx-auto mb-4 w-full transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        mounted ? 'translate-y-0 scale-100 opacity-100' : '-translate-y-2 scale-[0.985] opacity-0'
      }`}
    >
      <div
        className={`relative flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm ${
          isCaution
            ? 'bg-gradient-to-b from-[#fffdf6] to-[#faf3dc] text-[#2b2005]'
            : 'bg-gradient-to-b from-[#ffffff] to-[#f4f4ee] text-[#0c0c0c]'
        }`}
        style={{
          border: '1px solid rgba(12, 12, 12, 0.11)',
          boxShadow:
            '0 1px 2px rgba(8, 38, 30, 0.05), 0 6px 16px rgba(8, 38, 30, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.85), inset 0 -1px 0 rgba(12, 12, 12, 0.06)',
        }}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              isCaution ? 'bg-[#eabf36]/25 text-[#664b00]' : 'bg-[#08261e] text-[#eabf36]'
            }`}
          >
            {isCaution ? <ShieldAlert className="h-4 w-4" /> : <Info className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            <span className="font-medium text-[#0c0c0c]">{notice.title}</span>
            <span className="mx-2 text-black/25">·</span>
            <span className="text-xs text-[#555854]">{notice.message}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {notice.ctaLabel && notice.ctaHref && (
            isExternalCta ? (
              <a
                href={notice.ctaHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-[#08261e] shadow-xs transition hover:border-[#08261e]/30 hover:bg-[#f7f7f3]"
              >
                {notice.ctaLabel}
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            ) : (
              <Link
                href={notice.ctaHref}
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-[#08261e] shadow-xs transition hover:border-[#08261e]/30 hover:bg-[#f7f7f3]"
              >
                {notice.ctaLabel}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )
          )}
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss notice"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#555854] transition hover:bg-black/5 hover:text-[#0c0c0c]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
