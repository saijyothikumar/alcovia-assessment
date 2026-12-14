'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { MailMark, WhatsAppMark } from '@/components/icons/BrandIcons';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CopyPill } from '@/components/ui/CopyPill';
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer';
import { apiFetchJson } from '@/lib/api-client';

export interface StudentDetailPayload {
  student: {
    id: string;
    publicCode?: string;
    studentName: string;
    studentPhone: string | null;
    studentEmail?: string | null;
    grade: string | null;
    enrollmentTier: 'trial' | 'paid';
    paymentId: string | null;
    currentStage: string;
    stageEnteredAt: string;
    automationPaused: boolean;
    reminderCount: number;
    treeVersionPinned: number;
    streakDays: number;
    streakFreezes: number;
    apkClickedAt: string | null;
    appInstalledAt: string | null;
    firstLoginAt: string | null;
    deviceId: string | null;
    croName: string;
    parentName: string;
    parentPhone: string;
    parentEmail: string;
    parentTimezone: string;
    parentQuietHoursOverride?: { startHour?: number; endHour?: number } | null;
  };
  transitions: Array<{
    id: string;
    from_stage: string | null;
    to_stage: string;
    trigger_source: string;
    actor_id: string;
    reason: string;
    occurred_at: string;
  }>;
  notifications: Array<{
    id: string;
    recipient_role: string;
    channel: string;
    recipient_address: string;
    status: string;
    subject_or_preview: string;
    body: string;
    error_code: string | null;
    scheduled_for: string;
    sent_at: string | null;
    created_at: string;
  }>;
  engagementLogs: Array<{
    id: string;
    log_type: string;
    log_date: string;
    status: string;
    payload: unknown;
    created_at: string;
  }>;
  attentionItems: Array<{
    id: string;
    category: string;
    severity: string;
    summary: string;
    status: string;
    created_at: string;
    resolved_at: string | null;
  }>;
  outboxJobs: Array<{
    id: string;
    job_type: string;
    expected_stage: string;
    recipient_role: string;
    status: string;
    attempts: number;
    run_at: string;
    last_error: string | null;
  }>;
  answers: Array<{
    nodeId: string;
    questionPrompt?: string;
    treeVersion: number;
    answer: unknown;
    answerLabel?: string;
    isActive: boolean;
    answeredAt: string;
  }>;
  audits: Array<{
    id: string;
    actor_id: string;
    actor_role: string;
    action: string;
    reason: string;
    diff_json: unknown;
    created_at: string;
  }>;
  auditChainValid: boolean;
}

import { formatDateTime12h, formatHour12h, getStageMeta } from '@/lib/brand';

function fmtIst(iso: string): string {
  return formatDateTime12h(iso, 'Asia/Kolkata', false);
}

interface StudentInspectorDrawerProps {
  studentId: string | null;
  userRole: 'ADMIN' | 'CRO';
  onClose: () => void;
  onOpenFixContact: (student: StudentDetailPayload['student']) => void;
  onChanged: () => void;
}

export function StudentInspectorDrawer({
  studentId,
  userRole,
  onClose,
  onOpenFixContact,
  onChanged,
}: StudentInspectorDrawerProps) {
  const [tab, setTab] = useState<'timeline' | 'outbox' | 'overrides' | 'audit'>('timeline');
  const [detail, setDetail] = useState<StudentDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'pause' | 'resume' | 'resend' | null>(null);
  const [sim6Busy, setSim6Busy] = useState(false);
  const [logSeverityFilter, setLogSeverityFilter] = useState<'all' | 'success' | 'warning' | 'error'>('all');
  const [logChannelFilter, setLogChannelFilter] = useState<'all' | 'whatsapp' | 'sms' | 'email'>('all');
  const [logSearch, setLogSearch] = useState('');

  async function loadDetail(id: string) {
    setLoading(true);
    try {
      const res = await apiFetchJson<StudentDetailPayload>(`/api/ops/students/${id}`, {
        cache: 'no-store',
      });
      if (!res.ok || !res.data) throw new Error(res.errorMessage || 'Failed to load student');
      setDetail(res.data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load student');
      onClose();
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!studentId) {
      setDetail(null);
      return;
    }
    setTab('timeline');
    setLogSeverityFilter('all');
    setLogChannelFilter('all');
    setLogSearch('');
    void loadDetail(studentId);
  }, [studentId]);

  async function runOverride(reason: string) {
    if (!detail || !confirmKind) return;
    if (confirmKind === 'pause' || confirmKind === 'resume') {
      const res = await apiFetchJson(`/api/ops/students/${detail.student.id}/pause`, {
        method: 'POST',
        body: { paused: confirmKind === 'pause', reason },
      });
      if (!res.ok) throw new Error(res.errorMessage || 'Pause toggle failed');
      toast.success(
        confirmKind === 'pause'
          ? 'Automation paused; queued reminders held'
          : 'Automation resumed; queued reminders rescheduled'
      );
    } else if (confirmKind === 'resend') {
      const res = await apiFetchJson<{ jobType?: string; remainingForStudent24h?: number }>(
        `/api/ops/students/${detail.student.id}/resend`,
        { method: 'POST', body: { reason } }
      );
      if (!res.ok) throw new Error(res.errorMessage || 'Manual resend failed');
      toast.success(
        `Manual resend scheduled (${res.data?.jobType})${
          typeof res.data?.remainingForStudent24h === 'number'
            ? ` · ${res.data.remainingForStudent24h}/3 resends left for student (24h)`
            : ''
        }`
      );
    }
    await loadDetail(detail.student.id);
    onChanged();
  }

  async function triggerStage6Sim(mode: 'daily_log_miss' | 'mentor_session_miss', consecutiveMisses: number) {
    if (!detail || sim6Busy) return;
    setSim6Busy(true);
    try {
      const res = await apiFetchJson<{
        decision: { tone: string };
        enqueuedRecipients: string[];
      }>(`/api/ops/students/${detail.student.id}/simulate-stage6`, {
        method: 'POST',
        body: {
          mode,
          consecutiveMisses,
          reason: `Operator Stage 6 check (${mode} x${consecutiveMisses})`,
        },
      });
      if (!res.ok || !res.data) throw new Error(res.errorMessage || 'Simulation failed');
      toast.success(
        `Stage 6 rule fired (${res.data.decision.tone}) -> ${res.data.enqueuedRecipients.join(', ')}`
      );
      await loadDetail(detail.student.id);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setSim6Busy(false);
    }
  }

  return (
    <>
      <SlideOverDrawer
        open={Boolean(studentId)}
        onClose={onClose}
        title={detail ? detail.student.studentName : 'Loading student...'}
        subtitle={
          detail
            ? `${getStageMeta(detail.student.currentStage).label} · ${detail.student.enrollmentTier.toUpperCase()} · Advisor: ${detail.student.croName}`
            : undefined
        }
        widthClass="max-w-2xl"
        footer={
          detail && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CopyPill
                  value={detail.student.publicCode ?? detail.student.id}
                  label={`Code #${detail.student.publicCode ?? detail.student.id.slice(0, 6)}`}
                />
                <span className="font-mono text-[11px] text-[#555854]">
                  Setup v{detail.student.treeVersionPinned}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenFixContact(detail.student)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  <span>Fix Contact</span>
                </button>
                {userRole === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => setConfirmKind(detail.student.automationPaused ? 'resume' : 'pause')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
                  >
                    {detail.student.automationPaused ? (
                      <>
                        <Play className="h-3.5 w-3.5 text-[#08261e]" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5 text-amber-700" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmKind('resend')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-3 py-1.5 text-xs font-semibold text-[#002c45] hover:bg-[#d4af37]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Manual Resend</span>
                </button>
              </div>
            </div>
          )
        }
      >
        {loading || !detail ? (
          <div className="space-y-3 py-4">
            <div className="h-16 animate-pulse rounded-xl bg-[#f7f7f3]" />
            <div className="h-36 animate-pulse rounded-xl bg-[#f7f7f3]" />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Compact Contact Header */}
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5 text-xs sm:grid-cols-2">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#555854]">Parent</p>
                <p className="font-medium text-[#0c0c0c]">{detail.student.parentName}</p>
                <p className="font-mono text-[11px] text-[#555854]">
                  {detail.student.parentPhone} · {detail.student.parentEmail}
                </p>
              </div>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#555854]">
                  Student &amp; Attribution
                </p>
                <p className="font-mono text-[11px] text-[#0c0c0c]">
                  {detail.student.studentPhone ?? 'No student phone'} · {detail.student.parentTimezone}
                  {detail.student.parentQuietHoursOverride?.startHour !== undefined &&
                  detail.student.parentQuietHoursOverride?.endHour !== undefined
                    ? ` (Quiet ${formatHour12h(detail.student.parentQuietHoursOverride.startHour)} to ${formatHour12h(detail.student.parentQuietHoursOverride.endHour)})`
                    : ''}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-[#555854]">
                  Reminders: {detail.student.reminderCount} · First Login:{' '}
                  {detail.student.firstLoginAt ? fmtIst(detail.student.firstLoginAt) : 'Pending'}
                </p>
              </div>
            </div>

            {(detail.student.currentStage === 'ADAPTIVE_ONBOARDED' ||
              detail.student.currentStage === 'ACTIVE_ENGAGED') && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-[#08261e]">
                  Stage 6 Engagement Ladder Simulator
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={sim6Busy}
                    onClick={() => void triggerStage6Sim('daily_log_miss', 1)}
                    className="rounded-lg border border-black/15 px-2 py-1 text-[11px] hover:bg-[#f7f7f3]"
                  >
                    Miss 1 (Student)
                  </button>
                  <button
                    type="button"
                    disabled={sim6Busy}
                    onClick={() => void triggerStage6Sim('daily_log_miss', 2)}
                    className="rounded-lg border border-black/15 px-2 py-1 text-[11px] hover:bg-[#f7f7f3]"
                  >
                    Miss 2 (+Parent)
                  </button>
                  <button
                    type="button"
                    disabled={sim6Busy}
                    onClick={() => void triggerStage6Sim('daily_log_miss', 3)}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900 hover:bg-amber-100"
                  >
                    Miss 3 (+Advisor)
                  </button>
                  <button
                    type="button"
                    disabled={sim6Busy}
                    onClick={() => void triggerStage6Sim('mentor_session_miss', 1)}
                    className="rounded-lg border border-black/15 px-2 py-1 text-[11px] hover:bg-[#f7f7f3]"
                  >
                    Mentor Miss
                  </button>
                </div>
              </div>
            )}

            {/* Sub-Tabs inside Drawer */}
            <div className="flex gap-1 border-b border-black/10">
              {(
                [
                  ['timeline', 'Timeline'],
                  ['outbox', `Notifications (${detail.notifications.length})`],
                  ['overrides', `Outbox & Answers (${detail.outboxJobs.length})`],
                  ['audit', `Audit (${detail.audits.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
                    tab === key
                      ? 'border-[#08261e] text-[#08261e]'
                      : 'border-transparent text-[#555854] hover:text-[#0c0c0c]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'timeline' && (
              <div className="space-y-2.5">
                {detail.transitions.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-black/10 bg-white p-3"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold text-[#08261e]">
                        {t.from_stage ?? 'START'} → {t.to_stage}
                      </p>
                      <p className="mt-0.5 text-xs text-[#0c0c0c]">{t.reason}</p>
                      <p className="mt-0.5 font-mono text-[10px] text-[#555854]">
                        source: {t.trigger_source}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#555854]">
                      {fmtIst(t.occurred_at)} IST
                    </span>
                  </div>
                ))}
              </div>
            )}

            {tab === 'outbox' && (
              <div className="space-y-3">
                {detail.notifications.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-2.5 text-xs">
                    <div className="inline-flex rounded-lg border border-black/10 bg-white p-0.5">
                      {(
                        [
                          ['all', 'All'],
                          ['success', 'Success'],
                          ['warning', 'Held / Quiet'],
                          ['error', 'Errors'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setLogSeverityFilter(k)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                            logSeverityFilter === k
                              ? 'bg-[#08261e] text-[#eabf36]'
                              : 'text-[#555854] hover:text-[#0c0c0c]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <select
                      aria-label="Filter logs by channel"
                      value={logChannelFilter}
                      onChange={(e) =>
                        setLogChannelFilter(e.target.value as 'all' | 'whatsapp' | 'sms' | 'email')
                      }
                      className="rounded-lg border border-black/15 bg-white px-2 py-1 text-[11px] text-[#0c0c0c]"
                    >
                      <option value="all">All Channels</option>
                      <option value="whatsapp">WhatsApp</option>
                      <option value="sms">SMS</option>
                      <option value="email">Email</option>
                    </select>
                    <input
                      type="search"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Filter text or error..."
                      className="min-w-[140px] flex-1 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-[11px] outline-none focus:border-[#08261e]"
                    />
                  </div>
                )}
                {(() => {
                  const q = logSearch.trim().toLowerCase();
                  const filtered = detail.notifications.filter((n) => {
                    const sev =
                      n.status === 'sent' || n.status === 'released'
                        ? 'success'
                        : n.status === 'held_quiet_hours' || n.status === 'coalesced'
                        ? 'warning'
                        : 'error';
                    if (logSeverityFilter !== 'all' && sev !== logSeverityFilter) return false;
                    if (logChannelFilter !== 'all' && n.channel !== logChannelFilter) return false;
                    if (
                      q &&
                      !n.subject_or_preview.toLowerCase().includes(q) &&
                      !n.body.toLowerCase().includes(q) &&
                      !(n.error_code ?? '').toLowerCase().includes(q)
                    ) {
                      return false;
                    }
                    return true;
                  });
                  if (filtered.length === 0) {
                    return (
                      <p className="rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-xs text-[#555854]">
                        {detail.notifications.length === 0
                          ? 'No notification attempts recorded yet.'
                          : 'No log entries match the active severity/channel filter.'}
                      </p>
                    );
                  }
                  return filtered.map((n) => (
                    <div key={n.id} className="rounded-xl border border-black/10 bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {n.channel === 'whatsapp' ? (
                            <WhatsAppMark className="h-4 w-4 text-[#08261e]" />
                          ) : n.channel === 'email' ? (
                            <MailMark className="h-4 w-4 text-[#08261e]" />
                          ) : (
                            <Clock className="h-4 w-4 text-[#555854]" />
                          )}
                          <span className="font-mono text-xs font-semibold uppercase text-[#0c0c0c]">
                            {n.channel} · {n.recipient_role}
                          </span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              n.status === 'sent' || n.status === 'released'
                                ? 'bg-emerald-50 text-[#08261e]'
                                : n.status === 'held_quiet_hours' || n.status === 'coalesced'
                                ? 'bg-[#08261e] text-[#eabf36]'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {n.status}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#555854]">
                          {fmtIst(n.sent_at ?? n.scheduled_for)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-[#0c0c0c]">{n.subject_or_preview}</p>
                      <p className="mt-1 break-all rounded-lg bg-[#f7f7f3] p-2 font-mono text-[11px] text-[#555854]">
                        {n.body}
                      </p>
                      {n.error_code && (
                        <p className="mt-1 font-mono text-[11px] text-red-700">Error: {n.error_code}</p>
                      )}
                    </div>
                  ));
                })()}
              </div>
            )}

            {tab === 'overrides' && (
              <div className="space-y-4">
                <div>
                  <h4 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[#555854]">
                    Queued &amp; Historical Outbox Jobs
                  </h4>
                  <div className="space-y-1.5">
                    {detail.outboxJobs.map((j) => (
                      <div
                        key={j.id}
                        className="flex items-center justify-between rounded-lg border border-black/10 bg-white px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono font-medium text-[#0c0c0c]">{j.job_type}</span>
                          <span className="ml-2 font-mono text-[10px] text-[#555854]">
                            {j.recipient_role} · {j.status} (tries: {j.attempts})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#555854]">
                          {fmtIst(j.run_at)} IST
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[#555854]">
                    Onboarding Responses
                  </h4>
                  {detail.answers.length === 0 ? (
                    <p className="rounded-lg border border-black/10 bg-[#f7f7f3] p-3 text-xs text-[#555854]">
                      Student has not completed onboarding questions yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.answers.map((a, idx) => (
                        <div
                          key={`${a.nodeId}-${idx}`}
                          className={`flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between ${
                            a.isActive
                              ? 'border-black/10 bg-white'
                              : 'border-dashed border-black/15 bg-[#f7f7f3] opacity-65'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[#0c0c0c]">
                              {a.questionPrompt ?? a.nodeId}
                            </span>
                            {!a.isActive && (
                              <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Previous answer
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 font-semibold text-[#08261e]">
                            {a.answerLabel ?? JSON.stringify(a.answer)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[#555854]">
                    Stage 6 Engagement Logs ({detail.engagementLogs.length}) &amp; Alerts ({detail.attentionItems.length})
                  </h4>
                  {detail.engagementLogs.length === 0 && detail.attentionItems.length === 0 ? (
                    <p className="rounded-lg border border-black/10 bg-[#f7f7f3] p-3 text-xs text-[#555854]">
                      No Stage 6 engagement logs or attention alerts recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.attentionItems.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
                        >
                          <span className="font-medium text-amber-900">
                            {att.category} ({att.severity}): {att.summary}
                          </span>
                          <span className="font-mono text-[10px] uppercase text-amber-900">
                            {att.status}
                          </span>
                        </div>
                      ))}
                      {detail.engagementLogs.map((log) => (
                        <div
                          key={log.id}
                          className="flex items-center justify-between rounded-lg border border-black/10 bg-white px-3 py-2 text-xs"
                        >
                          <span className="font-mono text-[#0c0c0c]">
                            {log.log_type} · {log.log_date}
                          </span>
                          <span className="font-mono text-[11px] text-[#08261e]">
                            {log.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'audit' && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 rounded-lg border border-black/10 bg-[#f7f7f3] px-3 py-2 text-xs">
                  {detail.auditChainValid ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-[#08261e]" />
                      <span className="font-medium text-[#08261e]">
                        HMAC Hash Chain Verified (Zero Tampering Detected)
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-red-700" />
                      <span className="font-medium text-red-700">Audit Chain Mismatch</span>
                    </>
                  )}
                </div>

                {detail.audits.map((a) => (
                  <div key={a.id} className="rounded-xl border border-black/10 bg-white p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#08261e]">
                        {a.action} ({a.actor_role})
                      </span>
                      <span className="font-mono text-[11px] text-[#555854]">
                        {fmtIst(a.created_at)} IST
                      </span>
                    </div>
                    <p className="mt-1 text-[#0c0c0c]">{a.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      <ConfirmModal
        open={confirmKind !== null}
        onClose={() => setConfirmKind(null)}
        onConfirm={runOverride}
        title={
          confirmKind === 'pause'
            ? 'Pause Student Automation?'
            : confirmKind === 'resume'
            ? 'Resume Student Automation?'
            : 'Trigger Manual Step Resend?'
        }
        blastRadiusSummary={
          detail
            ? confirmKind === 'pause'
              ? `Holds all queued reminders for ${detail.student.studentName} without dropping state.`
              : confirmKind === 'resume'
              ? `Reschedules held jobs for ${detail.student.studentName} to the next valid IST window (no burst).`
              : `Enqueues an audited override delivery for ${detail.student.studentName} in stage ${detail.student.currentStage} (respects IST quiet hours).`
            : ''
        }
        confirmLabel={
          confirmKind === 'pause'
            ? 'Pause Automation'
            : confirmKind === 'resume'
            ? 'Resume Automation'
            : 'Confirm Manual Resend'
        }
      />
    </>
  );
}
