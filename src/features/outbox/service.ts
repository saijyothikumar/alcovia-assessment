import crypto from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { logServerEvent } from '../../core/logger';
import { assertValidTransition, type StudentStage } from '../../core/state-machine';
import { getDbVirtualClock, setDbClockOffsetMs } from '../../db/clock-repo';
import { getActiveConfig } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import {
  type AnyChannel,
  type ClaimedJobRow,
  executeClaimedOutboxJob,
  type OutboxStudentContext,
} from './job-runner';

export type { AnyChannel };

export interface DrainSummary {
  reclaimed: number;
  claimed: number;
  sent: number;
  deferredQuietHours: number;
  coalesced: number;
  retriedOrFallback: number;
  deadLettered: number;
  superseded: number;
}

export interface OutboxEnqueueItem {
  jobType: string;
  expectedStage: StudentStage;
  channelFallbackChain: AnyChannel[];
  recipientRole: 'PARENT' | 'STUDENT' | 'CRO';
  payload: Record<string, unknown>;
  runAt: Date;
  maxAttempts?: number;
  dedupKey?: string;
}

export async function transitionStudentStageAndEnqueue(
  tx: TransactionSql,
  params: {
    studentId: string;
    fromStage: StudentStage | null;
    toStage: StudentStage;
    triggerSource: string;
    actorId: string;
    reason: string;
    now: Date;
    cancelPriorQueuedJobs?: boolean;
    resetReminderCount?: boolean;
    clearPaused?: boolean;
    jobs?: OutboxEnqueueItem[];
  }
): Promise<void> {
  const [live] = await tx<{ current_stage: StudentStage; reminder_count: number; automation_paused: boolean }[]>`
    SELECT current_stage, reminder_count, automation_paused
    FROM students WHERE id = ${params.studentId} FOR UPDATE;
  `;
  if (!live) throw new Error(`Student not found: ${params.studentId}`);

  if (params.fromStage !== null) {
    if (live.current_stage !== params.fromStage) {
      const err = new Error(`Stage CAS mismatch: expected ${params.fromStage}, found ${live.current_stage}`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    assertValidTransition(live.current_stage, params.toStage);
  }

  await tx`
    UPDATE students
    SET current_stage = ${params.toStage},
        stage_entered_at = ${params.now},
        reminder_count = ${params.resetReminderCount ? 0 : live.reminder_count},
        automation_paused = ${params.clearPaused ? false : live.automation_paused},
        paused_at = ${params.clearPaused ? null : tx`paused_at`}
    WHERE id = ${params.studentId};
  `;

  await tx`
    INSERT INTO stage_transitions (student_id, from_stage, to_stage, trigger_source, actor_id, reason, occurred_at)
    VALUES (${params.studentId}, ${params.fromStage}, ${params.toStage}, ${params.triggerSource}, ${params.actorId}, ${params.reason}, ${params.now});
  `;

  if (params.cancelPriorQueuedJobs) {
    await tx`
      UPDATE outbox_jobs
      SET status = 'superseded', completed_at = ${params.now}, last_error = COALESCE(last_error, 'Superseded by stage transition')
      WHERE student_id = ${params.studentId} AND status IN ('queued', 'paused');
    `;
  }

  for (const job of params.jobs ?? []) {
    if (job.dedupKey) {
      await tx`
        INSERT INTO outbox_jobs (
          student_id, job_type, expected_stage, channel_fallback_chain, channel_attempt_index,
          recipient_role, payload, status, attempts, max_attempts, run_at, created_at, dedup_key
        )
        VALUES (
          ${params.studentId}, ${job.jobType}, ${job.expectedStage}, ${tx.json(job.channelFallbackChain as never)}, 0,
          ${job.recipientRole}, ${tx.json(job.payload as never)}, 'queued', 0, ${job.maxAttempts ?? 3},
          ${job.runAt}, ${params.now}, ${job.dedupKey}
        )
        ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING;
      `;
    } else {
      await tx`
        INSERT INTO outbox_jobs (
          student_id, job_type, expected_stage, channel_fallback_chain, channel_attempt_index,
          recipient_role, payload, status, attempts, max_attempts, run_at, created_at
        )
        VALUES (
          ${params.studentId}, ${job.jobType}, ${job.expectedStage}, ${tx.json(job.channelFallbackChain as never)}, 0,
          ${job.recipientRole}, ${tx.json(job.payload as never)}, 'queued', 0, ${job.maxAttempts ?? 3},
          ${job.runAt}, ${params.now}
        );
      `;
    }
  }
}

export async function reclaimStaleLeases(sql: Sql, now: Date): Promise<number> {
  return sql.begin(async (tx) => {
    const stale = await tx<{ id: string; student_id: string; attempts: number; max_attempts: number }[]>`
      UPDATE outbox_jobs
      SET attempts = attempts + 1,
          status = CASE WHEN attempts + 1 < max_attempts THEN 'queued' ELSE 'dead_letter' END,
          locked_until = NULL,
          locked_by = NULL,
          last_error = COALESCE(last_error, 'Lease expired (worker crash recovery)'),
          completed_at = CASE WHEN attempts + 1 >= max_attempts THEN ${now} ELSE NULL END
      WHERE status = 'running' AND locked_until IS NOT NULL AND locked_until <= ${now}
      RETURNING id, student_id, attempts, max_attempts;
    `;
    for (const row of stale) {
      if (row.attempts >= row.max_attempts) {
        await tx`
          INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
          VALUES (${row.student_id}, 'OUTBOX_DEAD_LETTER', 'HIGH', 'Outbox job exhausted retries after worker lease recovery', ${tx.json({ jobId: row.id } as never)}, 'open', ${now})
          ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed') DO UPDATE SET summary = EXCLUDED.summary, status = 'open';
        `;
      }
    }
    return stale.length;
  });
}

async function escalateToCro(
  tx: TransactionSql,
  params: {
    studentId: string;
    currentStage: StudentStage;
    stageEnteredAt: Date;
    reminderCount: number;
    maxReminders: number;
    now: Date;
    triggerSource: string;
    reason: string;
  }
): Promise<void> {
  if (params.currentStage === 'ESCALATED_TO_CRO' || params.currentStage === 'ARCHIVED') return;

  await transitionStudentStageAndEnqueue(tx, {
    studentId: params.studentId,
    fromStage: params.currentStage,
    toStage: 'ESCALATED_TO_CRO',
    triggerSource: params.triggerSource,
    actorId: 'system-scheduler',
    reason: params.reason,
    now: params.now,
    cancelPriorQueuedJobs: true,
    jobs: [
      {
        jobType: 'CRO_ESCALATION_ALERT',
        expectedStage: 'ESCALATED_TO_CRO',
        channelFallbackChain: ['cro_inbox', 'email'],
        recipientRole: 'CRO',
        payload: { bypassQuietHours: true, attemptNumber: params.reminderCount },
        runAt: params.now,
        dedupKey: `cro_esc:${params.studentId}:${params.stageEnteredAt.getTime()}`,
      },
    ],
  });

  await tx`
    INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
    VALUES (
      ${params.studentId}, 'MAX_REMINDERS_ESCALATED', 'CRITICAL', ${params.reason},
      ${tx.json({ stage: params.currentStage, remindersSent: params.reminderCount, maxReminders: params.maxReminders } as never)},
      'open', ${params.now}
    )
    ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed')
    DO UPDATE SET summary = EXCLUDED.summary, severity = 'CRITICAL', status = 'open';
  `;
}

export async function drainOutboxBatch(
  sql: Sql,
  now: Date,
  workerId = `worker_${crypto.randomBytes(4).toString('hex')}`,
  maxBatch = 25
): Promise<DrainSummary> {
  const summary: DrainSummary = { reclaimed: 0, claimed: 0, sent: 0, deferredQuietHours: 0, coalesced: 0, retriedOrFallback: 0, deadLettered: 0, superseded: 0 };
  summary.reclaimed = await reclaimStaleLeases(sql, now);

  const leaseUntil = new Date(now.getTime() + 30_000);
  const claimed = await sql.begin(async (tx) => {
    const due = await tx<ClaimedJobRow[]>`
      SELECT id, student_id, job_type, expected_stage, channel_fallback_chain,
             channel_attempt_index, recipient_role, payload, attempts, max_attempts, run_at
      FROM outbox_jobs
      WHERE status = 'queued' AND run_at <= ${now}
      ORDER BY run_at ASC, id ASC LIMIT ${maxBatch} FOR UPDATE SKIP LOCKED;
    `;
    if (due.length === 0) return [];
    const ids = due.map((d) => d.id);
    await tx`
      UPDATE outbox_jobs SET status = 'running', locked_until = ${leaseUntil}, locked_by = ${workerId}
      WHERE id = ANY(${ids}::uuid[]);
    `;
    return due.map((d) => ({
      ...d,
      channel_fallback_chain: parseJsonColumn<AnyChannel[]>(d.channel_fallback_chain),
      payload: parseJsonColumn<Record<string, unknown>>(d.payload),
    }));
  });

  summary.claimed = claimed.length;
  if (claimed.length === 0) return summary;

  const { config } = await getActiveConfig(sql);
  const coalescedAwayIds = new Set<string>();
  const batchGroups = new Map<string, string[]>();
  for (const job of claimed) {
    if (job.job_type === 'STAGE3_REMINDER' || job.job_type === 'STAGE4_REMINDER' || job.job_type.includes('NUDGE')) {
      const tonePart = typeof job.payload.tone === 'string' ? `:${job.payload.tone}` : '';
      const key = `${job.student_id}:${job.recipient_role}:${job.job_type}:${job.expected_stage}${tonePart}`;
      const list = batchGroups.get(key) ?? [];
      list.push(job.id);
      batchGroups.set(key, list);
    }
  }
  const mergedPeersByPrimaryId = new Map<string, string[]>();
  for (const ids of batchGroups.values()) {
    if (ids.length > 1) {
      const [primaryId, ...rest] = ids;
      mergedPeersByPrimaryId.set(primaryId!, rest);
      for (const id of rest) coalescedAwayIds.add(id);
    }
  }

  const uniqueStudentIds = Array.from(new Set(claimed.map((j) => j.student_id)));
  const contextRows = uniqueStudentIds.length > 0
    ? await sql<OutboxStudentContext[]>`
        SELECT
          s.id AS student_id, s.public_code, s.student_name, s.student_phone, s.student_email,
          s.current_stage, s.stage_entered_at, s.automation_paused, s.reminder_count,
          p.id AS parent_id, p.name AS parent_name, p.phone AS parent_phone,
          p.email AS parent_email, p.timezone AS parent_timezone,
          COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS quiet_hours_override,
          c.id AS cro_id, c.name AS cro_name, c.email AS cro_email, c.phone AS cro_phone
        FROM students s
        JOIN parents p ON p.id = s.parent_id
        LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
        JOIN cros c ON c.id = s.assigned_cro_id
        WHERE s.id = ANY(${uniqueStudentIds}::uuid[]);
      `
    : [];
  const contextByStudentId = new Map(contextRows.map((r) => [r.student_id, r]));

  for (const job of claimed) {
    if (coalescedAwayIds.has(job.id)) continue;
    const outcome = await executeClaimedOutboxJob(
      sql,
      job,
      mergedPeersByPrimaryId.get(job.id) ?? [],
      contextByStudentId.get(job.student_id),
      config,
      workerId,
      now,
      escalateToCro
    );
    summary.sent += outcome.sent;
    summary.deferredQuietHours += outcome.deferredQuietHours;
    summary.coalesced += outcome.coalesced;
    summary.retriedOrFallback += outcome.retriedOrFallback;
    summary.deadLettered += outcome.deadLettered;
    summary.superseded += outcome.superseded;
  }

  logServerEvent('info', 'outbox_drain_completed', { ...summary, workerId });
  return summary;
}

export async function stepFastForwardClock(
  sql: Sql,
  targetVirtualDate: Date,
  maxSteps = 120
): Promise<{ virtualNowIso: string; stepsExecuted: number; truncated: boolean; totals: DrainSummary }> {
  const currentNow = (await getDbVirtualClock(sql)).now();
  if (targetVirtualDate.getTime() < currentNow.getTime()) {
    throw new Error('Cannot fast-forward backwards; use reset to return to real time');
  }

  const totals: DrainSummary = { reclaimed: 0, claimed: 0, sent: 0, deferredQuietHours: 0, coalesced: 0, retriedOrFallback: 0, deadLettered: 0, superseded: 0 };
  let stepsExecuted = 0;
  let truncated = false;
  let lastClockTime = currentNow;

  for (let step = 0; step < maxSteps; step++) {
    const [nextDue] = await sql<{ due_at: Date | null }[]>`
      SELECT LEAST(
        (SELECT MIN(run_at) FROM outbox_jobs WHERE status = 'queued' AND run_at <= ${targetVirtualDate}),
        (SELECT MIN(locked_until) FROM outbox_jobs WHERE status = 'running' AND locked_until IS NOT NULL AND locked_until <= ${targetVirtualDate})
      ) AS due_at;
    `;
    if (!nextDue?.due_at) break;

    const stepTime = new Date(Math.min(targetVirtualDate.getTime(), Math.max(lastClockTime.getTime(), nextDue.due_at.getTime())));
    await setDbClockOffsetMs(sql, stepTime.getTime() - Date.now());
    lastClockTime = stepTime;

    const res = await drainOutboxBatch(sql, stepTime, `ff_step_${step}`);
    totals.reclaimed += res.reclaimed;
    totals.claimed += res.claimed;
    totals.sent += res.sent;
    totals.deferredQuietHours += res.deferredQuietHours;
    totals.coalesced += res.coalesced;
    totals.retriedOrFallback += res.retriedOrFallback;
    totals.deadLettered += res.deadLettered;
    totals.superseded += res.superseded;
    stepsExecuted++;
  }

  if (stepsExecuted >= maxSteps) {
    const [rem] = await sql<{ due_at: Date | null }[]>`
      SELECT LEAST(
        (SELECT MIN(run_at) FROM outbox_jobs WHERE status = 'queued' AND run_at <= ${targetVirtualDate}),
        (SELECT MIN(locked_until) FROM outbox_jobs WHERE status = 'running' AND locked_until IS NOT NULL AND locked_until <= ${targetVirtualDate})
      ) AS due_at;
    `;
    truncated = Boolean(rem?.due_at);
  }

  if (!truncated) {
    await setDbClockOffsetMs(sql, targetVirtualDate.getTime() - Date.now());
    lastClockTime = targetVirtualDate;
  }

  return { virtualNowIso: lastClockTime.toISOString(), stepsExecuted, truncated, totals };
}
