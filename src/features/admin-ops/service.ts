import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import { computeResumeRunAt, isInQuietHours, resolveQuietHours } from '../../core/quiet-hours';
import { generateOpaqueToken, hashToken, type SessionClaims } from '../../core/security';
import { type StudentStage } from '../../core/state-machine';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig, getActiveQuestionTree } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { drainOutboxBatch } from '../outbox/service';
export { getStudentDetail } from './student-detail';

export async function getOpsShellMeta(sql: Sql, claims: SessionClaims) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const isQuietNow = isInQuietHours(now, configRow.config.quietHours);
  const croFilter = claims.role === 'CRO' ? claims.croId ?? null : null;

  const [attRow] = await sql<{ cnt: string }[]>`
    SELECT COUNT(*)::text AS cnt
    FROM needs_attention na
    JOIN students s ON s.id = na.student_id
    WHERE s.archived_at IS NULL
      AND (na.status = 'open' OR (na.status = 'snoozed' AND (na.snoozed_until IS NULL OR na.snoozed_until <= ${now})))
      ${croFilter ? sql`AND s.assigned_cro_id = ${croFilter}` : sql``};
  `;

  return {
    virtualNowIso: now.toISOString(),
    isQuietHoursNow: isQuietNow,
    needsAttentionCount: Number(attRow?.cnt ?? '0'),
    config: configRow.config,
  };
}

function assertActorScope(claims: SessionClaims, studentAssignedCroId: string): void {
  if (claims.role === 'ADMIN') return;
  if (claims.role === 'CRO' && claims.croId && claims.croId === studentAssignedCroId) return;
  const err = new Error('Forbidden: student is outside your assigned CRO scope');
  (err as Error & { statusCode?: number }).statusCode = 403;
  throw err;
}

export async function getOpsOverview(sql: Sql, claims: SessionClaims) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const isQuietNow = isInQuietHours(now, configRow.config.quietHours);

  if (claims.role === 'CRO' && !claims.croId) {
    const err = new Error('Forbidden: CRO account is missing an assigned CRO profile');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  const croFilter = claims.role === 'CRO' ? claims.croId! : null;

  const students = await sql<{
    id: string;
    public_code: string;
    student_name: string;
    student_phone: string | null;
    student_email: string | null;
    grade: string | null;
    enrollment_tier: 'trial' | 'paid';
    current_stage: StudentStage;
    stage_entered_at: Date;
    automation_paused: boolean;
    reminder_count: number;
    tree_version_pinned: number;
    streak_days: number;
    streak_freezes: number;
    parent_id: string;
    parent_name: string;
    parent_phone: string;
    parent_email: string;
    parent_timezone: string;
    parent_quiet_hours_override: Record<string, unknown> | null;
    assigned_cro_id: string;
    cro_name: string;
    next_run_at: Date | null;
    next_job_type: string | null;
    open_attention_count: string;
  }[]>`
    SELECT
      s.id, s.public_code, s.student_name, s.student_phone, s.student_email,
      s.grade, s.enrollment_tier,
      s.current_stage, s.stage_entered_at, s.automation_paused, s.reminder_count,
      s.tree_version_pinned, s.streak_days, s.streak_freezes,
      p.id AS parent_id, p.name AS parent_name, p.phone AS parent_phone,
      p.email AS parent_email, p.timezone AS parent_timezone,
      COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS parent_quiet_hours_override,
      c.id AS assigned_cro_id, c.name AS cro_name,
      next_oj.run_at AS next_run_at,
      next_oj.job_type AS next_job_type,
      COALESCE(att.open_cnt, '0') AS open_attention_count
    FROM students s
    JOIN parents p ON p.id = s.parent_id
    LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
    JOIN cros c ON c.id = s.assigned_cro_id
    LEFT JOIN LATERAL (
      SELECT oj.run_at, oj.job_type
      FROM outbox_jobs oj
      WHERE oj.student_id = s.id AND oj.status = 'queued'
      ORDER BY oj.run_at ASC
      LIMIT 1
    ) next_oj ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::text AS open_cnt
      FROM needs_attention na
      WHERE na.student_id = s.id
        AND (
          na.status = 'open'
          OR (na.status = 'snoozed' AND (na.snoozed_until IS NULL OR na.snoozed_until <= ${now}))
        )
    ) att ON true
    WHERE s.archived_at IS NULL
      ${croFilter ? sql`AND s.assigned_cro_id = ${croFilter}` : sql``}
    ORDER BY s.stage_entered_at DESC
    LIMIT 200;
  `;

  const needsAttention = await sql<{
    id: string;
    student_id: string;
    student_name: string;
    parent_phone: string;
    parent_email: string;
    category: string;
    severity: string;
    summary: string;
    status: string;
    snoozed_until: Date | null;
    created_at: Date;
  }[]>`
    SELECT
      na.id, na.student_id, s.student_name, p.phone AS parent_phone, p.email AS parent_email,
      na.category, na.severity, na.summary, na.status, na.snoozed_until, na.created_at
    FROM needs_attention na
    JOIN students s ON s.id = na.student_id
    JOIN parents p ON p.id = s.parent_id
    WHERE s.archived_at IS NULL
      AND (na.status = 'open' OR (na.status = 'snoozed' AND (na.snoozed_until IS NULL OR na.snoozed_until <= ${now})))
      ${croFilter ? sql`AND s.assigned_cro_id = ${croFilter}` : sql``}
    ORDER BY
      CASE na.severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END ASC,
      na.created_at DESC;
  `;

  const croStatsRows = await sql<{
    cro_id: string;
    cro_code: string | null;
    cro_name: string;
    cro_email: string;
    max_capacity: number;
    shift_start_hour: number;
    shift_end_hour: number;
    total_students: string;
    active_count: string;
    onboarding_count: string;
    attention_count: string;
  }[]>`
    SELECT
      c.id AS cro_id,
      c.cro_code,
      c.name AS cro_name,
      c.email AS cro_email,
      c.max_capacity,
      c.shift_start_hour,
      c.shift_end_hour,
      COUNT(s.id)::text AS total_students,
      COUNT(s.id) FILTER (WHERE s.current_stage IN ('ACTIVE_ENGAGED', 'ADAPTIVE_ONBOARDED', 'FIRST_LOGIN_DONE'))::text AS active_count,
      COUNT(s.id) FILTER (WHERE s.current_stage IN ('TRIGGERED', 'PARENT_LINK_SENT', 'PARENT_FORM_COMPLETED', 'APK_LINK_SENT', 'APP_INSTALLED'))::text AS onboarding_count,
      COUNT(s.id) FILTER (
        WHERE s.current_stage = 'ESCALATED_TO_CRO'
          OR EXISTS (
            SELECT 1 FROM needs_attention na
            WHERE na.student_id = s.id AND na.status = 'open'
          )
      )::text AS attention_count
    FROM cros c
    LEFT JOIN students s ON s.assigned_cro_id = c.id AND s.archived_at IS NULL
    WHERE c.active = true
      ${croFilter ? sql`AND c.id = ${croFilter}` : sql``}
    GROUP BY c.id, c.cro_code, c.name, c.email, c.max_capacity, c.shift_start_hour, c.shift_end_hour
    ORDER BY COUNT(s.id) DESC, c.name ASC;
  `;

  const [secondaryRow] = await sql<{
    archived_students: Array<{ id: string; public_code: string; student_name: string; current_stage: string; cro_name: string; archived_at: string }>;
    pending_parent_changes: Array<{ id: string; student_id: string; student_name: string; public_code: string; proposed_parent_name: string; proposed_parent_phone: string; proposed_parent_email: string; relationship: string; reason: string; created_at: string }>;
    support_tickets: Array<{ id: string; requester_name: string; requester_email: string; requester_role: string; subject: string; message: string; status: string; created_at: string }>;
  }[]>`
    SELECT
      CASE WHEN ${claims.role === 'ADMIN'} THEN COALESCE((
        SELECT json_agg(row_to_json(ar))
        FROM (
          SELECT s.id, s.public_code, s.student_name, s.current_stage, c.name AS cro_name, s.archived_at
          FROM students s JOIN cros c ON c.id = s.assigned_cro_id
          WHERE s.archived_at IS NOT NULL
          ORDER BY s.archived_at DESC LIMIT 30
        ) ar
      ), '[]'::json) ELSE '[]'::json END AS archived_students,
      COALESCE((
        SELECT json_agg(row_to_json(pc))
        FROM (
          SELECT pcr.id, pcr.student_id, s.student_name, s.public_code,
                 pcr.proposed_parent_name, pcr.proposed_parent_phone, pcr.proposed_parent_email,
                 pcr.relationship, pcr.reason, pcr.created_at
          FROM parent_change_requests pcr
          JOIN students s ON s.id = pcr.student_id
          WHERE pcr.status = 'pending' AND s.archived_at IS NULL
            ${croFilter ? sql`AND s.assigned_cro_id = ${croFilter}` : sql``}
          ORDER BY pcr.created_at DESC LIMIT 20
        ) pc
      ), '[]'::json) AS pending_parent_changes,
      CASE WHEN ${claims.role === 'ADMIN'} THEN COALESCE((
        SELECT json_agg(row_to_json(st))
        FROM (
          SELECT id, requester_name, requester_email, requester_role, subject, message, status, created_at
          FROM support_tickets
          WHERE status IN ('open', 'in_progress')
          ORDER BY created_at DESC LIMIT 20
        ) st
      ), '[]'::json) ELSE '[]'::json END AS support_tickets;
  `;

  const archivedRows = Array.isArray(secondaryRow?.archived_students) ? secondaryRow.archived_students : [];
  const pendingParentChanges = Array.isArray(secondaryRow?.pending_parent_changes) ? secondaryRow.pending_parent_changes : [];
  const openSupportTickets = Array.isArray(secondaryRow?.support_tickets) ? secondaryRow.support_tickets : [];

  const cros = [...croStatsRows]
    .sort((a, b) => a.cro_name.localeCompare(b.cro_name))
    .map((r) => ({
      id: r.cro_id,
      croCode: r.cro_code ?? 'CRO-001',
      name: r.cro_name,
      email: r.cro_email,
    }));

  const exposedConfig =
    claims.role === 'CRO'
      ? {
          ...configRow.config,
          templates: {
            parent_onboarding_link: '[ADMIN_ONLY]',
            parent_reminder: '[ADMIN_ONLY]',
            apk_install_link: '[ADMIN_ONLY]',
            cro_escalation: '[ADMIN_ONLY]',
          },
        }
      : configRow.config;

  return {
    demoMode: true,
    virtualNowIso: now.toISOString(),
    isQuietHoursNow: isQuietNow,
    configVersion: configRow.version,
    config: exposedConfig,
    croWorkload: croStatsRows.map((r) => ({
      croId: r.cro_id,
      croCode: r.cro_code ?? 'CRO-001',
      croName: r.cro_name,
      croEmail: r.cro_email,
      maxCapacity: r.max_capacity,
      shiftStartHour: r.shift_start_hour,
      shiftEndHour: r.shift_end_hour,
      totalStudents: Number(r.total_students),
      activeCount: Number(r.active_count),
      onboardingCount: Number(r.onboarding_count),
      attentionCount: Number(r.attention_count),
    })),
    archivedStudents: archivedRows.map((r) => ({
      id: r.id,
      publicCode: r.public_code,
      studentName: r.student_name,
      currentStage: r.current_stage,
      croName: r.cro_name,
      archivedAt: new Date(r.archived_at).toISOString(),
    })),
    parentChangeRequests: pendingParentChanges.map((r) => ({
      id: r.id,
      studentId: r.student_id,
      studentName: r.student_name,
      publicCode: r.public_code,
      proposedParentName: r.proposed_parent_name,
      proposedParentPhone: r.proposed_parent_phone,
      proposedParentEmail: r.proposed_parent_email,
      relationship: r.relationship,
      reason: r.reason,
      createdAt: new Date(r.created_at).toISOString(),
    })),
    supportTickets: openSupportTickets.map((t) => ({
      id: t.id,
      requesterName: t.requester_name,
      requesterEmail: t.requester_email,
      requesterRole: t.requester_role,
      subject: t.subject,
      message: t.message,
      status: t.status,
      createdAt: new Date(t.created_at).toISOString(),
    })),
    students: students.map((s) => ({
      id: s.id,
      publicCode: s.public_code,
      studentName: s.student_name,
      studentPhone: s.student_phone,
      studentEmail: s.student_email,
      grade: s.grade,
      enrollmentTier: s.enrollment_tier,
      currentStage: s.current_stage,
      stageEnteredAt: s.stage_entered_at.toISOString(),
      timeInStageMs: Math.max(0, now.getTime() - s.stage_entered_at.getTime()),
      automationPaused: s.automation_paused,
      reminderCount: s.reminder_count,
      treeVersionPinned: s.tree_version_pinned,
      streakDays: s.streak_days,
      streakFreezes: s.streak_freezes,
      parentId: s.parent_id,
      parentName: s.parent_name,
      parentPhone: s.parent_phone,
      parentEmail: s.parent_email,
      parentTimezone: s.parent_timezone,
      parentQuietHoursOverride: s.parent_quiet_hours_override
        ? parseJsonColumn<{ startHour?: number; endHour?: number }>(s.parent_quiet_hours_override)
        : null,
      assignedCroId: s.assigned_cro_id,
      croName: s.cro_name,
      nextScheduledRunAt: s.next_run_at ? s.next_run_at.toISOString() : null,
      nextJobType: s.next_job_type,
      openAttentionCount: Number(s.open_attention_count),
    })),
    needsAttention: needsAttention.map((n) => ({
      id: n.id,
      studentId: n.student_id,
      studentName: n.student_name,
      parentPhone: n.parent_phone,
      parentEmail: n.parent_email,
      category: n.category,
      severity: n.severity,
      summary: n.summary,
      status: n.status,
      snoozedUntil: n.snoozed_until ? n.snoozed_until.toISOString() : null,
      createdAt: n.created_at.toISOString(),
    })),
    cros,
  };
}

export async function toggleStudentAutomationPause(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  paused: boolean,
  reason: string
) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);

  await sql.begin(async (tx) => {

    const [student] = await tx<{
      id: string;
      assigned_cro_id: string;
      automation_paused: boolean;
      parent_timezone: string;
      quiet_hours_override: Record<string, unknown> | null;
    }[]>`
      SELECT s.id, s.assigned_cro_id, s.automation_paused, p.timezone AS parent_timezone, p.quiet_hours_override
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    assertActorScope(claims, student.assigned_cro_id);

    await tx`
      UPDATE students
      SET automation_paused = ${paused},
          paused_at = ${paused ? now : null}
      WHERE id = ${studentId};
    `;

    if (paused) {
      await tx`
        UPDATE outbox_jobs
        SET status = 'paused'
        WHERE student_id = ${studentId} AND status = 'queued';
      `;
    } else {
      const quietOverride = student.quiet_hours_override
        ? parseJsonColumn<{ startHour?: number; endHour?: number; timezone?: string }>(
            student.quiet_hours_override
          )
        : null;
      const effectivePolicy = resolveQuietHours(
        quietOverride,
        configRow.config.quietHours,
        student.parent_timezone
      );
      const pausedJobs = await tx<{ id: string; run_at: Date }[]>`
        SELECT id, run_at FROM outbox_jobs WHERE student_id = ${studentId} AND status = 'paused' FOR UPDATE;
      `;
      if (pausedJobs.length > 0) {
        const ids = pausedJobs.map((pj) => pj.id);
        const nextRuns = pausedJobs.map((pj) =>
          computeResumeRunAt(now, pj.run_at, effectivePolicy).toISOString()
        );
        await tx`
          UPDATE outbox_jobs AS oj
          SET status = 'queued',
              run_at = v.next_run::timestamptz
          FROM unnest(${ids}::uuid[], ${nextRuns}::text[]) AS v(id, next_run)
          WHERE oj.id = v.id;
        `;
      }
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: paused ? 'PAUSE_AUTOMATION' : 'RESUME_AUTOMATION',
      targetType: 'student',
      targetId: studentId,
      reason,
      diffJson: { paused },
      createdAt: now,
    });
  });

  if (!paused) {
    await drainOutboxBatch(sql, now, 'resume_inline');
  }

  return { ok: true, paused };
}

export async function manualResendStudentStep(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  reason: string,
  baseUrl: string
) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const config = configRow.config;

  const result = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`manual_resend_rl:${claims.sub}`}));`;
    const oneHourAgoReal = new Date(Date.now() - 60 * 60 * 1000);
    const [rateRow] = await tx<{ count: string }[]>`
      SELECT COUNT(*)::text AS count
      FROM audit_logs
      WHERE actor_id = ${claims.sub}
        AND action = 'MANUAL_RESEND_OVERRIDE'
        AND real_created_at >= ${oneHourAgoReal};
    `;
    if (Number(rateRow?.count ?? '0') >= 10) {
      const err = new Error('Manual resend rate limit exceeded (max 10 overrides/hr)');
      (err as Error & { statusCode?: number }).statusCode = 429;
      throw err;
    }

    const oneDayAgoReal = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [studentRateRow] = await tx<{ count: string }[]>`
      SELECT COUNT(*)::text AS count
      FROM audit_logs
      WHERE target_id = ${studentId}
        AND action = 'MANUAL_RESEND_OVERRIDE'
        AND real_created_at >= ${oneDayAgoReal};
    `;
    const studentResends24h = Number(studentRateRow?.count ?? '0');
    if (studentResends24h >= 3) {
      const err = new Error('Manual resend limit reached for this student (max 3 per 24 hours)');
      (err as Error & { statusCode?: number }).statusCode = 429;
      throw err;
    }

    const [student] = await tx<{
      id: string;
      assigned_cro_id: string;
      current_stage: StudentStage;
      automation_paused: boolean;
      student_phone: string | null;
      parent_timezone: string;
      quiet_hours_override: Record<string, unknown> | null;
    }[]>`
      SELECT s.id, s.assigned_cro_id, s.current_stage, s.automation_paused, s.student_phone,
             p.timezone AS parent_timezone, p.quiet_hours_override
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    assertActorScope(claims, student.assigned_cro_id);

    if (student.automation_paused) {
      const err = new Error('Automation is paused for this student; resume automation before re-sending');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (
      student.current_stage === 'FIRST_LOGIN_DONE' ||
      student.current_stage === 'ADAPTIVE_ONBOARDED' ||
      student.current_stage === 'ACTIVE_ENGAGED' ||
      student.current_stage === 'TRIGGERED' ||
      student.current_stage === 'ARCHIVED'
    ) {
      const err = new Error(
        `Manual onboarding link resend is only valid during Stage 2-4 or CRO escalation (current: ${student.current_stage})`
      );
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const quietOverride = student.quiet_hours_override
      ? parseJsonColumn<{ startHour?: number; endHour?: number; timezone?: string }>(
          student.quiet_hours_override
        )
      : null;
    const effectivePolicy = resolveQuietHours(
      quietOverride,
      config.quietHours,
      student.parent_timezone
    );
    const scheduledAt = computeResumeRunAt(now, now, effectivePolicy);

    let useApkFlow =
      student.current_stage === 'APK_LINK_SENT' ||
      student.current_stage === 'APP_INSTALLED' ||
      student.current_stage === 'PARENT_FORM_COMPLETED';

    if (student.current_stage === 'ESCALATED_TO_CRO') {
      const [formDone] = await tx<{ id: string }[]>`
        SELECT id FROM onboarding_tokens
        WHERE student_id = ${studentId} AND purpose = 'parent_form' AND used_at IS NOT NULL
        LIMIT 1;
      `;
      useApkFlow = Boolean(formDone);
    }

    let jobType = 'PARENT_ONBOARDING_LINK';
    let recipientRole: 'PARENT' | 'STUDENT' = 'PARENT';
    let payload: Record<string, unknown> = { manualOverride: true };

    if (!useApkFlow) {
      // Expire older un-used parent_form tokens cleanly without falsely marking already_used
      await tx`
        UPDATE onboarding_tokens
        SET expires_at = created_at
        WHERE student_id = ${studentId} AND purpose = 'parent_form' AND used_at IS NULL;
      `;
      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
      await tx`
        INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
        VALUES (${studentId}, 'parent_form', ${tokenHash}, ${expiresAt}, ${now});
      `;
      jobType = 'PARENT_ONBOARDING_LINK';
      payload = { link: `${baseUrl}/onboard/${rawToken}`, manualOverride: true };
    } else {
      await tx`
        UPDATE onboarding_tokens
        SET expires_at = created_at
        WHERE student_id = ${studentId} AND purpose = 'apk_install' AND used_at IS NULL;
      `;
      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
      await tx`
        INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
        VALUES (${studentId}, 'apk_install', ${tokenHash}, ${expiresAt}, ${now});
      `;
      jobType = 'APK_INSTALL_LINK';
      recipientRole = student.student_phone ? 'STUDENT' : 'PARENT';
      payload = { apkLink: `${baseUrl}/r/apk/${rawToken}`, manualOverride: true };
    }

    const effectiveChain =
      recipientRole === 'STUDENT'
        ? config.channelFallbackChain.filter((c) => c === 'whatsapp' || c === 'sms')
        : config.channelFallbackChain;

    const dedup = `override_${crypto.randomUUID()}`;
    await tx`
      INSERT INTO outbox_jobs (
        student_id, job_type, expected_stage, channel_fallback_chain,
        channel_attempt_index, recipient_role, payload, status, attempts,
        max_attempts, run_at, created_at, dedup_key
      )
      VALUES (
        ${studentId}, ${jobType}, ${student.current_stage},
        ${tx.json((effectiveChain.length > 0 ? effectiveChain : ['whatsapp', 'sms']) as never)}, 0, ${recipientRole},
        ${tx.json(payload as never)}, 'queued', 0, 3, ${scheduledAt}, ${now}, ${dedup}
      );
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'MANUAL_RESEND_OVERRIDE',
      targetType: 'student',
      targetId: studentId,
      reason,
      diffJson: { jobType, scheduledAt: scheduledAt.toISOString(), stage: student.current_stage },
      createdAt: now,
    });

    return {
      scheduledAtIso: scheduledAt.toISOString(),
      jobType,
      remainingForStudent24h: Math.max(0, 3 - (studentResends24h + 1)),
    };
  });

  await drainOutboxBatch(sql, now, 'manual_override_inline');
  return { ok: true, ...result };
}

export interface QuestionMetricGroup {
  nodeId: string;
  prompt: string;
  totalResponses: number;
  breakdown: Array<{ label: string; count: number }>;
}

/**
 * Aggregates active onboarding answers across non-archived students for the given tree version
 * so Admin can visualize choice distributions alongside the flowchart.
 */
export async function getQuestionAnalytics(
  sql: Sql,
  treeVersion?: number
): Promise<QuestionMetricGroup[]> {
  const treeRow = await getActiveQuestionTree(sql, treeVersion);
  const rows = await sql<{ node_id: string; answer_json: { value?: unknown } | string }[]>`
    SELECT a.node_id, a.answer_json
    FROM student_answers a
    JOIN students s ON s.id = a.student_id
    WHERE a.is_active = true
      AND a.tree_version = ${treeRow.version}
      AND s.archived_at IS NULL;
  `;

  const countsByNode = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const parsed = parseJsonColumn<{ value?: unknown }>(r.answer_json);
    const val = parsed?.value;
    let label = String(val ?? 'Unanswered');
    if (val === '__SKIP__') label = 'Skipped';
    else if (typeof val === 'string' && val.startsWith('__OTHER__:')) label = 'Other (custom)';
    else if (typeof val === 'boolean') label = val ? 'Yes' : 'No';

    let nodeMap = countsByNode.get(r.node_id);
    if (!nodeMap) {
      nodeMap = new Map();
      countsByNode.set(r.node_id, nodeMap);
    }
    nodeMap.set(label, (nodeMap.get(label) ?? 0) + 1);
  }

  return treeRow.tree.nodes.map((node) => {
    const nodeMap = countsByNode.get(node.id) ?? new Map<string, number>();
    let totalResponses = 0;
    for (const c of nodeMap.values()) totalResponses += c;

    if (node.type === 'short_text') {
      return {
        nodeId: node.id,
        prompt: node.prompt,
        totalResponses,
        breakdown: [],
      };
    }

    const optLabels = new Map<string, string>();
    for (const o of node.options ?? []) {
      optLabels.set(String(o.value), o.label);
    }
    const breakdown: Array<{ label: string; count: number }> = [];
    for (const [rawKey, count] of nodeMap.entries()) {
      const displayLabel =
        rawKey === 'Yes' || rawKey === 'No'
          ? optLabels.get(rawKey === 'Yes' ? 'true' : 'false') ?? rawKey
          : optLabels.get(rawKey) ?? rawKey;
      breakdown.push({ label: displayLabel.slice(0, 32), count });
    }
    breakdown.sort((a, b) => b.count - a.count);

    return {
      nodeId: node.id,
      prompt: node.prompt,
      totalResponses,
      breakdown,
    };
  });
}
