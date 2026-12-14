'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  CopyCheck,
  ExternalLink,
  Loader2,
  Mail,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  Smartphone,
  TerminalSquare,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { OpsShell, type ShellUser } from '@/components/layout/OpsShell';
import { CopyPill } from '@/components/ui/CopyPill';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import type { PlaqueNoticeConfig } from '@/db/config-repo';
import { apiFetchJson } from '@/lib/api-client';

export interface SandboxAttemptRow {
  id: string;
  recipient_role: string;
  channel: string;
  recipient_address: string;
  status: string;
  subject_or_preview: string;
  body: string;
  error_code: string | null;
  created_at: string;
}

export interface SandboxStudentSummary {
  id: string;
  student_name: string;
  current_stage: string;
  parent_name: string;
  parent_phone: string;
  parent_email: string;
  student_phone: string | null;
  cro_name: string;
}

export interface SandboxFeedData {
  virtualNowIso: string;
  students: SandboxStudentSummary[];
  activeStudentId: string | null;
  parentInbox: SandboxAttemptRow[];
  studentInbox: SandboxAttemptRow[];
  croFeed: SandboxAttemptRow[];
}

interface SandboxClientProps {
  user: ShellUser;
  initialVirtualNowIso: string;
  initialIsQuietHoursNow: boolean;
  initialNeedsAttentionCount: number;
  initialPlaqueNotice?: PlaqueNoticeConfig | null;
  initialFeed: SandboxFeedData;
}

const ACTION_LINK_REGEX = /(\/(?:onboard|r\/apk)\/[A-Za-z0-9_-]{20,128})/;

function extractActionPath(body: string): string | null {
  const match = ACTION_LINK_REGEX.exec(body);
  return match?.[1] ?? null;
}

function makeUniqueIds() {
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    eventId: `evt_rzp_${suffix}`,
    paymentId: `pay_${suffix}`,
    phoneTail: String(Math.floor(100000 + Math.random() * 899999)),
  };
}

export function SandboxClient({
  user,
  initialVirtualNowIso,
  initialIsQuietHoursNow,
  initialNeedsAttentionCount,
  initialPlaqueNotice,
  initialFeed,
}: SandboxClientProps) {
  const [feed, setFeed] = useState<SandboxFeedData>(initialFeed);
  const [activeTab, setActiveTab] = useState<'parent' | 'student' | 'cro'>('parent');
  const [refreshing, setRefreshing] = useState(false);

  const [eventId, setEventId] = useState('evt_rzp_demo_01');
  const [paymentId, setPaymentId] = useState('pay_demo_01');
  const [studentName, setStudentName] = useState('Ananya Verma');
  const [parentName, setParentName] = useState('Vikram Verma');
  const [parentPhone, setParentPhone] = useState('+919876501234');
  const [parentEmail, setParentEmail] = useState('vikram.verma@example.com');
  const [studentPhone, setStudentPhone] = useState('+919876509876');
  const [timezone, setTimezone] = useState('Asia/Kolkata');

  const [failWhatsapp, setFailWhatsapp] = useState(false);
  const [failSms, setFailSms] = useState(false);
  const [failEmail, setFailEmail] = useState(false);
  const [forceBounceEmail, setForceBounceEmail] = useState(false);
  const [forceInvalidPhone, setForceInvalidPhone] = useState(false);
  const [faultsOpen, setFaultsOpen] = useState(false);
  const [scenarioBusy, setScenarioBusy] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [lastPayload, setLastPayload] = useState<Record<string, unknown> | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{
    studentId: string;
    stage: string;
    deduplicated: boolean;
    upgradedTrialToPaid: boolean;
  } | null>(null);

  const refreshFeed = useCallback(async (targetStudentId?: string | null) => {
    setRefreshing(true);
    try {
      const qs = targetStudentId
        ? `?studentId=${encodeURIComponent(targetStudentId)}`
        : '';
      const res = await apiFetchJson<SandboxFeedData>(`/api/sandbox/feed${qs}`);
      if (res.ok && res.data) {
        setFeed(res.data);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  function populateFreshStudent() {
    const u = makeUniqueIds();
    setEventId(u.eventId);
    setPaymentId(u.paymentId);
    setParentPhone(`+919876${u.phoneTail}`);
    setParentEmail(`parent.${u.paymentId}@example.com`);
    setStudentPhone(`+919811${u.phoneTail}`);
    toast.info(`Prepared unique Razorpay payload (${u.eventId})`);
  }

  async function dispatchWebhook(payloadToSend?: Record<string, unknown>) {
    if (submitting) return;
    setSubmitting(true);
    const forceFailChannels = [
      ...(failWhatsapp ? ['whatsapp'] : []),
      ...(failSms ? ['sms'] : []),
      ...(failEmail ? ['email'] : []),
    ];
    const faultFlags =
      forceFailChannels.length > 0 || forceBounceEmail || forceInvalidPhone
        ? {
            ...(forceFailChannels.length > 0 ? { forceFailChannels } : {}),
            ...(forceBounceEmail ? { forceBounceEmail: true } : {}),
            ...(forceInvalidPhone ? { forceInvalidPhone: true } : {}),
          }
        : undefined;

    const bodyPayload =
      payloadToSend ?? {
        eventId: eventId.trim(),
        paymentId: paymentId.trim(),
        studentName: studentName.trim(),
        parentName: parentName.trim(),
        parentPhone: parentPhone.trim(),
        parentEmail: parentEmail.trim(),
        studentPhone: studentPhone.trim(),
        timezone,
        ...(faultFlags ? { faultFlags } : {}),
      };

    try {
      const res = await apiFetchJson<{
        studentId: string;
        stage: string;
        deduplicated?: boolean;
        upgradedTrialToPaid?: boolean;
        drain1?: { sent?: number };
      }>('/api/sandbox/trigger-webhook', {
        method: 'POST',
        body: bodyPayload,
      });
      if (!res.ok || !res.data) {
        toast.error(res.errorMessage || 'Webhook dispatch failed');
        return;
      }
      const data = res.data;

      setLastPayload(bodyPayload);
      setLastOutcome({
        studentId: data.studentId,
        stage: data.stage,
        deduplicated: Boolean(data.deduplicated),
        upgradedTrialToPaid: Boolean(data.upgradedTrialToPaid),
      });

      if (data.deduplicated) {
        toast.success('Idempotency verified: duplicate event ignored cleanly.');
      } else {
        toast.success(
          `Webhook ingested (${data.stage}). Outbox drained ${data.drain1?.sent ?? 0} message(s).`
        );
      }
      await refreshFeed(data.studentId);
    } catch {
      toast.error('Network error triggering webhook');
    } finally {
      setSubmitting(false);
    }
  }

  async function runAutomatedScenario(
    kind: 'happy_path' | 'quiet_hours' | 'whatsapp_fallback' | 'escalate_5'
  ) {
    if (scenarioBusy) return;
    setScenarioBusy(kind);
    try {
      const u = makeUniqueIds();
      const basePayload = {
        eventId: `evt_${kind}_${u.eventId}`,
        paymentId: `pay_${kind}_${u.paymentId}`,
        studentName: `Auto ${kind.replace('_', ' ')} ${u.phoneTail.slice(0, 3)}`,
        parentName: 'Auto Test Parent',
        parentPhone: `+919876${u.phoneTail}`,
        parentEmail: `auto.${u.paymentId}@example.com`,
        studentPhone: `+919811${u.phoneTail}`,
        timezone: 'Asia/Kolkata',
      };

      if (kind === 'quiet_hours') {
        await apiFetchJson('/api/admin/clock/fast-forward', {
          method: 'POST',
          body: { action: 'jump_ist', hour: 22, minute: 0 },
        });
        await dispatchWebhook(basePayload);
        await apiFetchJson('/api/admin/clock/fast-forward', {
          method: 'POST',
          body: { action: 'jump_ist', hour: 8, minute: 0 },
        });
        toast.success('Quiet Hours scenario complete: deferred from 10 PM -> released at 8 AM IST');
      } else if (kind === 'whatsapp_fallback') {
        await dispatchWebhook({
          ...basePayload,
          faultFlags: { forceFailChannels: ['whatsapp'] },
        });
        toast.success('WhatsApp fault simulated -> SMS fallback captured in Parent Inbox');
      } else if (kind === 'escalate_5') {
        await dispatchWebhook(basePayload);
        await apiFetchJson('/api/admin/clock/fast-forward', {
          method: 'POST',
          body: { action: 'advance', hours: 28 },
        });
        toast.success('Fast-forwarded +28h: reminders, IVR nudge & CRO escalation captured');
      } else {
        await dispatchWebhook(basePayload);
        toast.success('Happy Path triggered: open Parent Onboarding link in the inbox right');
      }
      await refreshFeed();
    } catch {
      toast.error('Automated scenario failed');
    } finally {
      setScenarioBusy(null);
    }
  }

  const activeMessages =
    activeTab === 'parent'
      ? feed.parentInbox
      : activeTab === 'student'
        ? feed.studentInbox
        : feed.croFeed;

  return (
    <OpsShell
      user={user}
      virtualNowIso={feed.virtualNowIso || initialVirtualNowIso}
      isQuietHoursNow={initialIsQuietHoursNow}
      needsAttentionCount={initialNeedsAttentionCount}
      onClockUpdated={() => void refreshFeed(feed.activeStudentId)}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-[#0c0c0c]">
              <TerminalSquare className="h-5 w-5 text-[#08261e]" />
              Automated Scenario Sandbox
            </h1>
            <p className="text-xs text-[#555854]">
              Run 1-click end-to-end tests (happy path, quiet hours deferral, channel fallback, IVR + CRO escalation) and open real Parent/APK links.
            </p>
          </div>
          {feed.activeStudentId && (
            <Link
              href={`/app?studentId=${encodeURIComponent(feed.activeStudentId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#08261e]/20 bg-white px-3.5 py-2 text-xs font-semibold text-[#08261e] hover:bg-[#08261e]/5"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Open Student App (/app)
            </Link>
          )}
        </div>

        {/* 1-Click Automated Scenario Runners */}
        <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-xs">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#0c0c0c]">
              1-Click Automated Scenarios
            </h2>
            <span className="text-[11px] text-[#555854]">
              Automatically triggers webhooks, clock jumps, and worker drains
            </span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { id: 'happy_path' as const, label: 'Happy Path (Stage 1->2)', sub: 'Fires payment webhook & opens Parent link' },
              { id: 'quiet_hours' as const, label: 'Quiet Hours (10 PM -> 8 AM)', sub: 'Defers night ping & releases at 8:00 AM' },
              { id: 'whatsapp_fallback' as const, label: 'WhatsApp Fail -> SMS', sub: 'Simulates provider 503 & auto-fallback' },
              { id: 'escalate_5' as const, label: 'Max Reminders + IVR -> CRO', sub: 'Advances +28h through IVR & escalation' },
            ].map((sc) => (
              <button
                key={sc.id}
                type="button"
                disabled={scenarioBusy !== null}
                onClick={() => void runAutomatedScenario(sc.id)}
                className="flex cursor-pointer flex-col justify-between rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-left transition hover:border-[#08261e]/40 hover:bg-white disabled:opacity-50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#08261e]">{sc.label}</span>
                  {scenarioBusy === sc.id ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#08261e]" />
                  ) : (
                    <Play className="h-3.5 w-3.5 shrink-0 text-[#08261e]" />
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[#555854]">{sc.sub}</p>
              </button>
            ))}
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Razorpay Webhook + Fault Simulator */}
          <section className="space-y-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <h2 className="text-sm font-semibold text-[#0c0c0c]">
                Razorpay Webhook Simulator
              </h2>
              <button
                type="button"
                onClick={populateFreshStudent}
                className="rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-medium text-[#08261e] hover:border-[#08261e]/40"
              >
                New Unique IDs
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void dispatchWebhook();
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Event ID (Idempotency)
                  </label>
                  <input
                    type="text"
                    required
                    value={eventId}
                    onChange={(e) => setEventId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Payment ID
                  </label>
                  <input
                    type="text"
                    required
                    value={paymentId}
                    onChange={(e) => setPaymentId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Student Name
                  </label>
                  <input
                    type="text"
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Parent Name
                  </label>
                  <input
                    type="text"
                    required
                    value={parentName}
                    onChange={(e) => setParentName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Parent Phone (E.164)
                  </label>
                  <input
                    type="tel"
                    required
                    value={parentPhone}
                    onChange={(e) => setParentPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Student Phone (Optional)
                  </label>
                  <input
                    type="tel"
                    value={studentPhone}
                    onChange={(e) => setStudentPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Parent Email
                  </label>
                  <input
                    type="email"
                    required
                    value={parentEmail}
                    onChange={(e) => setParentEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#555854]">
                    Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#08261e]"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata</option>
                    <option value="Asia/Dubai">Asia/Dubai</option>
                    <option value="Europe/London">Europe/London</option>
                    <option value="America/New_York">America/New_York</option>
                  </select>
                </div>
              </div>

              {/* Collapsible Fault Injection Panel */}
              <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                <button
                  type="button"
                  onClick={() => setFaultsOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-[11px] font-semibold text-[#0c0c0c]"
                >
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                    Custom Fault Injection (Optional)
                  </span>
                  {faultsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                {faultsOpen && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-[#333633]">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={failWhatsapp}
                      onChange={(e) => setFailWhatsapp(e.target.checked)}
                      className="accent-[#08261e]"
                    />
                    Fail WhatsApp
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={failSms}
                      onChange={(e) => setFailSms(e.target.checked)}
                      className="accent-[#08261e]"
                    />
                    Fail SMS
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={failEmail}
                      onChange={(e) => setFailEmail(e.target.checked)}
                      className="accent-[#08261e]"
                    />
                    Fail Email
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={forceBounceEmail}
                      onChange={(e) => setForceBounceEmail(e.target.checked)}
                      className="accent-[#08261e]"
                    />
                    Hard Bounce Email
                  </label>
                  <label className="col-span-2 flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={forceInvalidPhone}
                      onChange={(e) => setForceInvalidPhone(e.target.checked)}
                      className="accent-[#08261e]"
                    />
                    Invalid Phone Number (triggers Needs Attention)
                  </label>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#eabf36] px-4 py-2.5 text-xs font-semibold text-[#002c45] shadow-sm transition hover:brightness-95 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {submitting ? 'Dispatching...' : 'Dispatch Razorpay Payment Webhook'}
                </button>

                {lastPayload && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void dispatchWebhook(lastPayload)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-black/15 bg-white px-4 py-2 text-xs font-medium text-[#0c0c0c] hover:bg-[#f7f7f3] disabled:opacity-50"
                  >
                    <CopyCheck className="h-3.5 w-3.5 text-[#08261e]" />
                    Replay Same Event ID (Verify Idempotency)
                  </button>
                )}
              </div>

              {lastOutcome && (
                <div className="rounded-xl border border-[#08261e]/20 bg-[#08261e]/5 p-3 text-xs">
                  <p className="font-semibold text-[#08261e]">
                    {lastOutcome.deduplicated
                      ? 'Deduplicated Replay (Zero Duplicate Jobs)'
                      : `Active Stage: ${lastOutcome.stage}`}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#555854]">
                    studentId: {lastOutcome.studentId}
                    {lastOutcome.upgradedTrialToPaid ? ' · trial->paid upgraded' : ''}
                  </p>
                </div>
              )}
            </form>
          </section>

          {/* Right: Live Split Sandbox Inboxes */}
          <section className="flex flex-col rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 pb-3">
              <div className="flex items-center gap-2">
                <select
                  value={feed.activeStudentId ?? ''}
                  onChange={(e) => void refreshFeed(e.target.value)}
                  className="max-w-[230px] rounded-lg border border-black/15 bg-[#f7f7f3] px-2.5 py-1.5 text-xs font-medium text-[#0c0c0c] outline-none"
                >
                  {feed.students.length === 0 ? (
                    <option value="">No students yet</option>
                  ) : (
                    feed.students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.student_name} · {s.current_stage}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => void refreshFeed(feed.activeStudentId)}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs font-medium text-[#555854] hover:bg-[#f7f7f3]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              <div className="inline-flex rounded-xl border border-black/10 bg-[#f7f7f3] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('parent')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                    activeTab === 'parent'
                      ? 'bg-white text-[#08261e] shadow-xs'
                      : 'text-[#555854]'
                  }`}
                >
                  <MessageSquare className="h-3 w-3" />
                  Parent ({feed.parentInbox.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('student')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                    activeTab === 'student'
                      ? 'bg-white text-[#08261e] shadow-xs'
                      : 'text-[#555854]'
                  }`}
                >
                  <Smartphone className="h-3 w-3" />
                  Student ({feed.studentInbox.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('cro')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                    activeTab === 'cro'
                      ? 'bg-white text-[#08261e] shadow-xs'
                      : 'text-[#555854]'
                  }`}
                >
                  <UserCheck className="h-3 w-3" />
                  CRO ({feed.croFeed.length})
                </button>
              </div>
            </div>

            <div className="mt-4 max-h-[540px] flex-1 space-y-3 overflow-y-auto pr-1">
              {activeMessages.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-black/15 bg-[#f7f7f3] px-4 text-center">
                  <Mail className="h-6 w-6 text-[#555854]" />
                  <p className="mt-2 text-xs font-medium text-[#0c0c0c]">
                    No captured messages in this inbox yet
                  </p>
                  <p className="mt-1 text-[11px] text-[#555854]">
                    Dispatch a Razorpay webhook on the left or fast-forward the clock to
                    trigger scheduled reminders.
                  </p>
                </div>
              ) : (
                activeMessages.map((msg) => {
                  const actionPath = extractActionPath(msg.body);
                  const isFailed =
                    msg.status === 'failed' ||
                    msg.status === 'bounced' ||
                    msg.status === 'invalid_contact' ||
                    msg.status === 'dead_letter';
                  const isNeutral =
                    msg.status === 'held_quiet_hours' || msg.status === 'coalesced';
                  const badgeCls = isFailed
                    ? 'bg-red-100 text-red-800'
                    : isNeutral
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-100 text-emerald-900';
                  return (
                    <article
                      key={msg.id}
                      className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-[#08261e] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
                            {msg.channel}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${badgeCls}`}
                          >
                            {msg.status}
                          </span>
                          <span className="font-mono text-[11px] text-[#555854]">
                            {msg.recipient_address}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-[#555854]">
                          {new Intl.DateTimeFormat('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short',
                            hour: 'numeric',
                            minute: '2-digit',
                            hour12: true,
                          }).format(new Date(msg.created_at))}{' '}
                          IST
                        </span>
                      </div>

                      <p className="mt-2 text-xs font-semibold text-[#0c0c0c]">
                        {msg.subject_or_preview}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[#333633]">
                        {msg.body}
                      </p>

                      {msg.error_code && (
                        <p className="mt-1.5 font-mono text-[11px] text-red-700">
                          error: {msg.error_code}
                        </p>
                      )}

                      {actionPath && !isFailed && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/10 pt-2.5">
                          <Link
                            href={actionPath}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-3 py-1.5 text-xs font-semibold text-[#002c45] hover:brightness-95"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {actionPath.startsWith('/onboard/')
                              ? 'Open Parent Onboarding Form'
                              : 'Open APK Install Handshake'}
                          </Link>
                          <CopyPill value={actionPath} label={actionPath} />
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </OpsShell>
  );
}
