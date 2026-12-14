'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  HelpCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetchJson } from '@/lib/api-client';
import type { NeedsAttentionItem, OpsOverviewData, OverviewStudent } from './OpsCockpitClient';

interface OpsAlertsPanelProps {
  parentChangeRequests: NonNullable<OpsOverviewData['parentChangeRequests']>;
  supportTickets: NonNullable<OpsOverviewData['supportTickets']>;
  needsAttention: NeedsAttentionItem[];
  students: OverviewStudent[];
  onSelectStudent: (studentId: string) => void;
  onOpenFixContact: (student: OverviewStudent) => void;
  onSnoozeAlert: (alert: NeedsAttentionItem) => Promise<void>;
  onResolveAlert: (alert: NeedsAttentionItem) => void;
  onRefresh: () => Promise<void>;
}

/**
 * Collapsible parent-change approvals, support inbox, and Needs Attention triage strip.
 */
export function OpsAlertsPanel({
  parentChangeRequests,
  supportTickets,
  needsAttention,
  students,
  onSelectStudent,
  onOpenFixContact,
  onSnoozeAlert,
  onResolveAlert,
  onRefresh,
}: OpsAlertsPanelProps) {
  const [requestsOpen, setRequestsOpen] = useState(true);
  const [ticketsOpen, setTicketsOpen] = useState(false);

  async function decideParentChange(id: string, decision: 'approve' | 'reject') {
    const reason =
      decision === 'approve'
        ? 'Advisor approved parent contact update'
        : 'Advisor declined unverified parent change';
    const res = await apiFetchJson(`/api/ops/parent-changes/${id}`, {
      method: 'POST',
      body: { decision, reason },
    });
    if (!res.ok) {
      toast.error(res.errorMessage ?? `Failed to ${decision} request`);
      return;
    }
    if (decision === 'approve') {
      toast.success('Parent contact updated');
    } else {
      toast.info('Request declined');
    }
    await onRefresh();
  }

  async function resolveTicket(ticketId: string) {
    const res = await apiFetchJson('/api/support', {
      method: 'PATCH',
      body: {
        ticketId,
        status: 'resolved',
        resolutionNote: 'Resolved from Ops Cockpit',
      },
    });
    if (!res.ok) {
      toast.error(res.errorMessage ?? 'Failed to resolve support ticket');
      return;
    }
    toast.success('Support ticket resolved');
    await onRefresh();
  }

  return (
    <>
      {parentChangeRequests.length > 0 && (
        <section className="rounded-xl border border-black/10 bg-white p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setRequestsOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#0c0c0c]"
          >
            <span>Pending Parent-Change Approvals ({parentChangeRequests.length})</span>
            {requestsOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {requestsOpen && (
            <div className="mt-3 space-y-2">
              {parentChangeRequests.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-black/10 bg-[#f7f7f3] p-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#0c0c0c]">
                      {r.studentName} (#{r.publicCode}) &rarr; {r.proposedParentName} ({r.relationship})
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#555854]">
                      {r.proposedParentPhone} · {r.proposedParentEmail} · &ldquo;{r.reason}&rdquo;
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void decideParentChange(r.id, 'approve')}
                      className="cursor-pointer rounded-md bg-[#08261e] px-2.5 py-1 text-[11px] font-semibold text-[#eabf36]"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void decideParentChange(r.id, 'reject')}
                      className="cursor-pointer rounded-md border border-black/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#555854]"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {supportTickets.length > 0 && (
        <section className="rounded-xl border border-black/10 bg-white p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setTicketsOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-[#0c0c0c]"
          >
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="h-4 w-4 text-[#08261e]" />
              <span>Support Inbox ({supportTickets.length})</span>
            </span>
            {ticketsOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {ticketsOpen && (
            <div className="mt-3 space-y-2">
              {supportTickets.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-black/10 bg-[#f7f7f3] p-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#0c0c0c]">
                      {t.subject} <span className="font-normal text-[#555854]">({t.requesterRole})</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#555854]">
                      {t.requesterName} · {t.requesterEmail}
                    </p>
                    <p className="mt-1 text-xs text-[#0c0c0c]">{t.message}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resolveTicket(t.id)}
                    className="cursor-pointer rounded-md border border-black/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#08261e] hover:bg-emerald-50"
                  >
                    Mark Resolved
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {needsAttention.length > 0 && (
        <section className="rounded-xl border border-amber-300/80 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              <h2 className="text-sm font-semibold text-[#0c0c0c]">
                Needs Attention ({needsAttention.length})
              </h2>
              <span className="text-xs text-[#555854]">
                Failed sends, bounced emails, invalid numbers, escalations &amp; lockouts
              </span>
            </div>
          </div>
          <div className="grid max-h-48 grid-cols-1 gap-2.5 overflow-y-auto pr-1 md:grid-cols-2">
            {needsAttention.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-black/10 bg-[#f7f7f3] p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        item.severity === 'CRITICAL'
                          ? 'bg-red-700 text-white'
                          : 'bg-amber-200 text-amber-950'
                      }`}
                    >
                      {item.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectStudent(item.studentId)}
                      className="truncate text-xs font-semibold text-[#08261e] hover:underline"
                    >
                      {item.studentName}
                    </button>
                    <span className="font-mono text-[10px] text-[#555854]">{item.category}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#0c0c0c]">{item.summary}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {(item.category === 'BOUNCED_EMAIL' || item.category === 'INVALID_PHONE') && (
                    <button
                      type="button"
                      onClick={() => {
                        const s = students.find((st) => st.id === item.studentId);
                        if (s) onOpenFixContact(s);
                      }}
                      className="rounded-md bg-[#08261e] px-2 py-1 text-[11px] font-medium text-[#eabf36] hover:bg-[#04160f]"
                    >
                      Fix Contact
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void onSnoozeAlert(item)}
                    className="rounded-md border border-black/15 bg-white px-2 py-1 text-[11px] font-medium text-[#0c0c0c] hover:bg-[#f7f7f3]"
                  >
                    Snooze 4h
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolveAlert(item)}
                    className="rounded-md border border-black/15 bg-white px-2 py-1 text-[11px] font-medium text-[#08261e] hover:bg-emerald-50"
                  >
                    Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
