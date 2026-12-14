'use client';

import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Clock, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import type { ParentTokenState } from '@/features/parent-onboarding/service';
import { getStageMeta, ORG_NAME } from '@/lib/brand';

interface ParentFormClientProps {
  token: string;
  initialState: ParentTokenState;
}

const GRADES = [
  'Grade 8',
  'Grade 9',
  'Grade 10',
  'Grade 11',
  'Grade 12',
  'Gap Year / Prep',
];

const TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India Standard Time (Asia/Kolkata)' },
  { value: 'Asia/Dubai', label: 'Gulf Standard Time (Asia/Dubai)' },
  { value: 'Asia/Singapore', label: 'Singapore Time (Asia/Singapore)' },
  { value: 'Europe/London', label: 'UK / London (Europe/London)' },
  { value: 'America/New_York', label: 'US Eastern (America/New_York)' },
];

export function ParentFormClient({ token, initialState }: ParentFormClientProps) {
  const [state, setState] = useState<ParentTokenState>(initialState);
  const [studentName, setStudentName] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [grade, setGrade] = useState('Grade 10');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [preferredChannel, setPreferredChannel] = useState<'whatsapp' | 'sms' | 'email'>('whatsapp');
  const [coOpen, setCoOpen] = useState(false);
  const [coName, setCoName] = useState('');
  const [coPhone, setCoPhone] = useState('');
  const [coEmail, setCoEmail] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submittedStage, setSubmittedStage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [freshBusy, setFreshBusy] = useState(false);
  const [freshMsg, setFreshMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const includeCo = coOpen && coName.trim() && coPhone.trim() && coEmail.trim();
      const res = await fetch(`/api/onboard/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: studentName.trim(),
          studentPhone: studentPhone.trim(),
          studentEmail: studentEmail.trim(),
          grade,
          timezone,
          preferredChannel,
          ...(includeCo
            ? {
                coGuardian: {
                  name: coName.trim(),
                  phone: coPhone.trim(),
                  email: coEmail.trim(),
                },
              }
            : {}),
          consentAccepted,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 410) {
          setState({ status: 'expired' });
        } else if (res.status === 409) {
          setState({ status: 'already_used', stage: 'APK_LINK_SENT' });
        } else {
          setErrorMsg(data.error || 'Could not submit onboarding details');
        }
        return;
      }
      setSubmittedStage(data.stage || 'APK_LINK_SENT');
    } catch {
      setErrorMsg('Network error submitting form. Please retry.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestFresh() {
    if (freshBusy) return;
    setFreshBusy(true);
    setErrorMsg(null);
    setFreshMsg(null);
    try {
      const res = await fetch(`/api/onboard/${encodeURIComponent(token)}/request-fresh`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to request a fresh link');
        return;
      }
      setFreshMsg(
        data.message ||
          'A fresh onboarding link has been dispatched to the registered parent contact.'
      );
    } catch {
      setErrorMsg('Network error requesting fresh link.');
    } finally {
      setFreshBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f7f7f3] px-4 py-10 text-[#0c0c0c]">
      <div className="mx-auto max-w-xl">
        <header className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <OrgMark className="h-9 w-9" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#08261e]">
                {ORG_NAME}
              </p>
              <h1 className="text-base font-semibold tracking-tight">
                Family Onboarding &amp; Consent
              </h1>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#08261e]/15 bg-white px-3 py-1 text-xs font-medium text-[#08261e]">
            <ShieldCheck className="h-3.5 w-3.5" />
            256-bit Single-Use Link
          </span>
        </header>

        <section className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm sm:p-8">
          {submittedStage ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#08261e]/10 text-[#08261e]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-xl font-semibold text-[#0c0c0c]">
                Parent Consent Confirmed
              </h2>
              <p className="text-sm leading-relaxed text-[#555854]">
                Thank you. Your student&apos;s onboarding profile is confirmed and we have
                immediately dispatched the mobile app install link via SMS/WhatsApp (status:{' '}
                <span className="font-semibold text-[#08261e]">
                  {getStageMeta(submittedStage).label}
                </span>
                ).
              </p>
              <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-left text-xs text-[#555854]">
                <p className="font-semibold text-[#0c0c0c]">What happens next?</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>Open the app install link sent to your WhatsApp/SMS inbox.</li>
                  <li>Install and confirm first student sign-in to begin guided setup.</li>
                  <li>Pending parent follow-up reminders have been cancelled automatically.</li>
                </ul>
              </div>
            </div>
          ) : state.status === 'invalid' ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-700">
                <TriangleAlert className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Invalid Onboarding Link</h2>
              <p className="text-sm text-[#555854]">
                This onboarding link does not match an active {ORG_NAME} enrollment. Please verify
                the URL or reach out to your assigned Customer Relations Officer (CRO).
              </p>
            </div>
          ) : state.status === 'already_used' ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#08261e]/10 text-[#08261e]">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Onboarding Already Submitted</h2>
              <p className="text-sm text-[#555854]">
                This single-use link has already been completed. Current status:{' '}
                <span className="font-semibold text-[#08261e]">
                  {getStageMeta(state.stage).label}
                </span>
                . Please check your messages for the Student App install link.
              </p>
            </div>
          ) : state.status === 'expired' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-800">
                <Clock className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">This Link Has Expired</h2>
              <p className="text-sm text-[#555854]">
                For your family&apos;s security, onboarding links expire automatically. You can
                request a fresh link to your registered parent WhatsApp/SMS/email below.
              </p>
              {errorMsg && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {errorMsg}
                </p>
              )}
              {freshMsg ? (
                <p className="rounded-lg border border-[#08261e]/20 bg-[#08261e]/5 px-4 py-3 text-sm font-medium text-[#08261e]">
                  {freshMsg}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestFresh}
                  disabled={freshBusy}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eabf36] px-5 py-2.5 text-sm font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${freshBusy ? 'animate-spin' : ''}`} />
                  {freshBusy ? 'Sending Fresh Link...' : 'Request Fresh Link'}
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="border-b border-black/10 pb-4">
                <h2 className="text-lg font-semibold text-[#0c0c0c]">
                  Confirm Student Profile &amp; Consent
                </h2>
                <p className="mt-1 text-xs text-[#555854]">
                  Takes under 60 seconds. Once confirmed, we send the Student App install link
                  right away.
                </p>
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#0c0c0c]">
                  Student Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#08261e]"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#0c0c0c]">
                    Current Grade / Track <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#08261e]"
                  >
                    {GRADES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-[#0c0c0c]">
                      Student WhatsApp / Phone (Optional)
                    </label>
                    <SafeTooltip content="If provided, we send the app install link directly to both you and the student.">
                      <span className="cursor-help text-[11px] font-medium text-[#08261e] underline decoration-dotted">
                        Why?
                      </span>
                    </SafeTooltip>
                  </div>
                  <input
                    type="tel"
                    value={studentPhone}
                    onChange={(e) => setStudentPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 font-mono text-sm outline-none focus:border-[#08261e]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-[#0c0c0c]">
                    Student Email (Optional)
                  </label>
                  <SafeTooltip content="If provided, we email login credentials so the student can also sign in from any browser.">
                    <span className="cursor-help text-[11px] font-medium text-[#08261e] underline decoration-dotted">
                      Why?
                    </span>
                  </SafeTooltip>
                </div>
                <input
                  type="email"
                  maxLength={120}
                  value={studentEmail}
                  onChange={(e) => setStudentEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#08261e]"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#0c0c0c]">
                    Family Timezone (Quiet Hours: 8:00 PM to 8:00 AM) <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#08261e]"
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0c0c0c]">
                    Preferred Contact Channel
                  </label>
                  <select
                    value={preferredChannel}
                    onChange={(e) =>
                      setPreferredChannel(e.target.value as 'whatsapp' | 'sms' | 'email')
                    }
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#08261e]"
                  >
                    <option value="whatsapp">WhatsApp (Recommended)</option>
                    <option value="sms">SMS Text</option>
                    <option value="email">Email</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                <button
                  type="button"
                  onClick={() => setCoOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#08261e]"
                >
                  <span>Invite Co-Parent / Guardian (Optional)</span>
                  {coOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                {coOpen && (
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                    <input
                      type="text"
                      value={coName}
                      onChange={(e) => setCoName(e.target.value)}
                      placeholder="Co-parent name"
                      className="rounded-lg border border-black/15 bg-white px-3 py-2 text-xs outline-none focus:border-[#08261e]"
                    />
                    <input
                      type="tel"
                      value={coPhone}
                      onChange={(e) => setCoPhone(e.target.value)}
                      placeholder="+919876543210"
                      className="rounded-lg border border-black/15 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#08261e]"
                    />
                    <input
                      type="email"
                      value={coEmail}
                      onChange={(e) => setCoEmail(e.target.value)}
                      placeholder="coparent@example.com"
                      className="rounded-lg border border-black/15 bg-white px-3 py-2 text-xs outline-none focus:border-[#08261e]"
                    />
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  required
                  className="mt-0.5 h-4 w-4 rounded border-black/20 accent-[#08261e]"
                />
                <span className="text-xs leading-relaxed text-[#333633]">
                  I am the parent or legal guardian and consent to {ORG_NAME} onboarding, student
                  mobile app access, and Customer Relations Officer (CRO) follow-ups while
                  respecting our Quiet Hours. <span className="text-red-600">*</span>
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting || !consentAccepted}
                className="w-full rounded-xl bg-[#eabf36] px-5 py-3 text-sm font-semibold text-[#002c45] shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Confirming & Dispatching APK Link...' : 'Submit & Send App Link'}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
