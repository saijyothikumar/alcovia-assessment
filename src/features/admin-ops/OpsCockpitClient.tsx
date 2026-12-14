'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Clock,
  PauseCircle,
  Plus,
  Search,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { OpsShell, type ShellUser } from '@/components/layout/OpsShell';
import { RowActionsMenu } from '@/components/ui/RowActionsMenu';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import type { EngineConfigJson } from '@/db/config-repo';
import { apiFetchJson } from '@/lib/api-client';
import { formatDateTime12h, getRagBadgeClasses, getStageMeta } from '@/lib/brand';
import { CroCohortDashboard } from './CroCohortDashboard';
import { OpsAlertsPanel } from './OpsAlertsPanel';
import { OpsDrawers, type FixContactTarget } from './OpsDrawers';
import { StudentInspectorDrawer, type StudentDetailPayload } from './StudentInspectorDrawer';

export interface OverviewStudent {
  id: string;
  publicCode?: string;
  studentName: string;
  studentPhone: string | null;
  studentEmail?: string | null;
  enrollmentTier: 'trial' | 'paid';
  currentStage: string;
  stageEnteredAt: string;
  timeInStageMs: number;
  automationPaused: boolean;
  reminderCount: number;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  parentTimezone: string;
  parentQuietHoursOverride?: { startHour?: number; endHour?: number } | null;
  assignedCroId: string;
  croName: string;
  nextScheduledRunAt: string | null;
  nextJobType: string | null;
  openAttentionCount: number;
}

export interface NeedsAttentionItem {
  id: string;
  studentId: string;
  studentName: string;
  parentPhone: string;
  parentEmail: string;
  category: string;
  severity: string;
  summary: string;
  status: string;
  createdAt: string;
}

export interface OpsOverviewData {
  demoMode?: boolean;
  virtualNowIso: string;
  isQuietHoursNow: boolean;
  configVersion: number;
  config: EngineConfigJson;
  croWorkload?: Array<{
    croId: string;
    croCode?: string;
    croName: string;
    croEmail?: string;
    maxCapacity?: number;
    shiftStartHour?: number;
    shiftEndHour?: number;
    totalStudents: number;
    activeCount: number;
    onboardingCount: number;
    attentionCount: number;
  }>;
  archivedStudents?: Array<{
    id: string;
    publicCode: string;
    studentName: string;
    currentStage: string;
    croName: string;
    archivedAt: string;
  }>;
  parentChangeRequests?: Array<{
    id: string;
    studentId: string;
    studentName: string;
    publicCode: string;
    proposedParentName: string;
    proposedParentPhone: string;
    proposedParentEmail: string;
    relationship: string;
    reason: string;
    createdAt: string;
  }>;
  supportTickets?: Array<{
    id: string;
    requesterName: string;
    requesterEmail: string;
    requesterRole: string;
    subject: string;
    message: string;
    status: string;
    createdAt: string;
  }>;
  students: OverviewStudent[];
  needsAttention: NeedsAttentionItem[];
  cros: Array<{ id: string; croCode?: string; name: string; email: string }>;
}

function formatDuration(ms: number): string {
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs < 24) return `${hrs}h ${rem}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function formatIst(iso: string): string {
  return formatDateTime12h(iso, 'Asia/Kolkata', false);
}

const PIPELINE_STAGE_OPTIONS = [
  'TRIGGERED',
  'PARENT_LINK_SENT',
  'ESCALATED_TO_CRO',
  'PARENT_FORM_COMPLETED',
  'APK_LINK_SENT',
  'APP_INSTALLED',
  'FIRST_LOGIN_DONE',
  'ADAPTIVE_ONBOARDED',
  'ACTIVE_ENGAGED',
] as const;

export function OpsCockpitClient({
  user,
  initialOverview,
}: {
  user: ShellUser & { role: 'ADMIN' | 'CRO' };
  initialOverview: OpsOverviewData;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [overview, setOverview] = useState<OpsOverviewData>(initialOverview);
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const [stageFilter, setStageFilter] = useState(searchParams.get('stage') ?? 'ALL');
  const [attentionOnly, setAttentionOnly] = useState(searchParams.get('attention') === 'true');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [selectedCroId, setSelectedCroId] = useState<string | null>(null);
  const [trialOpen, setTrialOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<OverviewStudent | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [fixContactTarget, setFixContactTarget] = useState<FixContactTarget | null>(null);
  const [resolveAlertTarget, setResolveAlertTarget] = useState<NeedsAttentionItem | null>(null);

  async function refreshOverview() {
    const res = await apiFetchJson<OpsOverviewData>('/api/ops/overview', { cache: 'no-store' });
    if (res.ok && res.data) {
      setOverview(res.data);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (searchInput.trim()) params.set('q', searchInput.trim());
      if (stageFilter !== 'ALL') params.set('stage', stageFilter);
      if (attentionOnly) params.set('attention', 'true');
      const qs = params.toString();
      const targetUrl = qs ? `${pathname}?${qs}` : pathname;
      const currentQs = searchParams.toString();
      const currentUrl = currentQs ? `${pathname}?${currentQs}` : pathname;
      if (targetUrl !== currentUrl) {
        window.history.replaceState(null, '', targetUrl);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, stageFilter, attentionOnly, pathname, searchParams]);

  const filteredStudents = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return overview.students.filter((s) => {
      if (selectedCroId && s.assignedCroId !== selectedCroId) return false;
      if (stageFilter !== 'ALL' && s.currentStage !== stageFilter) return false;
      if (attentionOnly && s.openAttentionCount === 0 && s.currentStage !== 'ESCALATED_TO_CRO') {
        return false;
      }
      if (!q) return true;
      return (
        s.studentName.toLowerCase().includes(q) ||
        (s.publicCode ?? '').includes(q) ||
        s.parentName.toLowerCase().includes(q) ||
        s.parentEmail.toLowerCase().includes(q) ||
        s.parentPhone.toLowerCase().includes(q)
      );
    });
  }, [overview.students, searchInput, stageFilter, attentionOnly, selectedCroId]);

  const stageCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of overview.students) {
      map.set(s.currentStage, (map.get(s.currentStage) ?? 0) + 1);
    }
    return map;
  }, [overview.students]);

  async function handleSnoozeAlert(alert: NeedsAttentionItem) {
    const res = await apiFetchJson(`/api/ops/needs-attention/${alert.id}/resolve`, {
      method: 'POST',
      body: { action: 'snooze', snoozeHours: 4, reason: 'Snoozed 4h from Ops Strip' },
    });
    if (!res.ok) {
      toast.error(res.errorMessage ?? 'Failed to snooze alert');
      return;
    }
    await refreshOverview();
    toast('Alert snoozed for 4 hours', {
      duration: 5000,
      action: {
        label: 'Undo',
        onClick: async () => {
          await apiFetchJson(`/api/ops/needs-attention/${alert.id}/resolve`, {
            method: 'POST',
            body: { action: 'reopen', reason: 'Undo snooze action' },
          });
          await refreshOverview();
        },
      },
    });
  }

  async function handleArchiveToggle(studentId: string, studentName: string, archived: boolean) {
    const res = await apiFetchJson(`/api/ops/students/${studentId}/archive`, {
      method: 'POST',
      body: {
        archived,
        reason: archived
          ? 'Moved to recently left list from Ops Cockpit'
          : 'Restored student from Recently Left list',
      },
    });
    if (!res.ok) {
      toast.error(res.errorMessage ?? (archived ? 'Could not archive student' : 'Could not restore student'));
      return;
    }
    toast.success(archived ? `${studentName} moved to Recently Left` : `Restored ${studentName}`);
    await refreshOverview();
  }

  return (
    <OpsShell
      user={user}
      virtualNowIso={overview.virtualNowIso}
      isQuietHoursNow={overview.isQuietHoursNow}
      needsAttentionCount={overview.needsAttention.length}
      demoMode={overview.demoMode ?? true}
      onClockUpdated={refreshOverview}
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-4">
        <CroCohortDashboard
          userRole={user.role}
          workload={overview.croWorkload ?? []}
          selectedCroId={selectedCroId}
          onSelectCro={(id) => setSelectedCroId(id)}
        />

        <OpsAlertsPanel
          parentChangeRequests={overview.parentChangeRequests ?? []}
          supportTickets={overview.supportTickets ?? []}
          needsAttention={overview.needsAttention}
          students={overview.students}
          onSelectStudent={setSelectedStudentId}
          onOpenFixContact={(s) => setFixContactTarget(s)}
          onSnoozeAlert={handleSnoozeAlert}
          onResolveAlert={setResolveAlertTarget}
          onRefresh={refreshOverview}
        />

        {/* Toolbar & URL-Synced Filters */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white px-4 py-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#555854]" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search student, parent, email..."
                className="w-60 rounded-lg border border-black/15 bg-[#f7f7f3] py-1.5 pr-3 pl-8 text-xs text-[#0c0c0c] outline-none focus:border-[#08261e] focus:bg-white"
              />
            </div>

            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              aria-label="Filter by stage"
              className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs text-[#0c0c0c] outline-none focus:border-[#08261e]"
            >
              <option value="ALL">All Stages ({overview.students.length})</option>
              {PIPELINE_STAGE_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {getStageMeta(st).label} ({stageCounts.get(st) ?? 0})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setAttentionOnly((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                attentionOnly
                  ? 'border-[#08261e] bg-[#08261e] text-[#eabf36]'
                  : 'border-black/15 bg-white text-[#555854] hover:text-[#0c0c0c]'
              }`}
            >
              Needs Attention Only
            </button>
          </div>

          <div className="flex items-center gap-2">
            {user.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => setTrialOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-3.5 py-1.5 text-xs font-semibold text-[#002c45] shadow-2xs transition hover:bg-[#d4af37]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Grant Trial</span>
              </button>
            )}
          </div>
        </section>

        {/* Pipeline Table (Internal Scroll) */}
        <section className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-xs">
          <div className="max-h-[calc(100vh-290px)] overflow-auto">
            {filteredStudents.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <UserCheck className="h-8 w-8 text-[#555854]" />
                <p className="mt-2 text-sm font-medium text-[#0c0c0c]">No students match this filter</p>
                <p className="mt-1 text-xs text-[#555854]">
                  Clear search or stage filters, or grant a new trial to start Stage 1.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setStageFilter('ALL');
                    setAttentionOnly(false);
                  }}
                  className="mt-3 rounded-lg border border-black/15 bg-[#f7f7f3] px-3 py-1.5 text-xs font-medium text-[#08261e] hover:bg-white"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-black/10 bg-[#f7f7f3] font-mono text-[11px] uppercase tracking-wider text-[#555854]">
                  <tr>
                    <th className="px-4 py-3">Student &amp; Parent</th>
                    <th className="px-4 py-3">
                      <SafeTooltip content="Customer Relations Officer (Advisor assigned to follow up with this family)">
                        <span className="cursor-help underline decoration-dotted">Advisor (CRO)</span>
                      </SafeTooltip>
                    </th>
                    <th className="px-4 py-3">Current Stage</th>
                    <th className="px-4 py-3">Time in Stage</th>
                    <th className="px-4 py-3">Next Scheduled Action</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {filteredStudents.map((s) => {
                    const isSelected = selectedStudentId === s.id;
                    const stageMeta = getStageMeta(s.currentStage);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedStudentId(s.id)}
                        className={`cursor-pointer transition ${
                          isSelected ? 'bg-[#eabf36]/10' : 'hover:bg-[#f7f7f3]/70'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {s.publicCode && (
                              <span className="rounded border border-black/10 bg-[#f7f7f3] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#08261e]">
                                #{s.publicCode}
                              </span>
                            )}
                            <span className="font-semibold text-[#0c0c0c]">{s.studentName}</span>
                            <span className="rounded bg-[#f7f7f3] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#555854]">
                              {s.enrollmentTier}
                            </span>
                            {s.openAttentionCount > 0 && (
                              <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-800">
                                ! {s.openAttentionCount}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#555854]">
                            {s.parentName} · <span className="font-mono">{s.parentPhone}</span>
                          </p>
                        </td>

                        <td className="px-4 py-3 text-[#0c0c0c]">{s.croName}</td>

                        <td className="px-4 py-3">
                          <SafeTooltip content={stageMeta.description}>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${getRagBadgeClasses(stageMeta.tone)}`}
                            >
                              {stageMeta.label}
                            </span>
                          </SafeTooltip>
                          {s.automationPaused && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 font-mono text-[10px] text-amber-800">
                              <PauseCircle className="h-3 w-3" /> paused
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 font-mono tabular-nums text-[#0c0c0c]">
                          {formatDuration(s.timeInStageMs)}
                          <span className="ml-1.5 text-[10px] text-[#555854]">
                            (rem {s.reminderCount})
                          </span>
                        </td>

                        <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-[#555854]">
                          {s.nextScheduledRunAt ? (
                            <SafeTooltip content={`Queued job: ${s.nextJobType}`}>
                              <span className="inline-flex items-center gap-1 text-[#0c0c0c]">
                                <Clock className="h-3 w-3 text-[#08261e]" />
                                {formatIst(s.nextScheduledRunAt)} IST
                              </span>
                            </SafeTooltip>
                          ) : (
                            <span className="text-[#555854]">None queued</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          <RowActionsMenu
                            studentName={s.studentName}
                            onInspect={() => setSelectedStudentId(s.id)}
                            onFixContact={() => setFixContactTarget(s)}
                            onAssignCro={
                              user.role === 'ADMIN' ? () => setAssignTarget(s) : undefined
                            }
                            onArchive={
                              user.role === 'ADMIN'
                                ? () => void handleArchiveToggle(s.id, s.studentName, true)
                                : undefined
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Collapsible Recently Left / Archived Students */}
        {user.role === 'ADMIN' && (
          <section className="rounded-xl border border-black/10 bg-white px-4 py-3 shadow-xs">
            <button
              type="button"
              onClick={() => setArchivedOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#555854] hover:text-[#0c0c0c]"
            >
              <span>Recently Left Students ({overview.archivedStudents?.length ?? 0})</span>
              {archivedOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {archivedOpen && (
              <div className="mt-3 space-y-2">
                {(overview.archivedStudents?.length ?? 0) === 0 ? (
                  <p className="text-xs text-[#555854]">No recently left or archived students.</p>
                ) : (
                  overview.archivedStudents!.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-mono text-[11px] font-semibold text-[#08261e]">
                          #{a.publicCode}
                        </span>{' '}
                        <span className="font-semibold text-[#0c0c0c]">{a.studentName}</span>{' '}
                        <span className="text-[11px] text-[#555854]">
                          · Advisor {a.croName} · Left {formatIst(a.archivedAt)} IST
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleArchiveToggle(a.id, a.studentName, false)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-black/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#08261e] hover:bg-emerald-50"
                      >
                        <ArchiveRestore className="h-3 w-3" /> Restore
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        )}
      </div>

      <StudentInspectorDrawer
        studentId={selectedStudentId}
        userRole={user.role}
        onClose={() => setSelectedStudentId(null)}
        onOpenFixContact={(st: StudentDetailPayload['student']) => setFixContactTarget(st)}
        onChanged={refreshOverview}
      />

      <OpsDrawers
        cros={overview.cros}
        trialOpen={trialOpen}
        onCloseTrial={() => setTrialOpen(false)}
        onTrialCreated={setSelectedStudentId}
        fixContactTarget={fixContactTarget}
        onCloseFixContact={() => setFixContactTarget(null)}
        assignTarget={assignTarget}
        onCloseAssign={() => setAssignTarget(null)}
        resolveAlertTarget={resolveAlertTarget}
        onCloseResolveAlert={() => setResolveAlertTarget(null)}
        onRefresh={refreshOverview}
      />
    </OpsShell>
  );
}
