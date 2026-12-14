import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import {
  canRescheduleSession,
  evaluateDailyLogMiss,
  evaluateMentorSessionMiss,
  type EngagementNudgeDecision,
} from '../../core/escalation';
import { computeResumeRunAt, resolveQuietHours } from '../../core/quiet-hours';
import { type StudentStage } from '../../core/state-machine';
import { SAFE_PROSE_WHITELIST } from '../../core/validators';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { formatIstDateKey } from '../../lib/brand';
import { getStudentOnboardingState } from '../adaptive-onboarding/service';
import { drainOutboxBatch } from '../outbox/service';

export async function submitDailyStudyHealthLog(
  sql: Sql,
  studentId: string,
  input: {
    studyMinutes: number;
    healthActivity: string;
    reflectionNote?: string;
    targetDate?: string;
    subjects?: string;
  },
  actorId: string,
  actorRole: 'STUDENT' | 'ADMIN' = 'STUDENT'
) {
  const cleanHealth = input.healthActivity.trim();
  const cleanNote = (input.reflectionNote ?? '').trim();
  const cleanSubjects = (input.subjects ?? '').trim();
  if (
    !SAFE_PROSE_WHITELIST.test(cleanHealth) ||
    !SAFE_PROSE_WHITELIST.test(cleanNote) ||
    !SAFE_PROSE_WHITELIST.test(cleanSubjects)
  ) {
    const err = new Error("Only letters, numbers, spaces, and standard punctuation (. , () ' ! ? / -) are allowed");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    const [student] = await tx<{
      id: string;
      current_stage: StudentStage;
      streak_days: number;
      streak_freezes: number;
      created_at: Date;
      parent_timezone: string;
    }[]>`
      SELECT s.id, s.current_stage, s.streak_days, s.streak_freezes, s.created_at, p.timezone AS parent_timezone
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL
      FOR UPDATE OF s;
    `;

    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (
      student.current_stage !== 'ADAPTIVE_ONBOARDED' &&
      student.current_stage !== 'ACTIVE_ENGAGED'
    ) {
      const err = new Error('Daily check-ins unlock after completing onboarding');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    const todayKey = formatIstDateKey(now, student.parent_timezone);
    const joinKey = formatIstDateKey(student.created_at, student.parent_timezone);
    const logDate = input.targetDate?.trim() || todayKey;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate) || logDate > todayKey || logDate < joinKey) {
      const err = new Error(`Check-in date must be between your join date (${joinKey}) and today (${todayKey})`);
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const logDateNoon = new Date(`${logDate}T12:00:00.000Z`);
    const yesterdayDate = formatIstDateKey(new Date(logDateNoon.getTime() - 86_400_000), student.parent_timezone);

    const [existing] = await tx<{ id: string; status: string }[]>`
      SELECT id, status FROM engagement_logs
      WHERE student_id = ${studentId}
        AND log_type = 'study_health'
        AND log_date = ${logDate}::date
      LIMIT 1;
    `;

    const [yesterdayRow] = await tx<{ status: string }[]>`
      SELECT status FROM engagement_logs
      WHERE student_id = ${studentId}
        AND log_type = 'study_health'
        AND log_date = ${yesterdayDate}::date
      LIMIT 1;
    `;

    const payload = {
      studyMinutes: input.studyMinutes,
      healthActivity: cleanHealth,
      reflectionNote: cleanNote,
      ...(cleanSubjects ? { subjects: cleanSubjects } : {}),
    };

    const hadContinuousStreak =
      yesterdayRow?.status === 'submitted' || yesterdayRow?.status === 'streak_frozen';
    let nextStreak = student.streak_days;
    let nextFreezes = student.streak_freezes;

    if (existing) {
      await tx`
        UPDATE engagement_logs
        SET status = 'submitted',
            payload = ${tx.json(payload as never)}
        WHERE id = ${existing.id};
      `;
      if (existing.status === 'streak_frozen' && nextFreezes < 3) {
        // Refund freeze because the student completed a real check-in before day end
        nextFreezes += 1;
      }
      if (existing.status !== 'submitted') {
        nextStreak = hadContinuousStreak && student.streak_days > 0 ? student.streak_days + 1 : 1;
        if (nextStreak % 3 === 0 && nextFreezes < 3) nextFreezes += 1;
      }
    } else {
      await tx`
        INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
        VALUES (${studentId}, 'study_health', ${logDate}::date, 'submitted', ${tx.json(payload as never)}, ${now});
      `;
      nextStreak = hadContinuousStreak && student.streak_days > 0 ? student.streak_days + 1 : 1;
      if (nextStreak % 3 === 0 && nextFreezes < 3) nextFreezes += 1;
    }

    await tx`
      UPDATE students
      SET streak_days = ${nextStreak},
          streak_freezes = ${nextFreezes}
      WHERE id = ${studentId};
    `;

    await tx`
      UPDATE needs_attention
      SET status = 'resolved', resolved_by = ${actorId}, resolved_reason = 'Student completed daily check-in', resolved_at = ${now}
      WHERE student_id = ${studentId}
        AND category = 'STAGE6_ENGAGEMENT_RISK'
        AND status IN ('open', 'snoozed');
    `;

    await appendAuditLog(tx, {
      actorId,
      actorRole,
      action: 'STAGE6_DAILY_LOG_SUBMITTED',
      targetType: 'student',
      targetId: studentId,
      reason: `Logged ${input.studyMinutes}m study + ${input.healthActivity} (${logDate})`,
      diffJson: { logDate, studyMinutes: input.studyMinutes, streakDays: nextStreak },
      createdAt: now,
    });
  });

  return getStudentOnboardingState(sql, studentId);
}

export async function consumeStreakFreeze(
  sql: Sql,
  studentId: string,
  actorId: string,
  actorRole: 'STUDENT' | 'ADMIN' = 'STUDENT'
) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    const [student] = await tx<{
      id: string;
      current_stage: StudentStage;
      streak_days: number;
      streak_freezes: number;
      parent_timezone: string;
    }[]>`
      SELECT s.id, s.current_stage, s.streak_days, s.streak_freezes, p.timezone AS parent_timezone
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
    if (
      student.current_stage !== 'ADAPTIVE_ONBOARDED' &&
      student.current_stage !== 'ACTIVE_ENGAGED'
    ) {
      const err = new Error('Streak Freezes unlock after completing Stage 5 onboarding');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (student.streak_days <= 0) {
      const err = new Error('No active streak to protect yet. Submit a daily check-in first.');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (student.streak_freezes <= 0) {
      const err = new Error('No Streak Freezes available');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    const logDate = formatIstDateKey(now, student.parent_timezone);
    const [existing] = await tx<{ id: string; status: string }[]>`
      SELECT id, status FROM engagement_logs
      WHERE student_id = ${studentId}
        AND log_type = 'study_health'
        AND log_date = ${logDate}::date
      LIMIT 1;
    `;

    if (existing?.status === 'submitted') {
      const err = new Error('Today already has a submitted daily check-in; freeze not needed');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (existing?.status === 'streak_frozen') {
      const err = new Error('Streak Freeze has already been applied for today');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (existing) {
      await tx`
        UPDATE engagement_logs
        SET status = 'streak_frozen',
            payload = ${tx.json({ protectedStreakDays: student.streak_days } as never)}
        WHERE id = ${existing.id};
      `;
    } else {
      await tx`
        INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
        VALUES (
          ${studentId}, 'study_health', ${logDate}::date, 'streak_frozen',
          ${tx.json({ protectedStreakDays: student.streak_days } as never)}, ${now}
        );
      `;
    }

    await tx`
      UPDATE students SET streak_freezes = streak_freezes - 1 WHERE id = ${studentId};
    `;

    await tx`
      UPDATE needs_attention
      SET status = 'resolved', resolved_by = ${actorId}, resolved_reason = 'Student protected streak using a Streak Freeze', resolved_at = ${now}
      WHERE student_id = ${studentId}
        AND category = 'STAGE6_ENGAGEMENT_RISK'
        AND status IN ('open', 'snoozed');
    `;

    await appendAuditLog(tx, {
      actorId,
      actorRole,
      action: 'STAGE6_STREAK_FREEZE_USED',
      targetType: 'student',
      targetId: studentId,
      reason: `Applied Streak Freeze for ${logDate} protecting ${student.streak_days}-day streak`,
      diffJson: { logDate, remainingFreezes: student.streak_freezes - 1 },
      createdAt: now,
    });
  });

  return getStudentOnboardingState(sql, studentId);
}

export async function triggerStage6EngagementMiss(
  sql: Sql,
  input: {
    studentId: string;
    mode: 'daily_log_miss' | 'mentor_session_miss';
    consecutiveMisses: number;
    actorId: string;
    actorRole: 'ADMIN' | 'CRO';
    actorCroId?: string | null;
    reason: string;
  }
): Promise<{
  decision: EngagementNudgeDecision;
  scheduledAtIso: string;
  enqueuedRecipients: string[];
}> {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const config = configRow.config;

  const outcome = await sql.begin(async (tx) => {
    const [student] = await tx<{
      id: string;
      student_name: string;
      student_phone: string | null;
      assigned_cro_id: string;
      current_stage: StudentStage;
      automation_paused: boolean;
      streak_freezes: number;
      parent_timezone: string;
      quiet_hours_override: Record<string, unknown> | null;
    }[]>`
      SELECT
        s.id, s.student_name, s.student_phone, s.assigned_cro_id,
        s.current_stage, s.automation_paused, s.streak_freezes, p.timezone AS parent_timezone,
        p.quiet_hours_override
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${input.studentId} AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (input.actorRole === 'CRO' && (!input.actorCroId || input.actorCroId !== student.assigned_cro_id)) {
      const err = new Error('Forbidden: student outside CRO scope');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    if (student.automation_paused) {
      const err = new Error('Automation is paused for this student; resume before simulating Stage 6 misses');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (
      student.current_stage !== 'ADAPTIVE_ONBOARDED' &&
      student.current_stage !== 'ACTIVE_ENGAGED'
    ) {
      const err = new Error(
        `Stage 6 engagement rules apply once student is onboarded (current: ${student.current_stage})`
      );
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    const decision =
      input.mode === 'daily_log_miss'
        ? evaluateDailyLogMiss(input.consecutiveMisses, student.streak_freezes)
        : evaluateMentorSessionMiss(input.consecutiveMisses);

    const logDate = formatIstDateKey(now, student.parent_timezone);
    if (input.mode === 'daily_log_miss') {
      const [todayLog] = await tx<{ status: string }[]>`
        SELECT status FROM engagement_logs
        WHERE student_id = ${student.id}
          AND log_type = 'study_health'
          AND log_date = ${logDate}::date
        LIMIT 1;
      `;
      if (todayLog?.status === 'submitted' || todayLog?.status === 'streak_frozen') {
        return {
          decision: evaluateDailyLogMiss(0, student.streak_freezes),
          scheduledAtIso: now.toISOString(),
          enqueuedRecipients: [] as string[],
        };
      }
      await tx`
        INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
        VALUES (
          ${student.id}, 'study_health', ${logDate}::date, 'missed',
          ${tx.json({ consecutiveMisses: input.consecutiveMisses } as never)}, ${now}
        )
        ON CONFLICT (student_id, log_date) WHERE log_type = 'study_health'
        DO UPDATE SET
          status = 'missed',
          payload = EXCLUDED.payload;
      `;
      await tx`
        UPDATE students
        SET streak_days = 0
        WHERE id = ${student.id};
      `;
    } else {
      await tx`
        INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
        VALUES (
          ${student.id}, 'mentor_session', ${logDate}::date, 'missed',
          ${tx.json({ consecutiveMisses: input.consecutiveMisses } as never)}, ${now}
        )
        ON CONFLICT (student_id, log_date) WHERE log_type = 'mentor_session'
        DO UPDATE SET status = 'missed', payload = EXCLUDED.payload;
      `;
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

    const jobType =
      input.mode === 'daily_log_miss' ? 'STAGE6_DAILY_NUDGE' : 'STAGE6_MENTOR_NUDGE';

    for (const recipient of decision.recipients) {
      const nudgeText =
        recipient === 'STUDENT'
          ? input.mode === 'daily_log_miss'
            ? decision.canUseFreeze
              ? `Hey ${student.student_name}, missed yesterday's log? Tap to log today or apply 1 of your ${student.streak_freezes} Streak Freezes.`
              : `Hey ${student.student_name}, log a quick daily check-in to keep your rhythm going!`
            : `Hey ${student.student_name}, your 1:1 mentor session was marked missed. Pick a fresh slot in /app.`
          : recipient === 'PARENT'
            ? `${student.student_name} has ${input.consecutiveMisses} consecutive missed ${input.mode === 'daily_log_miss' ? 'daily logs' : 'mentor sessions'}. A supportive check-in helps keep momentum.`
            : `Stage 6 alert: ${student.student_name} (${input.mode}, streak misses=${input.consecutiveMisses}). Tone: ${decision.tone}.`;

      const chain =
        recipient === 'CRO'
          ? ['cro_inbox']
          : recipient === 'STUDENT'
            ? student.student_phone
              ? ['in_app', 'whatsapp', 'sms']
              : ['in_app']
            : config.channelFallbackChain;

      const jobRunAt = recipient === 'CRO' ? now : scheduledAt;
      const dedup = `stage6_${input.mode}_${recipient}_${crypto.randomUUID()}`;
      await tx`
        INSERT INTO outbox_jobs (
          student_id, job_type, expected_stage, channel_fallback_chain,
          channel_attempt_index, recipient_role, payload, status, attempts,
          max_attempts, run_at, created_at, dedup_key
        )
        VALUES (
          ${student.id}, ${jobType}, ${student.current_stage},
          ${tx.json(chain as never)}, 0, ${recipient},
          ${tx.json({ nudgeText, tone: decision.tone, ...(recipient === 'CRO' ? { bypassQuietHours: true } : {}) } as never)},
          'queued', 0, 3, ${jobRunAt}, ${now}, ${dedup}
        );
      `;
    }

    if (decision.escalate) {
      await tx`
        INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
        VALUES (
          ${student.id}, 'STAGE6_ENGAGEMENT_RISK', 'HIGH',
          ${`Stage 6 ${input.mode} escalation (${input.consecutiveMisses} consecutive misses)`},
          ${tx.json({ mode: input.mode, consecutiveMisses: input.consecutiveMisses, tone: decision.tone } as never)},
          'open', ${now}
        )
        ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed')
        DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details, status = 'open';
      `;
    }

    await appendAuditLog(tx, {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: 'STAGE6_MISS_EVALUATED',
      targetType: 'student',
      targetId: student.id,
      reason: input.reason,
      diffJson: {
        mode: input.mode,
        consecutiveMisses: input.consecutiveMisses,
        recipients: decision.recipients,
        tone: decision.tone,
        escalate: decision.escalate,
      },
      createdAt: now,
    });

    return {
      decision,
      scheduledAtIso: scheduledAt.toISOString(),
      enqueuedRecipients: decision.recipients,
    };
  });

  await drainOutboxBatch(sql, now, 'stage6_nudge_inline');
  return outcome;
}

export async function bookOrUpdateMentorSession(
  sql: Sql,
  studentId: string,
  input: {
    sessionId?: string;
    topic?: string;
    scheduledAtIso?: string;
    mentorName?: string;
    action?: 'schedule' | 'book_first' | 'reschedule' | 'complete' | 'cancel' | 'report_issue' | 'report_broken_link';
    notes?: string;
    rescheduleReason?: string;
    feedbackIssue?: string;
    brokenLinkNote?: string;
    meetUrl?: string;
  },
  actorId: string,
  actorRole: 'STUDENT' | 'PARENT' | 'CRO' | 'ADMIN'
) {
  const cleanTopic = (input.topic ?? '1:1 Mentor Session').trim();
  const cleanNotes = (input.notes ?? '').trim();
  const cleanReason = (input.rescheduleReason ?? '').trim();
  const cleanIssue = (input.feedbackIssue ?? '').trim();
  const cleanBroken = (input.brokenLinkNote ?? '').trim();
  if (
    !SAFE_PROSE_WHITELIST.test(cleanTopic) ||
    !SAFE_PROSE_WHITELIST.test(cleanNotes) ||
    !SAFE_PROSE_WHITELIST.test(cleanReason) ||
    !SAFE_PROSE_WHITELIST.test(cleanIssue) ||
    !SAFE_PROSE_WHITELIST.test(cleanBroken)
  ) {
    const err = new Error("Only letters, numbers, spaces, and standard punctuation (. , () ' ! ? / -) are allowed");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const action = input.action ?? (input.sessionId ? 'reschedule' : 'schedule');

  if ((action === 'schedule' || action === 'book_first') && actorRole === 'STUDENT') {
    if (action === 'schedule') {
      const err = new Error('Mentor sessions are assigned by your mentor or advisor');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  let scheduledDate: Date | null = null;
  if (input.scheduledAtIso) {
    scheduledDate = new Date(input.scheduledAtIso);
    if (Number.isNaN(scheduledDate.getTime())) {
      const err = new Error('Invalid session date/time');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
  }

  await sql.begin(async (tx) => {
    const [student] = await tx<{ id: string; public_code: string; assigned_cro_id: string; cro_name: string }[]>`
      SELECT s.id, s.public_code, s.assigned_cro_id, c.name AS cro_name
      FROM students s
      JOIN cros c ON c.id = s.assigned_cro_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL
      FOR UPDATE OF s;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    if (input.sessionId) {
      const [existing] = await tx<{
        id: string;
        topic: string;
        status: string;
        scheduled_at: Date;
      }[]>`
        SELECT id, topic, status, scheduled_at
        FROM mentor_sessions
        WHERE id = ${input.sessionId} AND student_id = ${studentId}
        FOR UPDATE;
      `;
      if (!existing) {
        const err = new Error('Mentor session not found');
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }

      if (action === 'reschedule') {
        if (!scheduledDate) {
          const err = new Error('Select a new date and time within 2 days');
          (err as Error & { statusCode?: number }).statusCode = 400;
          throw err;
        }
        const check = canRescheduleSession(existing.status, now, scheduledDate);
        if (!check.ok) {
          const err = new Error(check.error || 'Reschedule not allowed');
          (err as Error & { statusCode?: number }).statusCode = 409;
          throw err;
        }
        if (cleanReason.length < 4) {
          const err = new Error('Please share a brief reason for rescheduling');
          (err as Error & { statusCode?: number }).statusCode = 400;
          throw err;
        }
        await tx`
          UPDATE mentor_sessions
          SET scheduled_at = ${scheduledDate},
              status = 'rescheduled',
              rescheduled_from = COALESCE(rescheduled_from, ${existing.scheduled_at}),
              reschedule_reason = ${cleanReason},
              notes = COALESCE(${cleanNotes || null}, notes),
              updated_at = ${now}
          WHERE id = ${existing.id};
        `;
      } else if (action === 'report_issue') {
        if (existing.status !== 'completed') {
          const err = new Error('Session issue feedback applies to completed sessions');
          (err as Error & { statusCode?: number }).statusCode = 409;
          throw err;
        }
        if (cleanIssue.length < 5) {
          const err = new Error('Please describe the issue you faced during the session');
          (err as Error & { statusCode?: number }).statusCode = 400;
          throw err;
        }
        await tx`
          UPDATE mentor_sessions
          SET feedback_issue = ${cleanIssue}, updated_at = ${now}
          WHERE id = ${existing.id};
        `;
        await tx`
          INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
          VALUES (
            ${studentId}, 'MENTOR_SESSION_FEEDBACK', 'MEDIUM',
            ${`Student reported issue on completed session "${existing.topic}"`},
            ${tx.json({ sessionId: existing.id, issue: cleanIssue } as never)},
            'open', ${now}
          );
        `;
      } else if (action === 'report_broken_link') {
        await tx`
          UPDATE mentor_sessions
          SET broken_link_reported_at = ${now},
              broken_link_note = ${cleanBroken || 'Meet link did not load'},
              updated_at = ${now}
          WHERE id = ${existing.id};
        `;
        await tx`
          INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
          VALUES (
            ${studentId}, 'BROKEN_MEET_LINK', 'HIGH',
            ${`Broken Meet link reported for "${existing.topic}"`},
            ${tx.json({ sessionId: existing.id, note: cleanBroken || 'Meet link failed to open' } as never)},
            'open', ${now}
          );
        `;
      } else if (action === 'complete') {
        await tx`
          UPDATE mentor_sessions
          SET status = 'completed',
              notes = COALESCE(${cleanNotes || null}, notes),
              updated_at = ${now}
          WHERE id = ${existing.id};
        `;
        await tx`
          INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
          VALUES (
            ${studentId}, 'mentor_session', ${formatIstDateKey(now)}::date, 'attended',
            ${tx.json({ topic: existing.topic } as never)}, ${now}
          )
          ON CONFLICT (student_id, log_date) WHERE log_type = 'mentor_session'
          DO UPDATE SET status = 'attended', payload = EXCLUDED.payload;
        `;
      } else if (action === 'cancel') {
        await tx`
          UPDATE mentor_sessions
          SET status = 'cancelled', updated_at = ${now}
          WHERE id = ${existing.id};
        `;
      }
    } else {
      if (!scheduledDate) {
        const err = new Error('Session date and time required');
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }
      const meetUrl =
        input.meetUrl?.trim() ||
        `https://meet.jit.si/cohort-${student.public_code}-${crypto.randomBytes(3).toString('hex')}`;
      await tx`
        INSERT INTO mentor_sessions (
          student_id, cro_id, mentor_name, topic, scheduled_at, status, notes, meet_url, assigned_by, created_at, updated_at
        )
        VALUES (
          ${studentId}, ${student.assigned_cro_id}, ${input.mentorName?.trim() || student.cro_name},
          ${cleanTopic}, ${scheduledDate}, 'scheduled', ${cleanNotes || null}, ${meetUrl},
          ${actorRole === 'STUDENT' ? 'onboarding_booking' : 'mentor'}, ${now}, ${now}
        );
      `;
    }

    await appendAuditLog(tx, {
      actorId,
      actorRole,
      action: `MENTOR_SESSION_${action.toUpperCase()}`,
      targetType: 'student',
      targetId: studentId,
      reason: `Mentor session ${action}: ${cleanTopic}`,
      diffJson: { scheduledAt: scheduledDate?.toISOString() ?? null, action },
      createdAt: now,
    });
  });

  return getStudentOnboardingState(sql, studentId);
}
