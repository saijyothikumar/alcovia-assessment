'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  FlaskConical,
  GitBranch,
  Timer,
  UserCheck,
} from 'lucide-react';
import { OpsShell, type ShellUser } from '@/components/layout/OpsShell';
import { computeNextQuestionAndPrune, validateQuestionTree, type QuestionTree } from '@/core/dag-rules';
import { extractGoalTagsDeterministic } from '@/core/goal-extractor';
import type { PlaqueNoticeConfig } from '@/db/config-repo';

export interface LabTelemetryProps {
  stageBreakdown: Array<{ stage: string; count: number }>;
  channelStats: Array<{ channel: string; status: string; count: number }>;
  studentsForBrief: Array<{
    id: string;
    studentName: string;
    currentStage: string;
    reminderCount: number;
    parentName: string;
    parentPhone: string;
    parentTimezone: string;
    croName: string;
  }>;
  activeTreeVersion: number;
  activeTree: QuestionTree;
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function LabClient({
  user,
  initialVirtualNowIso,
  initialIsQuietHoursNow,
  initialNeedsAttentionCount,
  initialPlaqueNotice,
  telemetry,
}: {
  user: ShellUser;
  initialVirtualNowIso: string;
  initialIsQuietHoursNow: boolean;
  initialNeedsAttentionCount: number;
  initialPlaqueNotice?: PlaqueNoticeConfig | null;
  telemetry: LabTelemetryProps;
}) {
  // 1. System 1 Goal Extractor
  const [goalText, setGoalText] = useState(
    'Build an AI SaaS product while prepping for JEE Physics and keeping my 30m morning run'
  );
  const extracted = useMemo(() => extractGoalTagsDeterministic(goalText), [goalText]);

  // 2. Contradiction Linter
  const lintReport = useMemo(() => {
    const structural = validateQuestionTree(telemetry.activeTree);
    const shortTextMissingBounds = telemetry.activeTree.nodes.filter(
      (n) => n.type === 'short_text' && !n.maxLength
    );
    const trueBranch = computeNextQuestionAndPrune(telemetry.activeTree, {
      [telemetry.activeTree.startNodeId]: 'tech_ai',
      q_coding_exp: true,
    });
    const falseBranch = computeNextQuestionAndPrune(telemetry.activeTree, {
      [telemetry.activeTree.startNodeId]: 'tech_ai',
      q_coding_exp: false,
    });
    return {
      structural,
      shortTextMissingBounds: shortTextMissingBounds.map((n) => n.id),
      truePathLen: trueBranch.visiblePath.length,
      falsePathLen: falseBranch.visiblePath.length,
    };
  }, [telemetry.activeTree]);

  // 3. CRO Escalation Brief
  const [briefStudentId, setBriefStudentId] = useState(
    telemetry.studentsForBrief[0]?.id ?? ''
  );
  const briefStudent = telemetry.studentsForBrief.find((s) => s.id === briefStudentId) ?? null;

  // 4. 08:00 IST Thundering-Herd Jitter Simulator
  const [cohortSize, setCohortSize] = useState(300);
  const [windowMinutes, setWindowMinutes] = useState(15);

  const herdData = useMemo(() => {
    const buckets = new Array<number>(windowMinutes).fill(0);
    for (let i = 0; i < cohortSize; i++) {
      const idx = deterministicHash(`stu_${i}`) % windowMinutes;
      buckets[idx] = (buckets[idx] ?? 0) + 1;
    }
    const peakJittered = Math.max(...buckets, 0);
    return { buckets, peakJittered, peakUnjittered: cohortSize };
  }, [cohortSize, windowMinutes]);

  const totalStudents = telemetry.stageBreakdown.reduce((acc, r) => acc + r.count, 0);

  return (
    <OpsShell
      user={user}
      virtualNowIso={initialVirtualNowIso}
      isQuietHoursNow={initialIsQuietHoursNow}
      needsAttentionCount={initialNeedsAttentionCount}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-[#0c0c0c]">
            <FlaskConical className="h-5 w-5 text-[#08261e]" />
            Experimental Lab &amp; Reliability Diagnostics
          </h1>
          <p className="text-xs text-[#555854]">
            System 1 low-latency extractors, rule-tree static linter, CRO call briefs,
            08:00 IST herd-jitter simulator, and live funnel telemetry.
          </p>
        </div>

        {/* Row 1: SLA Telemetry + Linter */}
        <div className="grid gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
              <Activity className="h-4 w-4 text-[#08261e]" />
              Live Funnel &amp; Delivery SLA Telemetry ({totalStudents} Active)
            </h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {telemetry.stageBreakdown.map((row) => (
                <div
                  key={row.stage}
                  className="flex items-center justify-between rounded-xl border border-black/10 bg-[#f7f7f3] px-3 py-2 text-xs"
                >
                  <span className="font-mono text-[11px] font-medium text-[#0c0c0c]">
                    {row.stage}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-[#08261e]">
                    {row.count}
                  </span>
                </div>
              ))}
            </div>
            {telemetry.channelStats.length > 0 && (
              <div className="mt-3 border-t border-black/10 pt-3">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#555854]">
                  Channel Outcomes
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {telemetry.channelStats.map((c) => (
                    <span
                      key={`${c.channel}_${c.status}`}
                      className="rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 font-mono text-[11px] text-[#0c0c0c]"
                    >
                      {c.channel}/{c.status}: <strong>{c.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
              <GitBranch className="h-4 w-4 text-[#08261e]" />
              Rule-Tree Contradiction Linter (Tree v{telemetry.activeTreeVersion})
            </h2>
            <div className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 rounded-xl border border-[#08261e]/20 bg-[#08261e]/5 p-3">
                <CheckCircle2 className="h-4 w-4 text-[#08261e]" />
                <span className="font-medium text-[#08261e]">
                  {lintReport.structural.valid
                    ? 'Acyclic, forward-ref free, deterministic DAG passed'
                    : lintReport.structural.errors.join(' | ')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                  <p className="font-mono text-[10px] uppercase text-[#555854]">
                    Exam Prep = True
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#0c0c0c]">
                    {lintReport.truePathLen} visible nodes
                  </p>
                </div>
                <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
                  <p className="font-mono text-[10px] uppercase text-[#555854]">
                    Exam Prep = False
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#0c0c0c]">
                    {lintReport.falsePathLen} visible nodes
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-[#555854]">
                Short-text nodes missing explicit maxLength:{' '}
                <span className="font-mono">
                  {lintReport.shortTextMissingBounds.length === 0
                    ? 'None (100% bounded)'
                    : lintReport.shortTextMissingBounds.join(', ')}
                </span>
              </p>
            </div>
          </section>
        </div>

        {/* Row 2: System 1 Goal Extractor + CRO Brief */}
        <div className="grid gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
              <Cpu className="h-4 w-4 text-[#08261e]" />
              System 1 Student Goal Extractor (&lt; 2ms Deterministic)
            </h2>
            <textarea
              rows={2}
              maxLength={300}
              value={goalText}
              onChange={(e) => setGoalText(e.target.value)}
              className="mt-3 w-full rounded-xl border border-black/15 p-2.5 text-xs outline-none focus:border-[#08261e]"
            />
            <div className="mt-3 space-y-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
              <p>
                <span className="font-semibold">Suggested Tracks:</span>{' '}
                <span className="font-mono text-[#08261e]">{extracted.tracks.join(', ')}</span>
              </p>
              <p>
                <span className="font-semibold">Drive Habits:</span>{' '}
                <span className="font-mono text-[#08261e]">{extracted.habits.join(', ')}</span>
              </p>
              <p>
                <span className="font-semibold">Urgency Tier:</span>{' '}
                <span className="font-mono">{extracted.urgency}</span>
              </p>
              <p className="text-[11px] text-[#555854]">
                Privacy Contract: raw reflection prose remains student-private; only structural
                track tags inform mentor matching.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
                <UserCheck className="h-4 w-4 text-[#08261e]" />
                CRO Call Brief Synthesizer
              </h2>
              <select
                value={briefStudentId}
                onChange={(e) => setBriefStudentId(e.target.value)}
                className="max-w-[200px] rounded-lg border border-black/15 bg-[#f7f7f3] px-2 py-1 text-xs outline-none"
              >
                {telemetry.studentsForBrief.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.studentName}
                  </option>
                ))}
              </select>
            </div>

            {briefStudent ? (
              <div className="mt-3 space-y-2 rounded-xl border border-black/10 bg-[#f7f7f3] p-3.5 text-xs">
                <p className="font-semibold text-[#0c0c0c]">
                  {briefStudent.studentName} · Stage:{' '}
                  <span className="font-mono text-[#08261e]">{briefStudent.currentStage}</span>
                </p>
                <p className="text-[#333633]">
                  Parent: {briefStudent.parentName} ({briefStudent.parentPhone}, TZ:{' '}
                  {briefStudent.parentTimezone}) · Assigned CRO: {briefStudent.croName}
                </p>
                <p className="text-[#333633]">
                  Reminders dispatched: <span className="font-mono">{briefStudent.reminderCount}</span>
                </p>
                <p className="rounded-lg border border-black/10 bg-white p-2.5 italic text-[#333633]">
                  Suggested opener: &ldquo;Hi {briefStudent.parentName}, calling from Org Ops
                  to help get {briefStudent.studentName}&apos;s onboarding link settled smoothly in
                  under a minute.&rdquo;
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-[#555854]">No students available.</p>
            )}
          </section>
        </div>

        {/* Row 3: 8:00 AM IST Morning Herd Jitter Simulator */}
        <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#0c0c0c]">
                <Timer className="h-4 w-4 text-[#08261e]" />
                8:00 AM IST Thundering-Herd Jitter Simulator
              </h2>
              <p className="text-xs text-[#555854]">
                Demonstrates peak load drop when quiet-hour wakeups stagger across a bounded
                morning window instead of spiking at 8:00 AM IST.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-2">
                <span>Cohort: {cohortSize}</span>
                <input
                  type="range"
                  min={50}
                  max={1000}
                  step={50}
                  value={cohortSize}
                  onChange={(e) => setCohortSize(Number(e.target.value))}
                  className="accent-[#08261e]"
                />
              </label>
              <label className="flex items-center gap-2">
                <span>Window: {windowMinutes}m</span>
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={5}
                  value={windowMinutes}
                  onChange={(e) => setWindowMinutes(Number(e.target.value))}
                  className="accent-[#08261e]"
                />
              </label>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
              <p className="font-mono text-[10px] uppercase text-[#555854]">
                Naive 08:00:00 Burst
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-red-700">
                {herdData.peakUnjittered} jobs/min
              </p>
            </div>
            <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
              <p className="font-mono text-[10px] uppercase text-[#555854]">
                Jittered Peak Load
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#08261e]">
                {herdData.peakJittered} jobs/min
              </p>
            </div>
            <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
              <p className="font-mono text-[10px] uppercase text-[#555854]">
                Peak Reduction
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#08261e]">
                {Math.round((1 - herdData.peakJittered / herdData.peakUnjittered) * 100)}%
              </p>
            </div>
          </div>

          <div className="mt-4 flex h-24 items-end gap-1 rounded-xl border border-black/10 bg-[#f7f7f3] p-3">
            {herdData.buckets.map((cnt, idx) => {
              const pct = herdData.peakJittered > 0 ? Math.round((cnt / herdData.peakJittered) * 100) : 0;
              return (
                <div
                  key={idx}
                  title={`8:${String(idx).padStart(2, '0')} AM IST: ${cnt} jobs`}
                  className="flex-1 rounded-t bg-[#08261e]/80 transition-all hover:bg-[#eabf36]"
                  style={{ height: `${Math.max(8, pct)}%` }}
                />
              );
            })}
          </div>
        </section>
      </div>
    </OpsShell>
  );
}
