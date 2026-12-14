'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Toaster, toast } from 'sonner';
import {
  ArrowLeft,
  Briefcase,
  CalendarClock,
  Flame,
  HelpCircle,
  KeyRound,
  LogOut,
  Shield,
  Sparkles,
  UserCircle2,
} from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import { HelpSupportModal } from '@/components/ui/HelpSupportModal';
import { PhysicalPlaque } from '@/components/ui/PhysicalPlaque';
import { ProfileSettingsDrawer } from '@/components/ui/ProfileSettingsDrawer';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { Hour12Selector } from '@/components/ui/TimePicker12h';
import { WorkspaceAssistantDrawer } from '@/features/assistant/WorkspaceAssistantDrawer';
import type { EngineConfigJson } from '@/db/config-repo';
import { apiFetchJson } from '@/lib/api-client';
import {
  COMMON_TIMEZONES,
  formatDateTime12h,
  getRagBadgeClasses,
  getStageMeta,
  ORG_NAME,
} from '@/lib/brand';
import { ParentRightRailPanel } from './ParentRightRailPanel';

const DynamicConsistencyChart = dynamic(
  () =>
    import('@/components/charts/EngagementConsistencyChart').then(
      (m) => m.EngagementConsistencyChart
    ),
  { ssr: false, loading: () => <div className="h-48 animate-pulse rounded-xl bg-[#f7f7f3]" /> }
);

export interface ParentPortalOverviewPayload {
  parent: {
    id: string;
    parent_code?: string | null;
    name: string;
    phone: string;
    email: string;
    timezone: string;
    preferred_channel?: 'whatsapp' | 'sms' | 'email';
    companion_passkey?: string | null;
  } | null;
  children: Array<{
    id: string;
    publicCode: string;
    studentName: string;
    grade: string | null;
    currentStage: string;
    streakDays: number;
    streakFreezes: number;
    croName: string;
    parentTimezone: string;
    quietHoursOverride: { startHour?: number; endHour?: number } | null;
  }>;
  activeChild: {
    id: string;
    publicCode: string;
    studentName: string;
    grade: string | null;
    currentStage: string;
    streakDays: number;
    streakFreezes: number;
    croName: string;
    parentTimezone: string;
    quietHoursOverride: { startHour?: number; endHour?: number } | null;
  } | null;
  guardians: Array<{
    id: string;
    parentId: string;
    parentCode?: string | null;
    name: string;
    phone: string;
    email: string;
    relationship: 'parent' | 'guardian';
    isPrimary: boolean;
  }>;
  businessInitiative?: {
    title: string;
    summary: string;
    currentPhase: string;
    mentorFeedback: string | null;
    achievements: string[];
  } | null;
  engagementLogs: Array<{
    id: string;
    logType: string;
    logDate: string;
    status: string;
    payload: { studyMinutes?: number; healthActivity?: string };
  }>;
  mentorSessions: Array<{
    id: string;
    mentorName: string;
    topic: string;
    scheduledAt: string;
    status: string;
    notes: string | null;
  }>;
  config: EngineConfigJson;
  virtualNowIso: string;
}

export function ParentPortalClient({
  user,
  initialData,
}: {
  user: { id: string; role: 'PARENT' | 'ADMIN'; name: string; email: string };
  initialData: ParentPortalOverviewPayload;
}) {
  const router = useRouter();
  const [data, setData] = useState(initialData);
  const child = data.activeChild;

  const [pName, setPName] = useState(data.parent?.name ?? user.name);
  const [pPhone, setPPhone] = useState(data.parent?.phone ?? '+91');
  const [pTz, setPTz] = useState(child?.parentTimezone ?? 'Asia/Kolkata');
  const [pChannel, setPChannel] = useState<'whatsapp' | 'sms' | 'email'>(
    data.parent?.preferred_channel ?? 'whatsapp'
  );
  const [qhStart, setQhStart] = useState<number | null>(
    child?.quietHoursOverride?.startHour ?? null
  );
  const [qhEnd, setQhEnd] = useState<number | null>(child?.quietHoursOverride?.endHour ?? null);
  const [profileBusy, setProfileBusy] = useState(false);

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  async function switchChild(studentId: string) {
    const res = await apiFetchJson<ParentPortalOverviewPayload>(
      `/api/parent/overview?studentId=${encodeURIComponent(studentId)}`,
      { cache: 'no-store' }
    );
    if (res.ok && res.data) {
      const next = res.data;
      setData(next);
      if (next.activeChild) {
        setPTz(next.activeChild.parentTimezone);
        setQhStart(next.activeChild.quietHoursOverride?.startHour ?? null);
        setQhEnd(next.activeChild.quietHoursOverride?.endHour ?? null);
      }
      router.replace(`/parent?studentId=${encodeURIComponent(studentId)}`, { scroll: false });
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    if (!child || profileBusy) return;
    setProfileBusy(true);
    try {
      const quietHoursOverride =
        qhStart !== null && qhEnd !== null ? { startHour: qhStart, endHour: qhEnd } : null;
      const res = await apiFetchJson<ParentPortalOverviewPayload>('/api/parent/profile', {
        method: 'POST',
        body: {
          studentId: child.id,
          name: pName.trim(),
          phone: pPhone.trim(),
          timezone: pTz,
          preferredChannel: pChannel,
          quietHoursOverride,
        },
      });
      if (!res.ok || !res.data) {
        throw new Error(res.errorMessage || 'Could not update family settings');
      }
      setData(res.data);
      toast.success('Preferences saved cleanly.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleLogout() {
    await apiFetchJson('/api/auth/logout', { method: 'POST' });
    window.location.assign('/login');
  }

  const parentResources = (data.config.resources ?? []).filter(
    (r) => r.audience === 'parent' || r.audience === 'both'
  );
  const stageMeta = child ? getStageMeta(child.currentStage) : null;
  const chartPoints = data.engagementLogs
    .filter((l) => l.logType === 'study_health')
    .map((l) => ({
      logDate: l.logDate,
      status: l.status,
      studyMinutes: Number(l.payload?.studyMinutes ?? 0),
    }));
  const attendedCount = data.mentorSessions.filter((s) => s.status === 'completed').length;
  const missedCount = data.mentorSessions.filter((s) => s.status === 'missed').length;

  return (
    <div className="min-h-screen bg-[#f7f7f3] text-[#0c0c0c]">
      <Toaster position="top-right" richColors />

      <header className="sticky top-0 z-30 border-b border-black/10 bg-[#08261e]">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <OrgMark className="h-7 w-7" />
            <div>
              <p className="text-sm font-semibold tracking-tight text-white">
                {ORG_NAME} Parent Portal
              </p>
              <p className="text-[11px] text-white/75">
                {data.parent?.name ?? user.name}
                {data.parent?.parent_code ? ` · ${data.parent.parent_code}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {data.children.length > 1 && child && (
              <select
                value={child.id}
                onChange={(e) => void switchChild(e.target.value)}
                aria-label="Select student profile"
                className="rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-medium text-white outline-none"
              >
                {data.children.map((c) => (
                  <option key={c.id} value={c.id} className="text-[#0c0c0c]">
                    {c.studentName} (#{c.publicCode})
                  </option>
                ))}
              </select>
            )}

            {user.role === 'ADMIN' && (
              <SafeTooltip content="Back to Admin Console">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/20 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/10"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Ops
                </Link>
              </SafeTooltip>
            )}

            <SafeTooltip content="Need help?">
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Need Help"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
            </SafeTooltip>

            <SafeTooltip content="Profile, Preferences & Accessibility">
              <button
                type="button"
                onClick={() => setProfileDrawerOpen(true)}
                aria-label="Open Profile & Preferences"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
              >
                <UserCircle2 className="h-4 w-4" />
              </button>
            </SafeTooltip>

            <SafeTooltip content="Sign out">
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </SafeTooltip>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6">
        <PhysicalPlaque notice={data.config.plaqueNotice} viewerRole="parent" />

        {!child ? (
          <div className="rounded-2xl border border-black/10 bg-white p-8 text-center">
            <h1 className="text-lg font-semibold">No Enrolled Students Linked Yet</h1>
            <p className="mt-1 text-xs text-[#555854]">
              Once an enrollment or onboarding invite completes, student progress will appear here.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-black/10 bg-[#f7f7f3] px-2 py-0.5 font-mono text-xs font-semibold text-[#08261e]">
                        #{child.publicCode}
                      </span>
                      <h1 className="text-lg font-semibold text-[#0c0c0c]">{child.studentName}</h1>
                      {child.grade && (
                        <span className="text-xs text-[#555854]">· {child.grade}</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#555854]">
                      Dedicated Advisor (CRO):{' '}
                      <span className="font-medium text-[#0c0c0c]">{child.croName}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {data.parent?.companion_passkey && (
                      <SafeTooltip content="Read-only Companion View Passkey">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-[#f7f7f3] px-2 py-1 font-mono text-[10px] font-semibold text-[#08261e]">
                          <KeyRound className="h-3 w-3" /> {data.parent.companion_passkey}
                        </span>
                      </SafeTooltip>
                    )}
                    {stageMeta && (
                      <SafeTooltip content={stageMeta.description}>
                        <span
                          className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-semibold ${getRagBadgeClasses(stageMeta.tone)}`}
                        >
                          {stageMeta.label}
                        </span>
                      </SafeTooltip>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                    <p className="text-[11px] font-medium text-[#555854]">Active Streak</p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-semibold text-[#08261e]">
                      <Flame className="h-4 w-4 text-[#d4af37]" />
                      {child.streakDays}d
                    </p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                    <p className="text-[11px] font-medium text-[#555854]">Streak Freezes</p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-semibold text-[#08261e]">
                      <Shield className="h-4 w-4 text-[#08261e]" />
                      {child.streakFreezes}
                    </p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                    <p className="text-[11px] font-medium text-[#555854]">Sessions Attended</p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-semibold text-[#08261e]">
                      <CalendarClock className="h-4 w-4 text-[#08261e]" />
                      {attendedCount}/{data.mentorSessions.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                    <p className="text-[11px] font-medium text-[#555854]">Missed Sessions</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#0c0c0c]">
                      {missedCount}
                    </p>
                  </div>
                </div>
              </section>

              <section id="consistency" className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0c0c0c]">
                    Study Consistency &amp; Activity
                  </h2>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#555854]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Daily check-in
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#eabf36]" /> Freeze used
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Missed
                    </span>
                  </div>
                </div>
                <DynamicConsistencyChart data={chartPoints} />
              </section>

              {data.businessInitiative && (
                <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
                      <Briefcase className="h-4 w-4 text-[#08261e]" />
                      Real-World Venture Progress
                    </h2>
                    <span className="rounded-md bg-[#08261e]/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#08261e]">
                      {data.businessInitiative.currentPhase}
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-semibold text-[#0c0c0c]">
                    {data.businessInitiative.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#555854]">{data.businessInitiative.summary}</p>
                  {data.businessInitiative.mentorFeedback && (
                    <div className="mt-3 rounded-xl border border-[#08261e]/15 bg-[#f7f7f3] p-3 text-xs">
                      <span className="font-semibold text-[#08261e]">Mentor Feedback: </span>
                      <span className="text-[#0c0c0c]">{data.businessInitiative.mentorFeedback}</span>
                    </div>
                  )}
                </section>
              )}

              <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
                  <CalendarClock className="h-4 w-4 text-[#08261e]" />
                  1:1 Mentor Sessions &amp; Attendance
                </h2>
                {data.mentorSessions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-black/10 bg-[#f7f7f3] p-4 text-xs text-[#555854]">
                    No 1:1 mentor sessions scheduled yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.mentorSessions.map((ms) => (
                      <div
                        key={ms.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-[#0c0c0c]">{ms.topic}</p>
                          <p className="text-[#555854]">
                            Mentor: {ms.mentorName} · {formatDateTime12h(ms.scheduledAt, child.parentTimezone)}
                          </p>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${getRagBadgeClasses(
                            ms.status === 'completed'
                              ? 'green'
                              : ms.status === 'missed'
                                ? 'red'
                                : 'amber'
                          )}`}
                        >
                          {ms.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <ParentRightRailPanel
              studentId={child.id}
              croName={child.croName}
              preferredChannel={pChannel}
              quietStart={qhStart}
              quietEnd={qhEnd}
              timezone={pTz}
              guardians={data.guardians}
              resources={parentResources}
              onOpenProfile={() => setProfileDrawerOpen(true)}
              onOpenHelp={() => setHelpOpen(true)}
              onDataUpdated={setData}
            />
          </div>
        )}
      </main>

      <SafeTooltip content="Open workspace assistant">
        <button
          type="button"
          onClick={() => setAssistantOpen(true)}
          aria-label="Open Workspace Assistant"
          className="fixed right-5 bottom-5 z-40 inline-flex items-center gap-2 rounded-full border border-white/20 bg-[#08261e]/85 px-4 py-2.5 text-xs font-semibold text-[#eabf36] shadow-lg backdrop-blur-md transition hover:scale-105 hover:bg-[#08261e]"
        >
          <Sparkles className="h-4 w-4" />
          <span>Help</span>
        </button>
      </SafeTooltip>

      <WorkspaceAssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        role={user.role}
      />

      <ProfileSettingsDrawer
        open={profileDrawerOpen}
        onClose={() => setProfileDrawerOpen(false)}
        extraSection={
          child ? (
            <form onSubmit={handleSavePreferences} className="space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-4">
              <p className="font-semibold text-[#0c0c0c]">
                Family Quiet Hours &amp; Channel ({child.studentName})
              </p>
              <input
                type="text"
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs"
              />
              <input
                type="tel"
                required
                value={pPhone}
                onChange={(e) => setPPhone(e.target.value)}
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 font-mono text-xs"
              />
              <select
                value={pChannel}
                onChange={(e) => setPChannel(e.target.value as 'whatsapp' | 'sms' | 'email')}
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs"
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
              </select>
              <select
                value={pTz}
                onChange={(e) => setPTz(e.target.value)}
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <Hour12Selector value={qhStart} onChange={setQhStart} allowEmpty emptyLabel="8:00 PM" />
                <Hour12Selector value={qhEnd} onChange={setQhEnd} allowEmpty emptyLabel="8:00 AM" />
              </div>
              <button
                type="submit"
                disabled={profileBusy}
                className="w-full cursor-pointer rounded-lg bg-[#eabf36] py-2 font-semibold text-[#002c45]"
              >
                {profileBusy ? 'Saving...' : 'Save Family Preferences'}
              </button>
            </form>
          ) : null
        }
      />

      <HelpSupportModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        defaultName={data.parent?.name ?? user.name}
        defaultEmail={user.email}
      />
    </div>
  );
}
