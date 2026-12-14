'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronRight,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Toaster } from 'sonner';
import { OrgMark } from '@/components/icons/BrandIcons';
import { MentorSceneIllustration } from '@/components/icons/MentorSceneIllustration';
import { HelpSupportModal } from '@/components/ui/HelpSupportModal';
import { ORG_NAME } from '@/lib/brand';

const TEAM_DEMO_ACCOUNTS = [
  {
    label: 'Ops Admin',
    email: 'admin@org-demo.local',
    pass: 'OrgAdmin!2026',
    desc: 'Pipeline, workflow rules, sandbox & analytics',
  },
  {
    label: 'Advisor #1 (Aarav)',
    email: 'aarav.cro@org-demo.local',
    pass: 'OrgAdvisor!2026',
    desc: 'CRO-001 · Assigned cohort queue',
  },
  {
    label: 'Advisor #2 (Meera)',
    email: 'meera.cro@org-demo.local',
    pass: 'OrgAdvisor!2026',
    desc: 'CRO-002 · Assigned cohort queue',
  },
] as const;

const MEMBER_DEMO_ACCOUNTS = [
  {
    label: 'Student (Rohan)',
    email: 'rohan.student@org-demo.local',
    pass: 'OrgStudent!2026',
    desc: 'Daily check-ins, 1:1 mentor hub & venture roadmap',
  },
  {
    label: 'Parent (Neha)',
    email: 'neha.parent@org-demo.local',
    pass: 'OrgParent!2026',
    desc: 'Multi-child progress & guardian controls',
  },
] as const;

export function LoginClient({ demoMode }: { demoMode: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoExpanded, setDemoExpanded] = useState(false);
  const [openGroup, setOpenGroup] = useState<'team' | 'members' | null>('members');
  const [helpOpen, setHelpOpen] = useState(false);

  async function submitLogin(targetEmail: string, targetPassword: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, password: targetPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      const nextPath = data.user?.mustChangePassword
        ? '/reset-password/change'
        : data.user?.role === 'STUDENT'
          ? '/app'
          : data.user?.role === 'PARENT'
            ? '/parent'
            : '/';
      window.location.assign(nextPath);
    } catch {
      setError('Network error signing in');
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email || !password || loading) return;
    void submitLogin(email, password);
  }

  return (
    <>
      <Toaster position="bottom-right" />
      <main className="grid min-h-screen bg-[#f7f7f3] lg:h-screen lg:grid-cols-12 lg:overflow-hidden">

      {/* Left Stage: Interactive Mentor Scene (unified seamless #f7f7f3 surface, shifted left) */}
      <section className="relative hidden flex-col justify-between overflow-hidden bg-[#f7f7f3] py-6 pl-4 pr-0 lg:col-span-6 lg:flex xl:pl-8">
        <div className="relative z-10 flex items-center gap-2.5 pl-2">
          <OrgMark className="h-8 w-8" />
          <p className="text-sm font-semibold tracking-tight text-[#08261e]">{ORG_NAME}</p>
        </div>

        <div className="relative min-h-0 flex-1 -ml-6">
          <MentorSceneIllustration />
        </div>
      </section>

      {/* Right Sign-In Panel (shifted closer to scene, seamless unified background) */}
      <section className="flex flex-col items-center justify-center overflow-y-auto bg-[#f7f7f3] px-4 py-8 sm:px-6 lg:col-span-6 lg:items-start lg:pl-6 xl:pl-10">
        <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <OrgMark className="h-9 w-9" />
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-[#0c0c0c]">
                  {ORG_NAME} Workspace Sign In
                </h1>
                <p className="mt-0.5 text-[11px] text-[#555854]">
                  Enter credentials sent to your registered email
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-medium text-[#08261e] hover:bg-white"
            >
              <HelpCircle className="h-3.5 w-3.5" /> Need Help?
            </button>
          </div>

          <form onSubmit={handleFormSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Email <span className="text-red-600">*</span>
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="name@example.com"
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#0c0c0c] outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-[#0c0c0c]">
                  Password <span className="text-red-600">*</span>
                </label>
                <Link
                  href="/forgot-password"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#08261e] hover:underline"
                >
                  <KeyRound className="h-3 w-3" />
                  Forgot password?
                </Link>
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="Enter password"
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#0c0c0c] outline-none focus:border-[#08261e]"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#eabf36] px-4 py-2.5 text-sm font-semibold text-[#002c45] transition hover:bg-[#d4af37] disabled:opacity-50"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>

          {demoMode && (
            <div className="mt-6 border-t border-black/10 pt-4">
              <button
                type="button"
                onClick={() => setDemoExpanded((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#08261e]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#08261e]" />
                  <span>Quick Demo Sign-In</span>
                </span>
                {demoExpanded ? (
                  <ChevronDown className="h-4 w-4 text-[#555854]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#555854]" />
                )}
              </button>

              {demoExpanded && (
                <div className="mt-3 space-y-2.5">
                  {/* Group 1: Members */}
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-2.5">
                    <button
                      type="button"
                      onClick={() => setOpenGroup((g) => (g === 'members' ? null : 'members'))}
                      className="flex w-full cursor-pointer items-center justify-between text-[11px] font-semibold text-[#0c0c0c]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-[#08261e]" />
                        <span>Student &amp; Parent Portals</span>
                      </span>
                      {openGroup === 'members' ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {openGroup === 'members' && (
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {MEMBER_DEMO_ACCOUNTS.map((acc) => (
                          <button
                            key={acc.email}
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              setEmail(acc.email);
                              setPassword(acc.pass);
                              void submitLogin(acc.email, acc.pass);
                            }}
                            className="cursor-pointer rounded-lg border border-black/10 bg-white p-2 text-left transition hover:border-[#08261e]/40"
                          >
                            <p className="text-xs font-semibold text-[#08261e]">{acc.label}</p>
                            <p className="mt-0.5 text-[10px] leading-snug text-[#555854]">{acc.desc}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Group 2: Team & Advisors */}
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-2.5">
                    <button
                      type="button"
                      onClick={() => setOpenGroup((g) => (g === 'team' ? null : 'team'))}
                      className="flex w-full cursor-pointer items-center justify-between text-[11px] font-semibold text-[#0c0c0c]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#08261e]" />
                        <span>Ops Team &amp; Advisors (CRO)</span>
                      </span>
                      {openGroup === 'team' ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {openGroup === 'team' && (
                      <div className="mt-2 grid grid-cols-1 gap-1.5">
                        {TEAM_DEMO_ACCOUNTS.map((acc) => (
                          <button
                            key={acc.email}
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              setEmail(acc.email);
                              setPassword(acc.pass);
                              void submitLogin(acc.email, acc.pass);
                            }}
                            className="cursor-pointer rounded-lg border border-black/10 bg-white p-2 text-left transition hover:border-[#08261e]/40"
                          >
                            <p className="text-xs font-semibold text-[#08261e]">{acc.label}</p>
                            <p className="mt-0.5 text-[10px] leading-snug text-[#555854]">{acc.desc}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
      </main>

      <HelpSupportModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
