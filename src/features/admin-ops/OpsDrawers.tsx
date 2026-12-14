'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { FieldErrorList } from '@/components/ui/FieldErrorList';
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer';
import { Hour12Selector } from '@/components/ui/TimePicker12h';
import { apiFetchJson } from '@/lib/api-client';
import { COMMON_TIMEZONES } from '@/lib/brand';
import type { NeedsAttentionItem, OpsOverviewData, OverviewStudent } from './OpsCockpitClient';

export interface FixContactTarget {
  id: string;
  studentName: string;
  parentPhone: string;
  parentEmail: string;
  studentPhone: string | null;
  parentTimezone: string;
  parentQuietHoursOverride?: { startHour?: number; endHour?: number } | null;
}

interface OpsDrawersProps {
  cros: OpsOverviewData['cros'];
  trialOpen: boolean;
  onCloseTrial: () => void;
  onTrialCreated: (studentId: string) => void;
  fixContactTarget: FixContactTarget | null;
  onCloseFixContact: () => void;
  assignTarget: OverviewStudent | null;
  onCloseAssign: () => void;
  resolveAlertTarget: NeedsAttentionItem | null;
  onCloseResolveAlert: () => void;
  onRefresh: () => Promise<void>;
}

/**
 * Encapsulates Ops Cockpit slide-over action drawers and confirmation modal.
 */
export function OpsDrawers({
  cros,
  trialOpen,
  onCloseTrial,
  onTrialCreated,
  fixContactTarget,
  onCloseFixContact,
  assignTarget,
  onCloseAssign,
  resolveAlertTarget,
  onCloseResolveAlert,
  onRefresh,
}: OpsDrawersProps) {
  // Grant Trial Form State
  const [trialSubmitting, setTrialSubmitting] = useState(false);
  const [tStudentName, setTStudentName] = useState('');
  const [tParentName, setTParentName] = useState('');
  const [tParentPhone, setTParentPhone] = useState('+91');
  const [tParentEmail, setTParentEmail] = useState('');
  const [tStudentPhone, setTStudentPhone] = useState('');
  const [tStudentEmail, setTStudentEmail] = useState('');
  const [tTimezone, setTTimezone] = useState('Asia/Kolkata');
  const [tCroId, setTCroId] = useState('');
  const [tBuyerRole, setTBuyerRole] = useState<'parent' | 'teen'>('parent');
  const [tIdemKey, setTIdemKey] = useState('');
  const [tReason, setTReason] = useState('');
  const [trialErrors, setTrialErrors] = useState<Record<string, string[] | undefined>>({});

  useEffect(() => {
    if (trialOpen) {
      setTIdemKey(`trial_${crypto.randomUUID()}`);
      setTrialErrors({});
    }
  }, [trialOpen]);

  // Fix Contact & Per-Parent Quiet Hours Form State
  const [fPhone, setFPhone] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fStudentPhone, setFStudentPhone] = useState('');
  const [fTz, setFTz] = useState('Asia/Kolkata');
  const [fQhStart, setFQhStart] = useState<number | null>(null);
  const [fQhEnd, setFQhEnd] = useState<number | null>(null);
  const [fReason, setFReason] = useState('');
  const [fBusy, setFBusy] = useState(false);
  const [fixErrors, setFixErrors] = useState<Record<string, string[] | undefined>>({});

  useEffect(() => {
    if (!fixContactTarget) return;
    setFPhone(fixContactTarget.parentPhone);
    setFEmail(fixContactTarget.parentEmail);
    setFStudentPhone(fixContactTarget.studentPhone ?? '');
    setFTz(fixContactTarget.parentTimezone);
    setFQhStart(
      fixContactTarget.parentQuietHoursOverride?.startHour !== undefined
        ? fixContactTarget.parentQuietHoursOverride.startHour
        : null
    );
    setFQhEnd(
      fixContactTarget.parentQuietHoursOverride?.endHour !== undefined
        ? fixContactTarget.parentQuietHoursOverride.endHour
        : null
    );
    setFReason('Updated parent/student contact details from Ops Console');
    setFixErrors({});
  }, [fixContactTarget]);

  // Assign CRO Form State
  const [assignCroId, setAssignCroId] = useState('');
  const [assignSendCreds, setAssignSendCreds] = useState(true);
  const [assignTargetRole, setAssignTargetRole] = useState<'BOTH' | 'STUDENT' | 'PARENT'>('BOTH');
  const [assignReason, setAssignReason] = useState(
    'Assigned advisor and triggered welcome sign-in details'
  );
  const [assignBusy, setAssignBusy] = useState(false);

  useEffect(() => {
    if (!assignTarget) return;
    setAssignCroId(assignTarget.assignedCroId);
    setAssignSendCreds(true);
    setAssignTargetRole('BOTH');
    setAssignReason('Assigned advisor & triggered welcome login email');
  }, [assignTarget]);

  async function handleGrantTrial(e: React.FormEvent) {
    e.preventDefault();
    if (trialSubmitting) return;
    setTrialSubmitting(true);
    setTrialErrors({});
    try {
      const res = await apiFetchJson<{ studentId?: string }>('/api/admin/students/trial', {
        method: 'POST',
        body: {
          studentName: tStudentName,
          parentName: tParentName,
          parentPhone: tParentPhone,
          parentEmail: tParentEmail,
          studentPhone: tStudentPhone,
          studentEmail: tStudentEmail,
          timezone: tTimezone,
          buyerRole: tBuyerRole,
          ...(tCroId ? { croId: tCroId } : {}),
          reason: tReason,
          idempotencyKey: tIdemKey || `trial_${crypto.randomUUID()}`,
        },
      });
      if (!res.ok) {
        setTrialErrors(res.fieldErrors);
        throw new Error(res.errorMessage || 'Failed to grant trial');
      }
      toast.success(`Trial granted for ${tStudentName}: onboarding link dispatched`);
      onCloseTrial();
      setTStudentName('');
      setTParentName('');
      setTParentPhone('+91');
      setTParentEmail('');
      setTStudentPhone('');
      setTStudentEmail('');
      setTTimezone('Asia/Kolkata');
      setTCroId('');
      setTIdemKey('');
      setTReason('');
      await onRefresh();
      if (res.data?.studentId) onTrialCreated(res.data.studentId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Trial grant failed');
    } finally {
      setTrialSubmitting(false);
    }
  }

  async function handleFixContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!fixContactTarget || fBusy) return;
    setFBusy(true);
    setFixErrors({});
    const hasCustomQh = fQhStart !== null && fQhEnd !== null;
    const quietHoursOverride = hasCustomQh
      ? { startHour: fQhStart, endHour: fQhEnd }
      : fQhStart === null && fQhEnd === null
        ? null
        : undefined;
    try {
      const res = await apiFetchJson(`/api/ops/students/${fixContactTarget.id}/fix-contact`, {
        method: 'POST',
        body: {
          parentPhone: fPhone,
          parentEmail: fEmail,
          studentPhone: fStudentPhone,
          timezone: fTz,
          ...(quietHoursOverride !== undefined ? { quietHoursOverride } : {}),
          resendAfterFix: true,
          reason: fReason,
        },
      });
      if (!res.ok) {
        setFixErrors(res.fieldErrors);
        throw new Error(res.errorMessage || 'Failed to update contact');
      }
      toast.success(`Contact fixed & resend triggered for ${fixContactTarget.studentName}`);
      onCloseFixContact();
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Contact update failed');
    } finally {
      setFBusy(false);
    }
  }

  async function handleAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!assignTarget || assignBusy) return;
    setAssignBusy(true);
    try {
      const res = await apiFetchJson(`/api/ops/students/${assignTarget.id}/assign-cro`, {
        method: 'POST',
        body: {
          croId: assignCroId,
          sendWelcomeCredentials: assignSendCreds,
          targetRole: assignTargetRole,
          reason: assignReason,
        },
      });
      if (!res.ok) throw new Error(res.errorMessage || 'Assignment failed');
      toast.success(
        assignSendCreds
          ? `Advisor updated & sign-in email sent for ${assignTarget.studentName}`
          : `Advisor updated for ${assignTarget.studentName}`
      );
      onCloseAssign();
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Assignment failed');
    } finally {
      setAssignBusy(false);
    }
  }

  return (
    <>
      <SlideOverDrawer
        open={trialOpen}
        onClose={onCloseTrial}
        title="Grant Trial Enrollment"
        subtitle="Enters the exact same Stage 1-6 pipeline as a paid Razorpay webhook"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCloseTrial}
              className="rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-medium text-[#0c0c0c]"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="grant-trial-form"
              disabled={trialSubmitting}
              className="rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45] hover:bg-[#d4af37] disabled:opacity-50"
            >
              {trialSubmitting ? 'Enrolling...' : 'Grant Trial & Send Link'}
            </button>
          </div>
        }
      >
        <form id="grant-trial-form" onSubmit={handleGrantTrial} className="space-y-4">
          <FieldErrorList errors={trialErrors} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Student Name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={tStudentName}
                onChange={(e) => setTStudentName(e.target.value)}
                placeholder="Ananya Sharma"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Parent Name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={tParentName}
                onChange={(e) => setTParentName(e.target.value)}
                placeholder="Vikram Sharma"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Parent Phone <span className="text-red-600">*</span>
              </label>
              <input
                type="tel"
                required
                value={tParentPhone}
                onChange={(e) => setTParentPhone(e.target.value)}
                placeholder="+919876543210"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Parent Email <span className="text-red-600">*</span>
              </label>
              <input
                type="email"
                required
                maxLength={120}
                value={tParentEmail}
                onChange={(e) => setTParentEmail(e.target.value)}
                placeholder="vikram@example.com"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Student Phone <span className="text-[#555854]">(Optional E.164)</span>
              </label>
              <input
                type="tel"
                value={tStudentPhone}
                onChange={(e) => setTStudentPhone(e.target.value)}
                placeholder="+919876543211"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Student Email <span className="text-[#555854]">(Optional, sends login credentials)</span>
              </label>
              <input
                type="email"
                maxLength={120}
                value={tStudentEmail}
                onChange={(e) => setTStudentEmail(e.target.value)}
                placeholder="student@example.com"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">Assign Advisor (CRO)</label>
              <select
                value={tCroId}
                onChange={(e) => setTCroId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              >
                <option value="">Auto (Least Loaded Advisor)</option>
                {cros.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">Checkout / Buyer Type</label>
            <select
              value={tBuyerRole}
              onChange={(e) => setTBuyerRole(e.target.value as 'parent' | 'teen')}
              className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            >
              <option value="parent">Parent Purchased / Initiated</option>
              <option value="teen">Student Self-Initiated Checkout</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">Family Timezone</label>
            <select
              value={tTimezone}
              onChange={(e) => setTTimezone(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Audit Justification <span className="text-red-600">*</span>{' '}
              <span className="text-[#555854]">(5 to 300 chars)</span>
            </label>
            <textarea
              required
              minLength={5}
              maxLength={300}
              rows={2}
              value={tReason}
              onChange={(e) => setTReason(e.target.value)}
              placeholder="Scholarship trial approved after fit call"
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            />
          </div>
        </form>
      </SlideOverDrawer>

      <SlideOverDrawer
        open={fixContactTarget !== null}
        onClose={onCloseFixContact}
        title={`Fix Contact: ${fixContactTarget?.studentName ?? ''}`}
        subtitle="Resolves bounced email / invalid phone alerts and resends active step"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCloseFixContact}
              className="rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="fix-contact-form"
              disabled={fBusy}
              className="rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45] hover:bg-[#d4af37] disabled:opacity-50"
            >
              {fBusy ? 'Saving...' : 'Save & Resend Step'}
            </button>
          </div>
        }
      >
        <form id="fix-contact-form" onSubmit={handleFixContactSubmit} className="space-y-4">
          <FieldErrorList errors={fixErrors} />
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Parent Phone <span className="text-red-600">*</span>
            </label>
            <input
              type="tel"
              required
              value={fPhone}
              onChange={(e) => setFPhone(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm outline-none focus:border-[#08261e]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Parent Email <span className="text-red-600">*</span>
            </label>
            <input
              type="email"
              required
              value={fEmail}
              onChange={(e) => setFEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">Student Phone (Optional)</label>
            <input
              type="tel"
              value={fStudentPhone}
              onChange={(e) => setFStudentPhone(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 font-mono text-sm outline-none focus:border-[#08261e]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Family Timezone <span className="text-red-600">*</span>
            </label>
            <select
              required
              value={fTz}
              onChange={(e) => setFTz(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
            >
              {!COMMON_TIMEZONES.some((tz) => tz.value === fTz) && (
                <option value={fTz}>{fTz}</option>
              )}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 rounded-lg border border-black/10 bg-[#f7f7f3] p-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#0c0c0c]">
                Quiet Hours Start
              </label>
              <Hour12Selector
                value={fQhStart}
                onChange={setFQhStart}
                allowEmpty
                emptyLabel="Global (8:00 PM)"
                ariaLabel="Parent quiet start hour"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#0c0c0c]">
                Quiet Hours End
              </label>
              <Hour12Selector
                value={fQhEnd}
                onChange={setFQhEnd}
                allowEmpty
                emptyLabel="Global (8:00 AM)"
                ariaLabel="Parent quiet end hour"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0c0c0c]">
              Audit Reason <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              minLength={5}
              maxLength={300}
              value={fReason}
              onChange={(e) => setFReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
            />
          </div>
        </form>
      </SlideOverDrawer>

      <SlideOverDrawer
        open={assignTarget !== null}
        onClose={onCloseAssign}
        title={`Assign Advisor: ${assignTarget?.studentName ?? ''}`}
        subtitle="Reassign advisor anytime and optionally email sign-in link + temporary password"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCloseAssign}
              className="rounded-lg border border-black/15 bg-white px-3.5 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="assign-cro-form"
              disabled={assignBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-4 py-2 text-xs font-semibold text-[#002c45] disabled:opacity-50"
            >
              {assignBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{assignBusy ? 'Saving...' : 'Save & Dispatch'}</span>
            </button>
          </div>
        }
      >
        <form id="assign-cro-form" onSubmit={handleAssignSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-[#0c0c0c]">Assigned Advisor (CRO)</label>
            <select
              value={assignCroId}
              onChange={(e) => setAssignCroId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm"
            >
              {cros.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.croCode ? `${c.croCode} · ` : ''}
                  {c.name} ({c.email})
                </option>
              ))}
            </select>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
            <input
              type="checkbox"
              checked={assignSendCreds}
              onChange={(e) => setAssignSendCreds(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#08261e]"
            />
            <div>
              <p className="font-semibold text-[#0c0c0c]">
                Email one-time sign-in link &amp; temporary password
              </p>
              <p className="mt-0.5 text-[11px] text-[#555854]">
                User will be prompted to set their own password in Profile &rarr; Settings on login.
              </p>
            </div>
          </label>

          {assignSendCreds && (
            <div>
              <label className="block font-medium text-[#0c0c0c]">Send Credentials To</label>
              <select
                value={assignTargetRole}
                onChange={(e) => setAssignTargetRole(e.target.value as 'BOTH' | 'STUDENT' | 'PARENT')}
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm"
              >
                <option value="BOTH">Both Parent &amp; Student (where email exists)</option>
                <option value="PARENT">Parent Only</option>
                <option value="STUDENT">Student Only</option>
              </select>
            </div>
          )}

          <div>
            <label className="block font-medium text-[#0c0c0c]">Audit Reason</label>
            <input
              type="text"
              required
              minLength={5}
              value={assignReason}
              onChange={(e) => setAssignReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
            />
          </div>
        </form>
      </SlideOverDrawer>

      <ConfirmModal
        open={resolveAlertTarget !== null}
        onClose={onCloseResolveAlert}
        title="Resolve Needs Attention Item"
        blastRadiusSummary={
          resolveAlertTarget
            ? `Marks ${resolveAlertTarget.category} for ${resolveAlertTarget.studentName} as resolved in the audit log.`
            : ''
        }
        confirmLabel="Mark Resolved"
        onConfirm={async (reason) => {
          if (!resolveAlertTarget) return;
          const res = await apiFetchJson(`/api/ops/needs-attention/${resolveAlertTarget.id}/resolve`, {
            method: 'POST',
            body: { action: 'resolve', reason },
          });
          if (!res.ok) throw new Error(res.errorMessage ?? 'Failed to resolve alert');
          toast.success('Alert resolved');
          await onRefresh();
        }}
      />
    </>
  );
}
