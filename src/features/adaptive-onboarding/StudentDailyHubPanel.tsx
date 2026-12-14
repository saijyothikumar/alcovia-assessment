'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bell,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronUp,
  CopyCheck,
  ExternalLink,
  Eye,
  Shield,
  UserCheck,
  Video,
} from 'lucide-react';
import type { StudentOnboardingStatePayload } from './StudentAppClient';
import { PeerShowcaseShelf } from './StudentBusinessAndPeersCard';
import type { StudentMentorSessionItem } from './StudentMentorSessionsCard';
import { StudentPrivateReflectionsCard } from './StudentPrivateReflectionsCard';
import { formatDateTime12h } from '@/lib/brand';

const DynamicConsistencyChart = dynamic(
  () => import('@/components/charts/EngagementConsistencyChart').then((m) => m.EngagementConsistencyChart),
  { ssr: false, loading: () => <div className="h-36 animate-pulse rounded-xl border border-black/10 bg-[#f7f7f3]" /> }
);

const STUDY_PRESETS = [{ minutes: 25, label: '25m' }, { minutes: 45, label: '45m' }, { minutes: 90, label: '90m' }];
const HEALTH_PRESETS = ['30m Walk or Run', '15m Mobility / Stretch', 'Sports Practice', 'Bodyweight / Gym'];

function isSundayDateKey(dateKey: string): boolean {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return false;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

export function StudentDailyHubPanel({
  state,
  isOnboarded,
  activeVenturesCount,
  nextMentorSession,
  nextMeetAllowed,
  todayStatus,
  freezeActiveToday,
  isQuietHoursActiveWindow,
  joinDateKey,
  todayDateKey,
  selectedLogDate,
  setSelectedLogDate,
  selectedDateExistingLog,
  studyMinutes,
  setStudyMinutes,
  subjects,
  setSubjects,
  healthActivity,
  setHealthActivity,
  reflectionNote,
  setReflectionNote,
  logBusy,
  consistencyPoints,
  onLoadFromYesterday,
  onSubmitDailyLog,
  onApplyStreakFreeze,
  onNavigateTab,
  onOpenProfile,
}: {
  state: StudentOnboardingStatePayload;
  isOnboarded: boolean;
  activeVenturesCount: number;
  nextMentorSession: StudentMentorSessionItem | null;
  nextMeetAllowed: boolean;
  todayStatus: string;
  freezeActiveToday: boolean;
  isQuietHoursActiveWindow: boolean;
  joinDateKey: string;
  todayDateKey: string;
  selectedLogDate: string;
  setSelectedLogDate: (v: string) => void;
  selectedDateExistingLog: boolean;
  studyMinutes: number;
  setStudyMinutes: (v: number) => void;
  subjects: string;
  setSubjects: (v: string) => void;
  healthActivity: string;
  setHealthActivity: (v: string) => void;
  reflectionNote: string;
  setReflectionNote: (v: string) => void;
  logBusy: boolean;
  consistencyPoints: Array<{ logDate: string; status: string; studyMinutes: number }>;
  onLoadFromYesterday: () => void;
  onSubmitDailyLog: (e: React.FormEvent) => Promise<void>;
  onApplyStreakFreeze: () => Promise<void>;
  onNavigateTab: (tab: 'onboarding' | 'ventures' | 'sessions') => void;
  onOpenProfile: () => void;
}) {
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(true);
  const [discoveryTab, setDiscoveryTab] = useState<'reads' | 'peers'>('reads');

  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-8">
        {activeVenturesCount === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            <span className="font-medium">No live venture project started yet — launch your first project to track tasks &amp; progress.</span>
            <button type="button" onClick={() => onNavigateTab('ventures')} className="cursor-pointer rounded-lg bg-[#08261e] px-3 py-1 text-[11px] font-semibold text-[#eabf36]">
              Start a Project
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-4 py-2.5 text-xs shadow-xs">
          <div className="flex items-center gap-2.5">
            <Calendar className="h-4 w-4 shrink-0 text-[#08261e]" />
            {nextMentorSession ? (
              <div>
                <span className="font-semibold text-[#0c0c0c]">1:1 Sync: {nextMentorSession.topic}</span>
                <span className="ml-2 text-[#555854]">
                  {nextMentorSession.mentorName} · {formatDateTime12h(nextMentorSession.scheduledAt, 'Asia/Kolkata')}
                </span>
              </div>
            ) : (
              <span className="text-[#555854]">No 1:1 mentor session scheduled yet.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {nextMentorSession?.meetUrl && nextMeetAllowed && (
              <a href={nextMentorSession.meetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-[#08261e] px-2.5 py-1 text-[11px] font-semibold text-[#eabf36]">
                <Video className="h-3 w-3" /> Join Call
              </a>
            )}
            <button type="button" onClick={() => onNavigateTab('sessions')} className="cursor-pointer rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-semibold text-[#08261e] hover:bg-white">
              Manage 1:1 Sessions
            </button>
          </div>
        </div>

        <section id="daily-log" className="rounded-2xl border border-black/10 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-[#0c0c0c]">
                {selectedDateExistingLog ? `Edit Check-In (${selectedLogDate})` : 'Daily Study & Health Check-In'}
              </h1>
              {isQuietHoursActiveWindow && todayStatus === 'pending' && isOnboarded && (
                <span className="rounded-full bg-[#eabf36]/30 px-2 py-0.5 text-[10px] font-semibold text-[#002c45]">Log before 8 PM IST</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {state.yesterdayStudyLog && !selectedDateExistingLog && (
                <button type="button" onClick={onLoadFromYesterday} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#08261e]/20 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-semibold text-[#08261e] hover:bg-white">
                  <CopyCheck className="h-3 w-3" /> Load yesterday
                </button>
              )}
              <span className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${todayStatus === 'submitted' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : freezeActiveToday ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-black/10 bg-[#f7f7f3] text-[#555854]'}`}>
                {todayStatus === 'submitted' ? 'Completed Today' : freezeActiveToday ? 'Freeze Active Today' : 'Due Today'}
              </span>
            </div>
          </div>

          {freezeActiveToday && (
            <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
              <Shield className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>Streak Freeze active today — your streak is protected. Submitting a focus block refunds your freeze automatically.</span>
            </div>
          )}

          {isOnboarded ? (
            <div className="mt-3 grid gap-4 border-t border-black/10 pt-3 md:grid-cols-2">
              <form onSubmit={onSubmitDailyLog} className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <input type="date" min={joinDateKey} max={todayDateKey} value={selectedLogDate} onChange={(e) => setSelectedLogDate(e.target.value)} aria-label="Check-in date" className="rounded-lg border border-black/15 bg-[#f7f7f3] px-2 py-1 text-xs outline-none focus:border-[#08261e]" />
                    {isSundayDateKey(selectedLogDate) && <span className="text-[10px] text-[#555854]">Sunday (Optional)</span>}
                  </div>
                  <div className="flex gap-1">
                    {STUDY_PRESETS.map((p) => (
                      <button key={p.minutes} type="button" onClick={() => setStudyMinutes(p.minutes)} className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${studyMinutes === p.minutes ? 'border-[#08261e] bg-[#08261e] text-white' : 'border-black/10 bg-[#f7f7f3] text-[#0c0c0c]'}`}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <input type="number" min={5} max={720} required value={studyMinutes} onChange={(e) => setStudyMinutes(Number(e.target.value))} aria-label="Study minutes" className="rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]" />
                  <input type="text" maxLength={120} value={subjects} onChange={(e) => setSubjects(e.target.value)} placeholder="Subject or venture..." aria-label="Subjects focus" className="col-span-2 rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]" />
                </div>

                <div>
                  <div className="flex flex-wrap gap-1">
                    {HEALTH_PRESETS.map((habit) => (
                      <button key={habit} type="button" onClick={() => setHealthActivity(habit)} className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${healthActivity === habit ? 'border-[#08261e] bg-[#08261e] text-white' : 'border-black/10 bg-[#f7f7f3] text-[#0c0c0c]'}`}>
                        {habit}
                      </button>
                    ))}
                  </div>
                  <input type="text" required minLength={2} maxLength={80} value={healthActivity} onChange={(e) => setHealthActivity(e.target.value)} aria-label="Health habit" className="mt-1.5 w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]" />
                </div>

                <input type="text" maxLength={240} value={reflectionNote} onChange={(e) => setReflectionNote(e.target.value)} placeholder="Private reflection (locked & hidden from Parent/CRO)..." className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]" />

                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" disabled={logBusy} className="rounded-lg bg-[#eabf36] px-3.5 py-1.5 text-xs font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50">
                    {logBusy ? 'Saving...' : selectedDateExistingLog ? `Save Edits (${selectedLogDate})` : 'Submit Check-In'}
                  </button>
                  {state.student.streakFreezes > 0 && todayStatus !== 'submitted' && !freezeActiveToday && state.student.streakDays > 0 && (
                    <button type="button" disabled={logBusy} onClick={() => void onApplyStreakFreeze()} className="inline-flex items-center gap-1 rounded-lg border border-[#08261e]/25 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#08261e]">
                      <Shield className="h-3.5 w-3.5" /> Freeze ({state.student.streakFreezes})
                    </button>
                  )}
                </div>
              </form>

              <div className="flex flex-col justify-between gap-2.5">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#555854]">
                    <span className="font-semibold uppercase tracking-wider">10-Day Consistency</span>
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-[#08261e]" /> Logged</span>
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-[#eabf36]" /> Freeze</span>
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-[#dc2626]" /> Missed</span>
                    </div>
                  </div>
                  <DynamicConsistencyChart data={consistencyPoints} />
                </div>
                <StudentPrivateReflectionsCard logs={state.engagementLogs} />
              </div>
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <span>Complete your quick personalization questions to unlock daily logs &amp; ventures.</span>
              <button type="button" onClick={() => onNavigateTab('onboarding')} className="shrink-0 rounded-lg bg-[#08261e] px-3 py-1.5 font-semibold text-[#eabf36]">
                Open Questions
              </button>
            </div>
          )}
        </section>
      </div>

      <aside className="space-y-3 lg:col-span-4">
        {state.alerts && state.alerts.length > 0 && (
          <section className="rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-xs shadow-xs">
            <button type="button" onClick={() => setAlertsExpanded((v) => !v)} className="flex w-full cursor-pointer items-center justify-between font-semibold text-[#0c0c0c]">
              <span className="inline-flex items-center gap-1.5"><Bell className="h-3.5 w-3.5 text-[#08261e]" /> Alerts ({state.alerts.length})</span>
              {alertsExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {alertsExpanded && (
              <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto border-t border-black/10 pt-2">
                {state.alerts.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => {
                      if (al.href.includes('business-venture')) onNavigateTab('ventures');
                      else if (al.href.includes('mentor')) onNavigateTab('sessions');
                    }}
                    className="block w-full rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1.5 text-left hover:bg-white"
                  >
                    <p className="font-semibold text-[#0c0c0c]">{al.title}</p>
                    <p className="text-[10px] text-[#555854]">{al.detail}</p>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-xs shadow-xs">
          <button type="button" onClick={() => setFamilyOpen((v) => !v)} className="flex w-full cursor-pointer items-center justify-between font-semibold text-[#08261e]">
            <span className="inline-flex items-center gap-1.5"><UserCheck className="h-3.5 w-3.5" /> Support &amp; Family Circle</span>
            {familyOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {familyOpen && (
            <div className="mt-2 space-y-1.5 border-t border-black/10 pt-2 text-[11px] text-[#555854]">
              {state.student.croName && <p>Advisor: <strong className="text-[#0c0c0c]">{state.student.croName}</strong>{state.student.croCode ? ` · #${state.student.croCode}` : ''}</p>}
              {state.linkedParent && <p>Parent: <strong className="text-[#0c0c0c]">{state.linkedParent.name}</strong></p>}
              <button type="button" onClick={onOpenProfile} className="font-semibold text-[#08261e] underline">Request Parent Update in Profile</button>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-xs shadow-xs">
          <button type="button" onClick={() => setPrivacyOpen((v) => !v)} className="flex w-full cursor-pointer items-center justify-between font-semibold text-[#08261e]">
            <span className="inline-flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> Visibility &amp; Privacy</span>
            {privacyOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {privacyOpen && (
            <div className="mt-2 space-y-1.5 border-t border-black/10 pt-2 text-[11px] text-[#555854]">
              <p className="font-semibold text-[#08261e]">Shared with Parent &amp; Advisor</p>
              <ul className="space-y-0.5">{state.visibilityContract.sharedWithParentAndCro.map((i) => <li key={i}>· {i}</li>)}</ul>
              <p className="pt-1 font-semibold text-[#0c0c0c]">Private to You Only</p>
              <ul className="space-y-0.5">{state.visibilityContract.privateToYou.map((i) => <li key={i}>· {i}</li>)}</ul>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-black/10 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => setDiscoveryOpen((v) => !v)} className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#0c0c0c]">
              <BookOpen className="h-3.5 w-3.5 text-[#08261e]" />
              <span>AI Reads &amp; Peers&apos; Work</span>
              {discoveryOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {discoveryOpen && (
              <div className="inline-flex rounded-lg border border-black/10 bg-[#f7f7f3] p-0.5 text-[10px]">
                {(['reads', 'peers'] as const).map((k) => (
                  <button key={k} type="button" onClick={() => setDiscoveryTab(k)} className={`rounded-md px-2 py-0.5 font-semibold ${discoveryTab === k ? 'bg-[#08261e] text-[#eabf36]' : 'text-[#555854]'}`}>
                    {k === 'reads' ? 'AI Reads' : 'Peers'}
                  </button>
                ))}
              </div>
            )}
          </div>
          {discoveryOpen && (
            <div className="mt-2.5 max-h-80 overflow-y-auto pr-1">
              {discoveryTab === 'reads' ? (
                <div className="space-y-2.5">
                  {(state.resources ?? []).map((res) => (
                    <a key={res.id} href={res.href} target="_blank" rel="noopener noreferrer" className="group block overflow-hidden rounded-xl border border-black/10 bg-[#f7f7f3] transition hover:border-[#08261e]/40 hover:bg-white">
                      {res.imageUrl && (
                        <div className="aspect-[16/9] w-full overflow-hidden border-b border-black/5 bg-white">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={res.imageUrl} alt={res.title} loading="lazy" decoding="async" width={640} height={360} className="h-full w-full object-cover" />
                        </div>
                      )}
                      <div className="p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded bg-[#08261e]/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#08261e]">{res.category}</span>
                          <ExternalLink className="h-3 w-3 text-[#555854] group-hover:text-[#08261e]" />
                        </div>
                        <h3 className="mt-1 text-xs font-semibold text-[#0c0c0c] group-hover:text-[#08261e]">{res.title}</h3>
                        <p className="mt-0.5 text-[11px] text-[#555854]">{res.description}</p>
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <PeerShowcaseShelf />
              )}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
