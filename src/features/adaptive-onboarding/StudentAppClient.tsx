'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Award,
  Briefcase,
  Calendar,
  Compass,
  Flame,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  RotateCcw,
  Shield,
  Sparkles,
  UserCog,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { canJoinMeetLink } from '@/core/escalation';
import { OrgMark } from '@/components/icons/BrandIcons';
import { CopyPill } from '@/components/ui/CopyPill';
import { HelpSupportModal } from '@/components/ui/HelpSupportModal';
import { PhysicalPlaque } from '@/components/ui/PhysicalPlaque';
import { ProfileSettingsDrawer } from '@/components/ui/ProfileSettingsDrawer';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { WorkspaceAssistantDrawer } from '@/features/assistant/WorkspaceAssistantDrawer';
import { OTHER_ANSWER_PREFIX, SKIP_ANSWER_SENTINEL, type DagEvaluationResult, type QuestionNode } from '@/core/dag-rules';
import type { StudentStage } from '@/core/state-machine';
import { SAFE_PROSE_WHITELIST } from '@/core/validators';
import type { PlaqueNoticeConfig, ResourceCardConfig } from '@/db/config-repo';
import { apiFetchJson } from '@/lib/api-client';
import { getStageMeta, getStudentRank, ORG_NAME } from '@/lib/brand';
import { StudentBusinessAndPeersCard, type StudentBusinessInitiative } from './StudentBusinessAndPeersCard';
import { StudentDailyHubPanel } from './StudentDailyHubPanel';
import { StudentMentorSessionsCard, type StudentMentorSessionItem } from './StudentMentorSessionsCard';
import { StudentOnboardingCard } from './StudentOnboardingCard';

export interface StudentOnboardingStatePayload {
  virtualNowIso?: string;
  student: {
    id: string;
    publicCode?: string;
    studentName: string;
    currentStage: StudentStage;
    treeVersionPinned: number;
    buyerRole?: string;
    streakDays: number;
    streakFreezes: number;
    joinDateKey?: string;
    todayDateKey?: string;
    yesterdayDateKey?: string;
    todayStatus?: string;
    freezeActiveToday?: boolean;
    croName?: string | null;
    croCode?: string | null;
  };
  linkedParent?: {
    name: string;
    parentCode: string | null;
    phone: string;
    email: string;
    pendingChange: { id: string; proposedParentName: string; proposedParentEmail: string; status: string } | null;
  } | null;
  yesterdayStudyLog?: { studyMinutes?: number; healthActivity?: string; subjects?: string; reflectionNote?: string } | null;
  answers: Record<string, unknown>;
  dag: DagEvaluationResult;
  engagementLogs: Array<{ id: string; log_type: string; log_date: string; status: string; payload: unknown }>;
  mentorSessions?: StudentMentorSessionItem[];
  initiatives?: StudentBusinessInitiative[];
  businessInitiative?: StudentBusinessInitiative | null;
  alerts?: Array<{ id: string; kind: 'log' | 'session' | 'approval' | 'nudge'; title: string; detail: string; href: string }>;
  plaqueNotice?: PlaqueNoticeConfig | null;
  resources?: ResourceCardConfig[];
  visibilityContract: { sharedWithParentAndCro: string[]; privateToYou: string[] };
}

type StudentTabKey = 'overview' | 'onboarding' | 'ventures' | 'sessions';

function getIstHourFromIso(iso: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
  return Number.isFinite(h) ? h % 24 : 12;
}

export function StudentAppClient({
  user,
  initialState,
  adminStudentList,
}: {
  user: { id: string; role: 'STUDENT' | 'ADMIN'; name: string; email: string };
  initialState: StudentOnboardingStatePayload;
  adminStudentList?: Array<{ id: string; student_name: string; current_stage: string }>;
}) {
  const router = useRouter();
  const [state, setState] = useState(initialState);
  const isOnboarded = state.student.currentStage === 'ADAPTIVE_ONBOARDED' || state.student.currentStage === 'ACTIVE_ENGAGED';
  const [activeTab, setActiveTab] = useState<StudentTabKey>(() => (isOnboarded ? 'overview' : 'onboarding'));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(initialState.dag.nextNode?.id ?? null);
  const [draftText, setDraftText] = useState<string>(() => {
    const nn = initialState.dag.nextNode;
    return nn?.type === 'short_text' && typeof initialState.answers[nn.id] === 'string' ? (initialState.answers[nn.id] as string) : '';
  });
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherDraft, setOtherDraft] = useState('');
  const [optimisticValue, setOptimisticValue] = useState<unknown>(undefined);
  const [saving, setSaving] = useState(false);

  const todayDateKey = state.student.todayDateKey ?? '2026-12-15';
  const joinDateKey = state.student.joinDateKey ?? todayDateKey;
  const virtualNowIso = state.virtualNowIso ?? `${todayDateKey}T12:00:00+05:30`;
  const virtualNow = useMemo(() => new Date(virtualNowIso), [virtualNowIso]);

  const [selectedLogDate, setSelectedLogDate] = useState(todayDateKey);
  const [studyMinutes, setStudyMinutes] = useState(45);
  const [subjects, setSubjects] = useState('');
  const [healthActivity, setHealthActivity] = useState('30m Walk or Run');
  const [reflectionNote, setReflectionNote] = useState('');
  const [logBusy, setLogBusy] = useState(false);

  const selectedDateExistingLog = useMemo(
    () => state.engagementLogs.find((l) => l.log_type === 'study_health' && l.log_date === selectedLogDate && l.status === 'submitted'),
    [state.engagementLogs, selectedLogDate]
  );

  useEffect(() => {
    if (selectedDateExistingLog) {
      const p = (selectedDateExistingLog.payload ?? {}) as { studyMinutes?: number; healthActivity?: string; subjects?: string; reflectionNote?: string };
      setStudyMinutes(typeof p.studyMinutes === 'number' ? p.studyMinutes : 45);
      setSubjects(p.subjects ?? '');
      setHealthActivity(p.healthActivity || '30m Walk or Run');
      setReflectionNote(p.reflectionNote ?? '');
    } else {
      setReflectionNote('');
    }
  }, [selectedDateExistingLog]);

  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  const todayStatus = state.student.todayStatus ?? 'pending';
  const freezeActiveToday = Boolean(state.student.freezeActiveToday || todayStatus === 'streak_frozen');
  const visibleNodes = state.dag.visiblePath;
  const activeNode = focusedNodeId ? visibleNodes.find((n) => n.id === focusedNodeId) ?? state.dag.nextNode : state.dag.nextNode;
  const activeQuestionIndex = activeNode ? Math.max(0, visibleNodes.findIndex((n) => n.id === activeNode.id)) : 0;
  const istHour = useMemo(() => getIstHourFromIso(virtualNowIso), [virtualNowIso]);

  const consistencyPoints = useMemo(
    () =>
      state.engagementLogs
        .filter((l) => l.log_type === 'study_health')
        .map((l) => ({ logDate: l.log_date, status: l.status, studyMinutes: Number(((l.payload ?? {}) as { studyMinutes?: number }).studyMinutes ?? 0) })),
    [state.engagementLogs]
  );

  const initiativesList = useMemo(
    () => (state.initiatives && state.initiatives.length > 0 ? state.initiatives : state.businessInitiative ? [state.businessInitiative] : []),
    [state.initiatives, state.businessInitiative]
  );
  const activeVenturesCount = useMemo(() => initiativesList.filter((i) => i.status === 'active').length, [initiativesList]);
  const completedVenturesCount = useMemo(() => initiativesList.filter((i) => i.status === 'completed').length, [initiativesList]);
  const studentRank = useMemo(
    () => getStudentRank(state.student.streakDays, consistencyPoints.filter((p) => p.status === 'submitted').length, completedVenturesCount),
    [state.student.streakDays, consistencyPoints, completedVenturesCount]
  );

  const nextMentorSession = useMemo(() => {
    const active = (state.mentorSessions ?? []).filter((m) => m.status === 'scheduled' || m.status === 'rescheduled');
    return active[0] ?? (state.mentorSessions ?? [])[0] ?? null;
  }, [state.mentorSessions]);
  const nextMeetGate = nextMentorSession ? canJoinMeetLink(new Date(nextMentorSession.scheduledAt), virtualNow) : null;

  function selectNodeToEdit(node: QuestionNode) {
    setFocusedNodeId(node.id);
    setOptimisticValue(undefined);
    const existing = state.answers[node.id];
    if (node.type === 'short_text') {
      setDraftText(typeof existing === 'string' && existing !== SKIP_ANSWER_SENTINEL ? existing : '');
      setOtherOpen(false);
      setOtherDraft('');
    } else if (typeof existing === 'string' && existing.startsWith(OTHER_ANSWER_PREFIX)) {
      setOtherOpen(true);
      setOtherDraft(existing.slice(OTHER_ANSWER_PREFIX.length));
    } else {
      setOtherOpen(false);
      setOtherDraft('');
    }
  }

  async function submitAnswer(node: QuestionNode, value: string | boolean | number) {
    if (saving) return;
    if (node.type === 'short_text' && value !== SKIP_ANSWER_SENTINEL) {
      const str = String(value).trim();
      if (!SAFE_PROSE_WHITELIST.test(str)) return void toast.error("Please use only letters, numbers, and standard punctuation (. , () ' ! ? / -)");
      if (node.minLength && str.length < node.minLength) return void toast.error(`Please enter at least ${node.minLength} characters before continuing`);
    }
    setSaving(true);
    setOptimisticValue(value);
    const res = await apiFetchJson<{ student: { currentStage: StudentStage }; answers: Record<string, unknown>; dag: DagEvaluationResult; prunedNodeIds?: string[]; completedNow?: boolean }>(
      '/api/app/onboarding',
      { body: { studentId: user.role === 'ADMIN' ? state.student.id : undefined, nodeId: node.id, value } }
    );
    setSaving(false);
    setOptimisticValue(undefined);
    if (!res.ok || !res.data) return void toast.error(res.errorMessage || 'Could not save answer');

    const patch = res.data;
    setState((prev) => ({ ...prev, student: { ...prev.student, currentStage: patch.student.currentStage }, answers: patch.answers, dag: patch.dag }));
    setOtherOpen(false);
    setOtherDraft('');
    setFocusedNodeId(patch.dag.nextNode?.id ?? null);
    const nn = patch.dag.nextNode;
    setDraftText(nn?.type === 'short_text' && typeof patch.answers[nn.id] === 'string' && patch.answers[nn.id] !== SKIP_ANSWER_SENTINEL ? (patch.answers[nn.id] as string) : '');
    if (patch.prunedNodeIds?.length) toast.info(`Branch updated: adjusted ${patch.prunedNodeIds.length} follow-up question(s)`);
    if (patch.completedNow) {
      toast.success('Setup complete! Welcome to your zero-scroll builder hub.');
      setActiveTab('overview');
    }
  }

  function loadFromYesterday() {
    const prev = state.yesterdayStudyLog;
    if (!prev) return void toast.info('No check-in found from yesterday yet.');
    if (typeof prev.studyMinutes === 'number' && prev.studyMinutes >= 5) setStudyMinutes(prev.studyMinutes);
    if (prev.subjects) setSubjects(prev.subjects);
    if (prev.healthActivity) setHealthActivity(prev.healthActivity);
    if (prev.reflectionNote) setReflectionNote(prev.reflectionNote);
    toast.success("Loaded yesterday's focus block.");
  }

  async function submitDailyLog(e: React.FormEvent) {
    e.preventDefault();
    if (logBusy) return;
    if (!SAFE_PROSE_WHITELIST.test(healthActivity.trim()) || !SAFE_PROSE_WHITELIST.test(reflectionNote.trim()) || !SAFE_PROSE_WHITELIST.test(subjects.trim())) {
      return void toast.error("Please use letters, numbers, spaces, and standard punctuation (. , () ' ! ? / -)");
    }
    setLogBusy(true);
    const res = await apiFetchJson<StudentOnboardingStatePayload>('/api/app/engagement', {
      body: {
        action: 'daily_log',
        studentId: user.role === 'ADMIN' ? state.student.id : undefined,
        studyMinutes,
        subjects: subjects.trim() || undefined,
        healthActivity: healthActivity.trim(),
        targetDate: selectedLogDate,
        reflectionNote: reflectionNote.trim() || undefined,
      },
    });
    setLogBusy(false);
    if (!res.ok || !res.data) return void toast.error(res.errorMessage || 'Could not save check-in');
    setState(res.data);
    toast.success(selectedDateExistingLog ? `Updated check-in for ${selectedLogDate}.` : `Daily check-in recorded for ${selectedLogDate}!`);
  }

  async function applyStreakFreeze() {
    if (logBusy) return;
    setLogBusy(true);
    const res = await apiFetchJson<StudentOnboardingStatePayload>('/api/app/engagement', {
      body: { action: 'use_freeze', studentId: user.role === 'ADMIN' ? state.student.id : undefined },
    });
    setLogBusy(false);
    if (!res.ok || !res.data) return void toast.error(res.errorMessage || 'Could not apply Streak Freeze');
    setState(res.data);
    toast.success('Streak Freeze activated for today.');
  }

  async function handleResetDemoStudent() {
    if (resetBusy) return;
    setResetBusy(true);
    const res = await apiFetchJson<StudentOnboardingStatePayload>('/api/app/demo-reset', {
      body: { studentId: user.role === 'ADMIN' ? state.student.id : undefined },
    });
    setResetBusy(false);
    if (!res.ok || !res.data) return void toast.error(res.errorMessage || 'Could not reset demo account');
    setState(res.data);
    setSelectedLogDate(res.data.student.todayDateKey ?? todayDateKey);
    toast.success('Demo student workspace restored to baseline.');
  }

  const navItems: Array<{ key: StudentTabKey; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }> = [
    { key: 'overview', label: 'Daily Hub', icon: LayoutDashboard },
    { key: 'onboarding', label: 'Personalize', icon: Compass, badge: `${state.dag.progressPercent}%` },
    { key: 'ventures', label: 'Ventures', icon: Briefcase, badge: `${activeVenturesCount}/5` },
    { key: 'sessions', label: '1:1 Mentor', icon: Calendar, badge: String((state.mentorSessions ?? []).filter((m) => m.status === 'scheduled' || m.status === 'rescheduled').length) },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7f3] text-[#0c0c0c] lg:h-screen lg:flex-row lg:overflow-hidden">
      <Toaster position="bottom-right" toastOptions={{ style: { background: '#ffffff', color: '#0c0c0c', border: '1px solid rgba(12, 12, 12, 0.12)', borderLeft: '4px solid #08261e' } }} />

      <aside className={`fixed inset-y-0 left-0 z-40 flex w-56 shrink-0 flex-col justify-between bg-[#08261e] px-3 py-3 text-[#f7f7f3] transition-transform lg:static lg:translate-x-0 ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <OrgMark className="h-7 w-7" />
              <div>
                <p className="text-xs font-semibold tracking-tight text-white">{ORG_NAME} Portal</p>
                <p className="text-[10px] text-[#eabf36]">{studentRank.tier} · {studentRank.title}</p>
              </div>
            </div>
            <button type="button" onClick={() => setMobileNavOpen(false)} className="rounded p-1 text-white/70 hover:bg-white/10 lg:hidden" aria-label="Close navigation">
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button key={item.key} type="button" onClick={() => { setActiveTab(item.key); setMobileNavOpen(false); }} className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${isActive ? 'bg-[#eabf36] font-semibold text-[#002c45]' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                  <span className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0" />{item.label}</span>
                  {item.badge && <span className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${isActive ? 'bg-[#08261e] text-[#eabf36]' : 'bg-white/15 text-white'}`}>{item.badge}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 border-t border-white/10 pt-3">
          <SafeTooltip content={studentRank.nextHint}>
            <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-1 text-[#eabf36]">
                <span className="inline-flex items-center gap-1 font-semibold"><Award className="h-3.5 w-3.5" />{studentRank.title}</span>
                <span className="font-mono text-[10px] text-white/75">{studentRank.tier}</span>
              </div>
              <p className="mt-0.5 truncate font-medium text-white">{state.student.studentName}</p>
            </div>
          </SafeTooltip>
          <button type="button" onClick={() => setProfileOpen(true)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/10 hover:text-white">
            <UserCog className="h-3.5 w-3.5" /> Profile &amp; Accessibility
          </button>
          <button type="button" onClick={async () => { await fetch('/api/auth/logout', { method: 'POST' }); window.location.assign('/login'); }} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/10 hover:text-white">
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col lg:h-screen lg:overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-black/10 bg-white px-4">
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => setMobileNavOpen(true)} className="rounded-lg border border-black/15 p-1 text-[#08261e] lg:hidden" aria-label="Open menu"><Menu className="h-4 w-4" /></button>
            <span className="text-sm font-semibold text-[#0c0c0c]">{state.student.studentName}</span>
            {state.student.publicCode && <CopyPill value={state.student.publicCode} label={`#${state.student.publicCode}`} />}
            <SafeTooltip content={studentRank.nextHint}>
              <span className="hidden items-center gap-1 rounded-full border border-[#08261e]/20 bg-[#08261e]/8 px-2 py-0.5 text-[11px] font-semibold text-[#08261e] sm:inline-flex">
                <Award className="h-3 w-3 text-[#d4af37]" />{studentRank.title}
              </span>
            </SafeTooltip>
          </div>
          <div className="flex items-center gap-1.5">
            <SafeTooltip content="Current daily check-in streak"><span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-950"><Flame className="h-3.5 w-3.5 text-amber-600" />{state.student.streakDays}d</span></SafeTooltip>
            <SafeTooltip content="Streak Freeze protects your streak on an emergency day off"><span className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-[#f7f7f3] px-2.5 py-0.5 font-mono text-xs text-[#08261e]"><Shield className="h-3.5 w-3.5" />{state.student.streakFreezes} freeze</span></SafeTooltip>
            {(user.email === 'rohan.student@org-demo.local' || state.student.studentName === 'Rohan Kapoor') && (
              <SafeTooltip content="Restore Rohan demo student snapshot to baseline">
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => void handleResetDemoStudent()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3] disabled:opacity-50"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${resetBusy ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Reset Demo</span>
                </button>
              </SafeTooltip>
            )}
            <button type="button" onClick={() => setHelpOpen(true)} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"><HelpCircle className="h-3.5 w-3.5" /> Help</button>
            {user.role === 'ADMIN' && <Link href="/" className="inline-flex items-center gap-1 rounded-lg bg-[#08261e] px-2.5 py-1 text-xs font-semibold text-[#eabf36]"><ArrowLeft className="h-3.5 w-3.5" /> Ops</Link>}
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="mx-auto max-w-7xl space-y-3">
            {user.role === 'ADMIN' && adminStudentList && adminStudentList.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-3.5 py-2 text-xs">
                <span className="font-semibold text-[#08261e]">Admin Student Preview</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setActiveTab('onboarding')} className="rounded-lg border border-[#08261e]/25 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-semibold text-[#08261e] hover:bg-white">Inspect Onboarding Tree</button>
                  <select value={state.student.id} onChange={(e) => router.push(`/app?studentId=${encodeURIComponent(e.target.value)}`)} className="rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1 font-medium text-[#0c0c0c] outline-none">
                    {adminStudentList.map((s) => <option key={s.id} value={s.id}>{s.student_name} ({getStageMeta(s.current_stage).label})</option>)}
                  </select>
                </div>
              </div>
            )}

            <PhysicalPlaque notice={state.plaqueNotice} viewerRole="student" />

            {activeTab === 'overview' && (
              <StudentDailyHubPanel
                state={state}
                isOnboarded={isOnboarded}
                activeVenturesCount={activeVenturesCount}
                nextMentorSession={nextMentorSession}
                nextMeetAllowed={Boolean(nextMeetGate?.allowed)}
                todayStatus={todayStatus}
                freezeActiveToday={freezeActiveToday}
                isQuietHoursActiveWindow={istHour >= 8 && istHour < 20}
                joinDateKey={joinDateKey}
                todayDateKey={todayDateKey}
                selectedLogDate={selectedLogDate}
                setSelectedLogDate={setSelectedLogDate}
                selectedDateExistingLog={Boolean(selectedDateExistingLog)}
                studyMinutes={studyMinutes}
                setStudyMinutes={setStudyMinutes}
                subjects={subjects}
                setSubjects={setSubjects}
                healthActivity={healthActivity}
                setHealthActivity={setHealthActivity}
                reflectionNote={reflectionNote}
                setReflectionNote={setReflectionNote}
                logBusy={logBusy}
                consistencyPoints={consistencyPoints}
                onLoadFromYesterday={loadFromYesterday}
                onSubmitDailyLog={submitDailyLog}
                onApplyStreakFreeze={applyStreakFreeze}
                onNavigateTab={setActiveTab}
                onOpenProfile={() => setProfileOpen(true)}
              />
            )}

            {activeTab === 'onboarding' && (
              <StudentOnboardingCard
                visibleNodes={visibleNodes}
                activeNode={activeNode}
                activeQuestionIndex={activeQuestionIndex}
                progressPercent={state.dag.progressPercent}
                answers={state.answers}
                nextNode={state.dag.nextNode}
                draftText={draftText}
                setDraftText={setDraftText}
                otherOpen={otherOpen}
                setOtherOpen={setOtherOpen}
                otherDraft={otherDraft}
                setOtherDraft={setOtherDraft}
                optimisticValue={optimisticValue}
                saving={saving}
                onSelectNode={selectNodeToEdit}
                onSubmitAnswer={submitAnswer}
                onBackToDailyHub={() => setActiveTab('overview')}
              />
            )}

            {activeTab === 'ventures' && (
              <StudentBusinessAndPeersCard
                studentId={state.student.id}
                isAdminPreview={user.role === 'ADMIN'}
                initiatives={initiativesList}
                onInitiativesUpdated={(nextList) =>
                  setState((prev) => ({ ...prev, initiatives: nextList, businessInitiative: nextList.find((i) => i.status === 'active') ?? nextList[0] ?? null }))
                }
              />
            )}

            {activeTab === 'sessions' && (
              <StudentMentorSessionsCard
                studentId={state.student.id}
                isAdminPreview={user.role === 'ADMIN'}
                isOnboarded={isOnboarded}
                todayDateKey={todayDateKey}
                virtualNowIso={virtualNowIso}
                sessions={state.mentorSessions ?? []}
                onStateUpdated={(next) => setState(next as StudentOnboardingStatePayload)}
              />
            )}
          </div>
        </main>
      </div>

      <SafeTooltip content="Ask Workspace Assistant">
        <button type="button" onClick={() => setCopilotOpen(true)} aria-label="Open Workspace Assistant" className="fixed right-4 bottom-4 z-30 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#08261e]/90 px-3.5 py-2 text-xs font-semibold text-[#eabf36] shadow-lg backdrop-blur-md transition hover:scale-105 hover:bg-[#08261e]">
          <Sparkles className="h-3.5 w-3.5" /><span>Assistant</span>
        </button>
      </SafeTooltip>

      <WorkspaceAssistantDrawer open={copilotOpen} onClose={() => setCopilotOpen(false)} role={user.role} />
      <ProfileSettingsDrawer
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        extraSection={
          <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
            <p className="font-semibold text-[#0c0c0c]">Onboarding Preferences</p>
            <p className="mt-0.5 text-[11px] text-[#555854]">Update your track, goals, or weekly study schedule anytime.</p>
            <button type="button" onClick={() => { setProfileOpen(false); setActiveTab('onboarding'); }} className="mt-2 rounded-lg border border-[#08261e]/25 bg-white px-3 py-1.5 font-semibold text-[#08261e] hover:bg-[#08261e]/5">
              Open Personalize Questions
            </button>
          </div>
        }
      />
      <HelpSupportModal open={helpOpen} onClose={() => setHelpOpen(false)} defaultName={user.name} defaultEmail={user.email} />
    </div>
  );
}
