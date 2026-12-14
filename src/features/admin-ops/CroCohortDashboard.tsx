'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Users } from 'lucide-react';
import { SafeTooltip } from '@/components/ui/SafeTooltip';
import { formatHour12h } from '@/lib/brand';

export interface CroWorkloadItem {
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
}

export function CroCohortDashboard({
  userRole,
  workload,
  selectedCroId,
  onSelectCro,
}: {
  userRole: 'ADMIN' | 'CRO';
  workload: CroWorkloadItem[];
  selectedCroId?: string | null;
  onSelectCro?: (croId: string | null) => void;
}) {
  if (workload.length === 0) return null;

  if (userRole === 'CRO') {
    const mine = workload[0]!;
    return (
      <section className="rounded-xl border border-black/10 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#08261e]" />
            <h2 className="text-sm font-semibold text-[#0c0c0c]">My Assigned Cohort</h2>
            <SafeTooltip content="Customer Relations Officer (CRO) portfolio summary across assigned students">
              <span className="cursor-help text-xs text-[#555854] underline decoration-dotted">
                {mine.croName} {mine.croCode ? `(${mine.croCode})` : ''}
              </span>
            </SafeTooltip>
          </div>
          <span className="font-mono text-xs text-[#555854]">
            {mine.totalStudents} / {mine.maxCapacity ?? 25} capacity
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
            <p className="text-[11px] font-medium text-[#555854]">Total Assigned</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#0c0c0c]">
              {mine.totalStudents}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-emerald-900">
              <CheckCircle2 className="h-3.5 w-3.5" /> Active On Track
            </p>
            <p className="mt-1 font-mono text-xl font-semibold text-emerald-900">
              {mine.activeCount}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-amber-900">
              <Clock className="h-3.5 w-3.5" /> In Onboarding
            </p>
            <p className="mt-1 font-mono text-xl font-semibold text-amber-900">
              {mine.onboardingCount}
            </p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-red-800">
              <AlertTriangle className="h-3.5 w-3.5" /> Escalated / Attention
            </p>
            <p className="mt-1 font-mono text-xl font-semibold text-red-800">
              {mine.attentionCount}
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-black/10 bg-white p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[#08261e]" />
          <h2 className="text-sm font-semibold text-[#0c0c0c]">
            Advisor (CRO) Workload &amp; Health
          </h2>
          {selectedCroId && onSelectCro && (
            <button
              type="button"
              onClick={() => onSelectCro(null)}
              className="cursor-pointer rounded-md border border-[#08261e]/25 bg-[#08261e]/5 px-2 py-0.5 text-[11px] font-semibold text-[#08261e] hover:bg-[#08261e]/10"
            >
              Show All Advisors
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#555854]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Active
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Onboarding
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Escalated / Alerts
          </span>
        </div>
      </div>

      <div className="grid max-h-52 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
        {workload.map((c) => {
          const isSelected = selectedCroId === c.croId;
          return (
            <button
              key={c.croId}
              type="button"
              onClick={() => onSelectCro?.(isSelected ? null : c.croId)}
              className={`cursor-pointer rounded-xl border p-3 text-left text-xs transition ${
                isSelected
                  ? 'border-[#08261e] bg-[#08261e]/5 ring-1 ring-[#08261e]'
                  : 'border-black/10 bg-[#f7f7f3] hover:border-[#08261e]/40 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {c.croCode && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#08261e]">
                        {c.croCode}
                      </span>
                    )}
                    <span className="truncate font-semibold text-[#0c0c0c]">{c.croName}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-[#555854]">
                    Shift: {formatHour12h(c.shiftStartHour ?? 9)} - {formatHour12h(c.shiftEndHour ?? 19)} IST
                  </p>
                </div>
                <span className="shrink-0 rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#08261e]">
                  {c.totalStudents}/{c.maxCapacity ?? 25}
                </span>
              </div>
              <div className="mt-2.5 flex items-center gap-2 font-mono text-[11px]">
                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-900">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  {c.activeCount}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-900">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  {c.onboardingCount}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-red-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                  {c.attentionCount}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
