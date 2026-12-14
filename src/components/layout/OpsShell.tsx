'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  Clock,
  FlaskConical,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings2,
  Sparkles,
  Sun,
  TerminalSquare,
  UserCircle2,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { OrgMark } from '@/components/icons/BrandIcons';
import { HelpSupportModal } from '@/components/ui/HelpSupportModal';
import { ProfileSettingsDrawer } from '@/components/ui/ProfileSettingsDrawer';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { SimClockPopover } from '@/components/ui/TimePicker12h';
import { WorkspaceAssistantDrawer } from '@/features/assistant/WorkspaceAssistantDrawer';
import { apiFetchJson } from '@/lib/api-client';
import { formatDateTime12h, ORG_NAME } from '@/lib/brand';

export interface ShellUser {
  id: string;
  role: 'ADMIN' | 'CRO' | 'PARENT' | 'STUDENT';
  email: string;
  name: string;
  croId?: string | null;
}

interface OpsShellProps {
  user: ShellUser;
  virtualNowIso: string;
  isQuietHoursNow: boolean;
  needsAttentionCount: number;
  demoMode?: boolean;
  onClockUpdated?: () => void;
  onOpenCopilot?: () => void;
  children: React.ReactNode;
}

export function OpsShell({
  user,
  virtualNowIso,
  isQuietHoursNow,
  needsAttentionCount,
  demoMode = true,
  onClockUpdated,
  onOpenCopilot,
  children,
}: OpsShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [clockBusy, setClockBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Idle-time background prefetch for instant tab switches
  useEffect(() => {
    if (user.role !== 'ADMIN') return;
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const runPrefetch = () => {
      for (const route of ['/', '/config', '/sandbox', '/lab']) {
        if (route !== pathname) router.prefetch(route);
      }
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(runPrefetch);
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(runPrefetch, 400);
    return () => clearTimeout(t);
  }, [pathname, router, user.role]);

  const openCopilot = useCallback(() => {
    if (onOpenCopilot) {
      onOpenCopilot();
    } else {
      setCopilotOpen(true);
    }
  }, [onOpenCopilot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCopilot();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileMenuOpen, openCopilot]);

  const navItems =
    user.role === 'ADMIN'
      ? [
          { href: '/', label: 'Ops Cockpit', icon: LayoutDashboard },
          { href: '/config', label: 'Workflow & Questions', icon: Settings2 },
          { href: '/sandbox', label: 'Sandbox', icon: TerminalSquare },
          { href: '/lab', label: 'Diagnostics Lab', icon: FlaskConical },
        ]
      : [{ href: '/', label: 'My Cohort Queue', icon: LayoutDashboard }];

  async function handleClockAction(payload: Record<string, unknown>, label: string) {
    if (clockBusy) return;
    setClockBusy(true);
    try {
      const res = await apiFetchJson<{ virtualNowIso: string }>('/api/admin/clock/fast-forward', {
        method: 'POST',
        body: payload,
      });
      if (!res.ok || !res.data) throw new Error(res.errorMessage || 'Clock update failed');
      toast.success(`${label}: time is now ${formatDateTime12h(res.data.virtualNowIso)}`, {
        duration: 3500,
      });
      onClockUpdated?.();
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Clock action failed');
    } finally {
      setClockBusy(false);
    }
  }

  async function handleLogout() {
    await apiFetchJson('/api/auth/logout', { method: 'POST' });
    window.location.assign('/login');
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#f7f7f3] text-[#0c0c0c]">
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#ffffff',
            color: '#0c0c0c',
            border: '1px solid rgba(12, 12, 12, 0.12)',
            borderLeft: '4px solid #08261e',
          },
        }}
      />

      {/* Desktop Collapsible Slim Rail */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-black/10 bg-[#08261e] text-[#f7f7f3] transition-all duration-200 md:flex ${
          railCollapsed ? 'w-14' : 'w-56'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-3">
          <SafeTooltip content={`${ORG_NAME} Operations Workspace`} placement="right">
            <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
              <OrgMark className="h-7 w-7 shrink-0" />
              {!railCollapsed && (
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold tracking-tight text-white">{ORG_NAME}</p>
                  <p className="truncate font-mono text-[10px] uppercase tracking-widest text-[#eabf36]">
                    Ops Console
                  </p>
                </div>
              )}
            </Link>
          </SafeTooltip>
          <SafeTooltip content={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right">
            <button
              type="button"
              onClick={() => setRailCollapsed((v) => !v)}
              aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white"
            >
              {railCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </SafeTooltip>
        </div>

        <nav className="flex-1 space-y-1 p-2" aria-label="Main Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            const linkEl = (
              <Link
                key={item.href}
                href={item.href}
                className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                  active
                    ? 'bg-[#eabf36] text-[#002c45]'
                    : 'text-[#f7f7f3]/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!railCollapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
            return railCollapsed ? (
              <SafeTooltip key={item.href} content={item.label} placement="right" className="flex w-full items-center">
                {linkEl}
              </SafeTooltip>
            ) : (
              linkEl
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-2.5">
          {!railCollapsed && (
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="mb-2 w-full cursor-pointer rounded-lg bg-white/5 px-2.5 py-2 text-left transition hover:bg-white/10"
            >
              <p className="truncate text-xs font-medium text-white">{user.name}</p>
              <p className="truncate font-mono text-[10px] uppercase tracking-wider text-[#e5d1be]">
                {user.role} · Profile &amp; Settings
              </p>
            </button>
          )}
          <div className="space-y-1.5">
            {railCollapsed && (
              <SafeTooltip content="Profile & Settings" placement="right" className="w-full">
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="flex w-full cursor-pointer items-center justify-center rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/85 transition hover:bg-white/10"
                >
                  <UserCircle2 className="h-3.5 w-3.5" />
                </button>
              </SafeTooltip>
            )}
            <SafeTooltip content="Sign out of current session" placement="right" className="w-full">
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/85 transition hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                {!railCollapsed && <span>Sign out</span>}
              </button>
            </SafeTooltip>
          </div>
        </div>
      </aside>

      {/* Mobile Hamburger Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileMenuOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Navigation"
            className="relative z-10 flex h-full w-64 flex-col bg-[#08261e] p-4 text-[#f7f7f3] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <OrgMark className="h-6 w-6" />
                <span className="text-sm font-semibold">{ORG_NAME} Ops</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="mt-4 flex-1 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      active ? 'bg-[#eabf36] text-[#002c45]' : 'text-white/85 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center justify-center gap-2 rounded-lg border border-white/15 py-2 text-xs text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out ({user.role})</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Utility Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-black/10 bg-white px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 text-[#0c0c0c] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* 12-Hour Clock Strip (Adjustable in Demo Mode) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {user.role === 'ADMIN' && demoMode ? (
                <SimClockPopover
                  virtualNowIso={virtualNowIso}
                  formattedTime={formatDateTime12h(virtualNowIso)}
                  isQuietHoursNow={isQuietHoursNow}
                  disabled={clockBusy}
                  onAction={handleClockAction}
                />
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1">
                  <Clock className="h-3.5 w-3.5 text-[#08261e]" />
                  <span className="font-mono text-xs font-medium tabular-nums text-[#0c0c0c]">
                    {formatDateTime12h(virtualNowIso)}
                  </span>
                </div>
              )}

              <SafeTooltip
                content={
                  isQuietHoursNow
                    ? 'Quiet hours active (8:00 PM to 8:00 AM IST). Reminders defer to 8:00 AM instead of skipping.'
                    : 'Active send window (8:00 AM to 8:00 PM IST). Due reminders dispatch immediately.'
                }
              >
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10px] font-semibold ${
                    isQuietHoursNow
                      ? 'border border-amber-200 bg-amber-50 text-amber-900'
                      : 'border border-emerald-200 bg-emerald-50 text-emerald-900'
                  }`}
                >
                  {isQuietHoursNow ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
                  {isQuietHoursNow ? 'QUIET' : 'ACTIVE'}
                </span>
              </SafeTooltip>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SafeTooltip content="Active failed deliveries, bounced emails, escalations, and student login lockouts">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums ${
                  needsAttentionCount > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-black/10 bg-[#f7f7f3] text-[#555854]'
                }`}
              >
                {needsAttentionCount > 0 ? (
                  <AlertCircle className="h-3.5 w-3.5 text-amber-700" />
                ) : (
                  <Activity className="h-3.5 w-3.5 text-[#08261e]" />
                )}
                <span>{needsAttentionCount} attention</span>
              </span>
            </SafeTooltip>

            <button
              type="button"
              onClick={openCopilot}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-[#08261e] shadow-2xs transition hover:bg-[#f7f7f3]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#d4af37]" />
              <span>AI Guide</span>
              <kbd className="hidden rounded border border-black/10 bg-[#f7f7f3] px-1 font-mono text-[10px] text-[#555854] sm:inline">
                Ctrl K
              </kbd>
            </button>

            {user.role === 'ADMIN' && (
              <SafeTooltip content="Reset cohort snapshot to clean demo baseline">
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={async () => {
                    if (resetBusy) return;
                    setResetBusy(true);
                    try {
                      const res = await apiFetchJson<{ removedStudents?: number }>(
                        '/api/admin/demo-reset',
                        { method: 'POST' }
                      );
                      if (!res.ok) throw new Error(res.errorMessage || 'Reset failed');
                      toast.success(
                        `Demo snapshot restored (${res.data?.removedStudents ?? 0} test row(s) cleared)`
                      );
                      onClockUpdated?.();
                      router.refresh();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Could not reset snapshot');
                    } finally {
                      setResetBusy(false);
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-xs font-medium text-[#0c0c0c] transition hover:bg-white disabled:opacity-50"
                >
                  {resetBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">Reset Demo</span>
                </button>
              </SafeTooltip>
            )}

            <SafeTooltip content="Need help? Contact support">
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Need Help"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-black/15 bg-white text-[#555854] hover:bg-[#f7f7f3] hover:text-[#08261e]"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
            </SafeTooltip>

            <SafeTooltip content="Profile, Password & Accessibility">
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                aria-label="Open Profile & Settings"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-black/15 bg-white text-[#08261e] hover:bg-[#f7f7f3]"
              >
                <UserCircle2 className="h-4 w-4" />
              </button>
            </SafeTooltip>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {children}
        </main>
      </div>

      {!onOpenCopilot && copilotOpen && (
        <WorkspaceAssistantDrawer
          open={copilotOpen}
          onClose={() => setCopilotOpen(false)}
          role={user.role}
          onActionCompleted={() => {
            onClockUpdated?.();
            router.refresh();
          }}
        />
      )}

      <ProfileSettingsDrawer open={profileOpen} onClose={() => setProfileOpen(false)} />
      <HelpSupportModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        defaultName={user.name}
        defaultEmail={user.email}
      />
    </div>
  );
}
