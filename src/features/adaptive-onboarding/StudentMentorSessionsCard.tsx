'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Flag,
  MessageSquareWarning,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { canJoinMeetLink } from '@/core/escalation';
import { Modal } from '@/components/ui/Modal';
import { Hour12Selector } from '@/components/ui/TimePicker12h';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { apiFetchJson } from '@/lib/api-client';
import { formatDateTime12h } from '@/lib/brand';

export interface StudentMentorSessionItem {
  id: string;
  mentorName: string;
  topic: string;
  scheduledAt: string;
  status: string;
  notes: string | null;
  meetUrl?: string | null;
  assignedBy?: string | null;
  rescheduleReason?: string | null;
  rescheduledFrom?: string | null;
  feedbackIssue?: string | null;
  brokenLinkReportedAt?: string | null;
}

interface StudentMentorSessionsCardProps {
  studentId: string;
  isAdminPreview: boolean;
  isOnboarded: boolean;
  todayDateKey: string;
  virtualNowIso: string;
  sessions: StudentMentorSessionItem[];
  onStateUpdated: (nextState: unknown) => void;
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function StudentMentorSessionsCard({
  studentId,
  isAdminPreview,
  isOnboarded,
  todayDateKey,
  virtualNowIso,
  sessions,
  onStateUpdated,
}: StudentMentorSessionsCardProps) {
  const [selectedSessionId, setSelectedSessionId] = useState<string>(sessions[0]?.id ?? '');
  const [busy, setBusy] = useState(false);

  // First 1:1 booking state (only shown if student has zero sessions)
  const [firstFormOpen, setFirstFormOpen] = useState(false);
  const [firstTopic, setFirstTopic] = useState('First 1:1 Cohort Onboarding Sync');
  const [firstDate, setFirstDate] = useState(todayDateKey);
  const [firstHour, setFirstHour] = useState(17);
  const [firstNotes, setFirstNotes] = useState('');

  // Reschedule popup state (only for non-completed sessions, <= 2 days)
  const [rescheduleTarget, setRescheduleTarget] = useState<StudentMentorSessionItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(todayDateKey);
  const [rescheduleHour, setRescheduleHour] = useState(17);
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [rescheduleConfirmStep, setRescheduleConfirmStep] = useState(false);

  // Broken link & post-session feedback modals
  const [brokenLinkTarget, setBrokenLinkTarget] = useState<StudentMentorSessionItem | null>(null);
  const [brokenLinkNote, setBrokenLinkNote] = useState('');
  const [issueTarget, setIssueTarget] = useState<StudentMentorSessionItem | null>(null);
  const [issueText, setIssueText] = useState('');

  const virtualNow = useMemo(() => new Date(virtualNowIso), [virtualNowIso]);
  const maxTwoDaysKey = useMemo(() => addDaysToDateKey(todayDateKey, 2), [todayDateKey]);

  const activeSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === selectedSessionId) ?? sessions[0];
  }, [sessions, selectedSessionId]);

  async function callMentorApi(payload: Record<string, unknown>, successMsg: string) {
    if (busy) return false;
    setBusy(true);
    const res = await apiFetchJson('/api/app/mentor-sessions', {
      body: { studentId: isAdminPreview ? studentId : undefined, ...payload },
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      toast.error(res.errorMessage || 'Could not update mentor session');
      return false;
    }
    onStateUpdated(res.data);
    toast.success(successMsg);
    return true;
  }

  async function handleBookFirstSession(e: React.FormEvent) {
    e.preventDefault();
    const hh = String(firstHour).padStart(2, '0');
    const scheduledAtIso = `${firstDate}T${hh}:00:00+05:30`;
    const ok = await callMentorApi(
      {
        action: 'book_first',
        topic: firstTopic.trim(),
        scheduledAtIso,
        notes: firstNotes.trim() || undefined,
      },
      'Your first 1:1 mentor session is locked in.'
    );
    if (ok) {
      setFirstFormOpen(false);
      setFirstNotes('');
    }
  }

  function openRescheduleModal(ms: StudentMentorSessionItem) {
    setRescheduleTarget(ms);
    setRescheduleDate(addDaysToDateKey(todayDateKey, 1));
    setRescheduleHour(17);
    setRescheduleReason('');
    setRescheduleConfirmStep(false);
  }

  async function confirmReschedule() {
    if (!rescheduleTarget) return;
    if (rescheduleReason.trim().length < 5) {
      toast.error('Please share a brief reason (at least 5 characters)');
      return;
    }
    const hh = String(rescheduleHour).padStart(2, '0');
    const scheduledAtIso = `${rescheduleDate}T${hh}:00:00+05:30`;
    const ok = await callMentorApi(
      {
        sessionId: rescheduleTarget.id,
        action: 'reschedule',
        topic: rescheduleTarget.topic,
        scheduledAtIso,
        rescheduleReason: rescheduleReason.trim(),
      },
      'Reschedule confirmed. Your mentor has been notified.'
    );
    if (ok) {
      setRescheduleTarget(null);
      setRescheduleConfirmStep(false);
    }
  }

  async function submitBrokenLink(e: React.FormEvent) {
    e.preventDefault();
    if (!brokenLinkTarget) return;
    const ok = await callMentorApi(
      {
        sessionId: brokenLinkTarget.id,
        action: 'report_broken_link',
        brokenLinkNote: brokenLinkNote.trim() || 'Meeting link failed to open',
      },
      'Broken meeting link reported to your cohort coordinator.'
    );
    if (ok) {
      setBrokenLinkTarget(null);
      setBrokenLinkNote('');
    }
  }

  async function submitSessionIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!issueTarget) return;
    if (issueText.trim().length < 5) {
      toast.error('Please describe the issue or feedback briefly (min 5 characters)');
      return;
    }
    const ok = await callMentorApi(
      {
        sessionId: issueTarget.id,
        action: 'report_issue',
        feedbackIssue: issueText.trim(),
      },
      'Session feedback recorded for mentor & CRO follow-up.'
    );
    if (ok) {
      setIssueTarget(null);
      setIssueText('');
    }
  }

  const meetGate = activeSession
    ? canJoinMeetLink(new Date(activeSession.scheduledAt), virtualNow)
    : null;
  const isReschedulable =
    activeSession &&
    (activeSession.status === 'scheduled' || activeSession.status === 'rescheduled');

  return (
    <section
      id="mentor-sessions"
      className="rounded-2xl border border-black/10 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#08261e]/8 text-[#08261e]">
            <Calendar className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#0c0c0c]">1:1 Mentor Sessions</h2>
            <p className="text-xs text-[#555854]">
              Sessions assigned by your mentor · Meet links unlock 10 mins before start
            </p>
          </div>
        </div>

        {isOnboarded && sessions.length === 0 && (
          <button
            type="button"
            onClick={() => setFirstFormOpen((v) => !v)}
            className="rounded-xl bg-[#eabf36] px-3.5 py-2 text-xs font-semibold text-[#002c45] transition hover:brightness-95"
          >
            {firstFormOpen ? 'Close' : 'Lock In First 1:1 Session'}
          </button>
        )}
      </div>

      {/* First 1:1 Booking (shown strictly when student has zero assigned sessions yet) */}
      {firstFormOpen && sessions.length === 0 && (
        <form
          onSubmit={handleBookFirstSession}
          className="mt-4 space-y-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-xs"
        >
          <p className="font-semibold text-[#08261e]">
            Book your initial 1:1 kickoff session
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-semibold text-[#0c0c0c]">Focus Topic</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={firstTopic}
                onChange={(e) => setFirstTopic(e.target.value)}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#0c0c0c]">Date &amp; Time (IST)</label>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  required
                  min={todayDateKey}
                  value={firstDate}
                  onChange={(e) => setFirstDate(e.target.value)}
                  className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
                />
                <Hour12Selector
                  value={firstHour}
                  onChange={(h) => {
                    if (h !== null) setFirstHour(h);
                  }}
                  ariaLabel="First mentor session hour"
                />
              </div>
            </div>
          </div>
          <div>
            <label className="block font-semibold text-[#0c0c0c]">Prep Notes (Optional)</label>
            <input
              type="text"
              maxLength={240}
              value={firstNotes}
              onChange={(e) => setFirstNotes(e.target.value)}
              placeholder="Any topics or questions for your mentor..."
              className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#08261e]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[#08261e] px-4 py-2 text-xs font-semibold text-[#eabf36] disabled:opacity-50"
          >
            {busy ? 'Locking in...' : 'Confirm First Session'}
          </button>
        </form>
      )}

      {/* Session Dropdown Selector & Active Session Controls */}
      {sessions.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-black/12 bg-[#f7f7f3] p-4 text-xs text-[#555854]">
          No 1:1 sessions scheduled yet. Your mentor assigns sessions automatically after onboarding, or you can lock in your kickoff slot above.
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="student-mentor-session-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#555854]"
            >
              Select Assigned Session ({sessions.length})
            </label>
            <div className="relative mt-1">
              <select
                id="student-mentor-session-select"
                value={activeSession?.id ?? ''}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="w-full appearance-none rounded-xl border border-black/15 bg-[#f7f7f3] py-2 pl-3 pr-9 text-xs font-semibold text-[#0c0c0c] outline-none focus:border-[#08261e]"
              >
                {sessions.map((ms) => (
                  <option key={ms.id} value={ms.id}>
                    {ms.topic} · {ms.status.toUpperCase()} ·{' '}
                    {formatDateTime12h(ms.scheduledAt, 'Asia/Kolkata')}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-[#555854]" />
            </div>
          </div>

          {activeSession && (
            <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#0c0c0c]">
                      {activeSession.topic}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        activeSession.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-900'
                          : activeSession.status === 'missed' || activeSession.status === 'cancelled'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-amber-100 text-amber-950'
                      }`}
                    >
                      {activeSession.status}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[10px] font-medium text-[#555854]">
                      <CheckCircle2 className="h-3 w-3 text-[#08261e]" />
                      Backend Confirmed
                    </span>
                  </div>
                  <p className="mt-1 text-[#555854]">
                    Mentor: <strong className="text-[#0c0c0c]">{activeSession.mentorName}</strong> ·{' '}
                    {formatDateTime12h(activeSession.scheduledAt, 'Asia/Kolkata')}
                  </p>
                  {activeSession.notes && (
                    <p className="mt-1 text-[#555854]">Notes: {activeSession.notes}</p>
                  )}
                  {activeSession.rescheduleReason && (
                    <p className="mt-1 text-amber-900">
                      Reschedule reason logged: {activeSession.rescheduleReason}
                    </p>
                  )}
                  {activeSession.feedbackIssue && (
                    <p className="mt-1 rounded-lg bg-white px-2.5 py-1.5 text-[#0c0c0c]">
                      Session feedback: {activeSession.feedbackIssue}
                    </p>
                  )}
                  {activeSession.brokenLinkReportedAt && (
                    <p className="mt-1 inline-flex items-center gap-1 text-red-700">
                      <Flag className="h-3 w-3" />
                      Broken Meet link reported — replacement link pending.
                    </p>
                  )}
                </div>
              </div>

              {/* Action Row */}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/10 pt-3">
                {/* Meet Join Button (Unlocks 10 mins before start) */}
                {activeSession.meetUrl && isReschedulable && meetGate && (
                  <SafeTooltip
                    content={
                      meetGate.allowed
                        ? `Open Meet call (${activeSession.meetUrl})`
                        : `${meetGate.reason} (${formatDateTime12h(meetGate.opensAt, 'Asia/Kolkata')})`
                    }
                  >
                    {meetGate.allowed ? (
                      <a
                        href={activeSession.meetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#08261e] px-3 py-1.5 text-xs font-semibold text-[#eabf36] transition hover:brightness-110"
                      >
                        <Video className="h-3.5 w-3.5" />
                        Join Meet Call
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span
                        aria-disabled="true"
                        className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#555854] opacity-75"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Join unlocks 10m before
                      </span>
                    )}
                  </SafeTooltip>
                )}

                {activeSession.meetUrl && isReschedulable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setBrokenLinkTarget(activeSession);
                      setBrokenLinkNote('');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                  >
                    <Flag className="h-3 w-3" />
                    Report Broken Link
                  </button>
                )}

                {isReschedulable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openRescheduleModal(activeSession)}
                    className="rounded-lg border border-black/15 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0c0c0c] hover:bg-[#f7f7f3]"
                  >
                    Reschedule (Within 2 Days)
                  </button>
                )}

                {activeSession.status === 'completed' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setIssueTarget(activeSession);
                      setIssueText(activeSession.feedbackIssue ?? '');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0c0c0c] hover:bg-[#f7f7f3]"
                  >
                    <MessageSquareWarning className="h-3.5 w-3.5 text-[#08261e]" />
                    {activeSession.feedbackIssue ? 'Update Session Feedback' : 'Report Session Issue'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <Modal
        open={rescheduleTarget !== null}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule 1:1 Session"
        subtitle={rescheduleTarget ? `${rescheduleTarget.topic} · New slot must be within 48 hours` : undefined}
        maxWidthClass="max-w-md"
      >
        {rescheduleTarget &&
          (!rescheduleConfirmStep ? (
            <div className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-[#0c0c0c]">New Date (within 2 days)</label>
                  <input type="date" min={todayDateKey} max={maxTwoDaysKey} value={rescheduleDate} onChange={(e) => setRescheduleDate(e.target.value)} className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#0c0c0c]">Time (IST)</label>
                  <div className="mt-1">
                    <Hour12Selector value={rescheduleHour} onChange={(h) => { if (h !== null) setRescheduleHour(h); }} ariaLabel="Reschedule hour" />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#0c0c0c]">Reason for Rescheduling <span className="text-red-600">*</span></label>
                <textarea rows={2} maxLength={240} value={rescheduleReason} onChange={(e) => setRescheduleReason(e.target.value)} placeholder="School exam, travel conflict, health..." className="mt-1 w-full rounded-lg border border-black/15 p-2.5 text-xs outline-none focus:border-[#08261e]" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setRescheduleTarget(null)} className="rounded-lg border border-black/15 px-3 py-1.5 text-xs font-medium text-[#555854]">Cancel</button>
                <button
                  type="button"
                  onClick={() => {
                    if (rescheduleReason.trim().length < 5) {
                      toast.error('Please enter a reason (min 5 characters) before continuing');
                      return;
                    }
                    setRescheduleConfirmStep(true);
                  }}
                  className="rounded-lg bg-[#08261e] px-4 py-1.5 text-xs font-semibold text-[#eabf36]"
                >
                  Review Reschedule
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-700" />Confirm Reschedule Request</p>
                <p className="mt-1">
                  Moving <strong>{rescheduleTarget.topic}</strong> to <strong>{rescheduleDate} at {String(rescheduleHour).padStart(2, '0')}:00 IST</strong>.
                </p>
                <p className="mt-1 text-[11px]">Reason: {rescheduleReason}</p>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRescheduleConfirmStep(false)} className="rounded-lg border border-black/15 px-3 py-1.5 text-xs font-medium">Back</button>
                <button type="button" disabled={busy} onClick={confirmReschedule} className="rounded-lg bg-[#eabf36] px-4 py-1.5 text-xs font-semibold text-[#002c45] disabled:opacity-50">
                  {busy ? 'Confirming...' : 'Confirm Reschedule'}
                </button>
              </div>
            </div>
          ))}
      </Modal>

      <Modal open={brokenLinkTarget !== null} onClose={() => setBrokenLinkTarget(null)} title="Report Broken Meet Link" maxWidthClass="max-w-sm">
        {brokenLinkTarget && (
          <form onSubmit={submitBrokenLink} className="text-xs">
            <p className="text-[#555854]">Let us know what happened when opening the call link for {brokenLinkTarget.topic}.</p>
            <textarea rows={2} maxLength={200} value={brokenLinkNote} onChange={(e) => setBrokenLinkNote(e.target.value)} placeholder="e.g. Link returns 404 or host did not admit..." className="mt-3 w-full rounded-lg border border-black/15 p-2.5 text-xs outline-none focus:border-[#08261e]" />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setBrokenLinkTarget(null)} className="rounded-lg border border-black/15 px-3 py-1.5 font-medium text-[#555854]">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-red-600 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50">{busy ? 'Reporting...' : 'Report Link'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={issueTarget !== null} onClose={() => setIssueTarget(null)} title="Session Issue or Feedback" maxWidthClass="max-w-md">
        {issueTarget && (
          <form onSubmit={submitSessionIssue} className="text-xs">
            <p className="text-[#555854]">Faced any audio trouble, mentor mismatch, or follow-up need during <strong>{issueTarget.topic}</strong>?</p>
            <textarea rows={3} maxLength={320} value={issueText} onChange={(e) => setIssueText(e.target.value)} placeholder="Share details so your advisor can help..." className="mt-3 w-full rounded-lg border border-black/15 p-2.5 text-xs outline-none focus:border-[#08261e]" />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setIssueTarget(null)} className="rounded-lg border border-black/15 px-3 py-1.5 font-medium text-[#555854]">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[#08261e] px-3.5 py-1.5 font-semibold text-[#eabf36] disabled:opacity-50">{busy ? 'Saving...' : 'Submit Feedback'}</button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
