'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

/**
 * Global top navigation & mutation progress bar.
 * Activates on internal link clicks, programmatic Next.js router navigations
 * (pushState/replaceState), AND same-origin API mutations (>120ms) so every click
 * gives crisp immediate feedback across the entire workspace.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navigating, setNavigating] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);

  useEffect(() => {
    setNavigating(false);
  }, [pathname, searchParams]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const target = (e.target as HTMLElement | null)?.closest('a');
      if (!target) return;
      const href = target.getAttribute('href');
      const targetAttr = target.getAttribute('target');
      if (!href || targetAttr === '_blank' || href.startsWith('http') || href.startsWith('#')) {
        return;
      }
      if (href === pathname) return;
      setNavigating(true);
    };

    // Track programmatic router.push navigations outside React's useInsertionEffect commit phase
    const origPushState = window.history.pushState.bind(window.history);
    let pushTimer: ReturnType<typeof setTimeout> | null = null;
    window.history.pushState = function (...args) {
      const nextUrl = args[2] ? String(args[2]) : '';
      const curPath = window.location.pathname;
      const result = origPushState(...args);
      if (nextUrl && !nextUrl.startsWith('#') && nextUrl.split('?')[0] !== curPath) {
        if (pushTimer) clearTimeout(pushTimer);
        pushTimer = setTimeout(() => setNavigating(true), 0);
      }
      return result;
    };

    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('click', onClick, true);
      if (pushTimer) clearTimeout(pushTimer);
      window.history.pushState = origPushState;
    };
  }, [pathname]);

  useEffect(() => {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const isTrackedApi =
        method !== 'GET' &&
        url.includes('/api/') &&
        !url.includes('/api/assistant/chat') &&
        !(init?.headers && new Headers(init.headers).has('x-no-global-loader'));

      if (!isTrackedApi) {
        return origFetch(input, init);
      }

      let shown = false;
      const delayTimer = setTimeout(() => {
        shown = true;
        setPendingRequests((c) => c + 1);
      }, 120);

      try {
        return await origFetch(input, init);
      } finally {
        clearTimeout(delayTimer);
        if (shown) {
          setPendingRequests((c) => Math.max(0, c - 1));
        }
      }
    };

    return () => {
      window.fetch = origFetch;
    };
  }, []);

  useEffect(() => {
    if (!navigating) return;
    const safety = setTimeout(() => setNavigating(false), 10_000);
    return () => clearTimeout(safety);
  }, [navigating]);

  if (!navigating && pendingRequests === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading workspace update"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-1 bg-[#08261e]/15"
    >
      <div className="h-full w-2/3 animate-pulse bg-gradient-to-r from-[#08261e] via-[#eabf36] to-[#08261e]" />
    </div>
  );
}
