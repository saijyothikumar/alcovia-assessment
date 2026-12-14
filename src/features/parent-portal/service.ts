import type { Sql } from 'postgres';
import type { SessionClaims } from '../../core/security';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';

const MAX_GUARDIANS_PER_STUDENT = 5;

export async function getParentPortalOverview(
  sql: Sql,
  claims: SessionClaims,
  requestedStudentId?: string | null
) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);

  let parentRow: {
    id: string;
    name: string;
    phone: string;
    email: string;
    timezone: string;
  } | null = null;

  if (claims.role === 'PARENT') {
    const [p] = await sql<{
      id: string;
      name: string;
      phone: string;
      email: string;
      timezone: string;
    }[]>`
      SELECT id, name, phone, email, timezone
      FROM parents
      WHERE user_id = ${claims.sub}
      LIMIT 1;
    `;
    if (!p) {
      const err = new Error('Parent profile is not linked to this account');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    parentRow = p;
  }

  const children =
    claims.role === 'ADMIN'
      ? await sql<{
          id: string;
          public_code: string;
          student_name: string;
          grade: string | null;
          current_stage: string;
          streak_days: number;
          streak_freezes: number;
          cro_name: string;
          parent_timezone: string;
          quiet_hours_override: Record<string, unknown> | null;
        }[]>`
          SELECT
            s.id, s.public_code, s.student_name, s.grade, s.current_stage,
            s.streak_days, s.streak_freezes, c.name AS cro_name,
            p.timezone AS parent_timezone,
            COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS quiet_hours_override
          FROM students s
          JOIN parents p ON p.id = s.parent_id
          LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
          JOIN cros c ON c.id = s.assigned_cro_id
          WHERE s.archived_at IS NULL
          ORDER BY s.created_at DESC
          LIMIT 25;
        `
      : await sql<{
          id: string;
          public_code: string;
          student_name: string;
          grade: string | null;
          current_stage: string;
          streak_days: number;
          streak_freezes: number;
          cro_name: string;
          parent_timezone: string;
          quiet_hours_override: Record<string, unknown> | null;
        }[]>`
          SELECT DISTINCT ON (s.id)
            s.id, s.public_code, s.student_name, s.grade, s.current_stage,
            s.streak_days, s.streak_freezes, c.name AS cro_name,
            p.timezone AS parent_timezone,
            COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS quiet_hours_override
          FROM students s
          JOIN parents p ON p.id = s.parent_id
          LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = ${parentRow!.id}
          JOIN cros c ON c.id = s.assigned_cro_id
          WHERE s.archived_at IS NULL
            AND (s.parent_id = ${parentRow!.id} OR sg.parent_id = ${parentRow!.id})
          ORDER BY s.id, s.created_at ASC;
        `;

  if (children.length === 0) {
    return {
      parent: parentRow,
      children: [],
      activeChild: null,
      guardians: [],
      engagementLogs: [],
      mentorSessions: [],
      config: configRow.config,
      virtualNowIso: now.toISOString(),
    };
  }

  const active =
    (requestedStudentId && children.find((c) => c.id === requestedStudentId)) || children[0]!;

  const [detail] = await sql<{
    admin_parent: {
      id: string;
      parent_code: string | null;
      name: string;
      phone: string;
      email: string;
      timezone: string;
      preferred_channel: 'whatsapp' | 'sms' | 'email';
      companion_passkey: string | null;
    } | null;
    initiative: {
      title: string;
      summary: string;
      current_phase: string;
      mentor_feedback: string | null;
      achievements_json: unknown;
    } | null;
    guardians: Array<{
      id: string;
      parent_id: string;
      parent_code: string | null;
      name: string;
      phone: string;
      email: string;
      relationship: 'parent' | 'guardian';
      is_primary: boolean;
    }>;
    engagement_logs: Array<{ id: string; log_type: string; log_date: string; status: string; payload: unknown }>;
    mentor_sessions: Array<{ id: string; mentor_name: string; topic: string; scheduled_at: string; status: string; notes: string | null }>;
  }[]>`
    SELECT
      CASE WHEN ${claims.role === 'ADMIN'} THEN (
        SELECT json_build_object(
          'id', p.id, 'parent_code', p.parent_code, 'name', p.name, 'phone', p.phone,
          'email', p.email, 'timezone', p.timezone, 'preferred_channel', p.preferred_channel,
          'companion_passkey', p.companion_passkey
        )
        FROM students s JOIN parents p ON p.id = s.parent_id
        WHERE s.id = ${active.id} LIMIT 1
      ) ELSE NULL END AS admin_parent,
      (
        SELECT json_build_object(
          'title', bi.title, 'summary', bi.summary, 'current_phase', bi.current_phase,
          'mentor_feedback', bi.mentor_feedback, 'achievements_json', bi.achievements_json
        )
        FROM business_initiatives bi WHERE bi.student_id = ${active.id}
        ORDER BY (bi.status = 'active') DESC, bi.updated_at DESC LIMIT 1
      ) AS initiative,
      COALESCE((
        SELECT json_agg(row_to_json(g))
        FROM (
          SELECT sg.id, p.id AS parent_id, p.parent_code, p.name, p.phone, p.email, sg.relationship, sg.is_primary
          FROM student_guardians sg JOIN parents p ON p.id = sg.parent_id
          WHERE sg.student_id = ${active.id}
          ORDER BY sg.is_primary DESC, sg.created_at ASC
          LIMIT ${MAX_GUARDIANS_PER_STUDENT}
        ) g
      ), '[]'::json) AS guardians,
      COALESCE((
        SELECT json_agg(row_to_json(el))
        FROM (
          SELECT id, log_type, log_date::text AS log_date, status, payload
          FROM engagement_logs WHERE student_id = ${active.id}
          ORDER BY log_date DESC, created_at DESC LIMIT 14
        ) el
      ), '[]'::json) AS engagement_logs,
      COALESCE((
        SELECT json_agg(row_to_json(ms))
        FROM (
          SELECT id, mentor_name, topic, scheduled_at, status, notes
          FROM mentor_sessions WHERE student_id = ${active.id}
          ORDER BY scheduled_at DESC LIMIT 10
        ) ms
      ), '[]'::json) AS mentor_sessions;
  `;

  if (claims.role === 'ADMIN' && active) {
    parentRow = detail?.admin_parent ?? null;
  }
  const initiative = detail?.initiative ?? null;
  const guardians = Array.isArray(detail?.guardians) ? detail.guardians : [];
  const engagementLogs = Array.isArray(detail?.engagement_logs) ? detail.engagement_logs : [];
  const mentorSessions = Array.isArray(detail?.mentor_sessions) ? detail.mentor_sessions : [];

  return {
    parent: parentRow,
    children: children.map((c) => ({
      id: c.id,
      publicCode: c.public_code,
      studentName: c.student_name,
      grade: c.grade,
      currentStage: c.current_stage,
      streakDays: c.streak_days,
      streakFreezes: c.streak_freezes,
      croName: c.cro_name,
      parentTimezone: c.parent_timezone,
      quietHoursOverride: c.quiet_hours_override
        ? parseJsonColumn<{ startHour?: number; endHour?: number }>(c.quiet_hours_override)
        : null,
    })),
    activeChild: {
      id: active.id,
      publicCode: active.public_code,
      studentName: active.student_name,
      grade: active.grade,
      currentStage: active.current_stage,
      streakDays: active.streak_days,
      streakFreezes: active.streak_freezes,
      croName: active.cro_name,
      parentTimezone: active.parent_timezone,
      quietHoursOverride: active.quiet_hours_override
        ? parseJsonColumn<{ startHour?: number; endHour?: number }>(active.quiet_hours_override)
        : null,
    },
    guardians: guardians.map((g) => ({
      id: g.id,
      parentId: g.parent_id,
      parentCode: g.parent_code,
      name: g.name,
      phone: g.phone,
      email: g.email,
      relationship: g.relationship,
      isPrimary: g.is_primary,
    })),
    businessInitiative: initiative
      ? {
          title: initiative.title,
          summary: initiative.summary,
          currentPhase: initiative.current_phase,
          mentorFeedback: initiative.mentor_feedback,
          achievements: Array.isArray(initiative.achievements_json)
            ? (initiative.achievements_json as string[])
            : [],
        }
      : null,
    engagementLogs: engagementLogs.map((l) => ({
      id: l.id,
      logType: l.log_type,
      logDate: l.log_date,
      status: l.status,
      payload: parseJsonColumn<{ studyMinutes?: number; healthActivity?: string }>(
        l.payload as string | { studyMinutes?: number; healthActivity?: string }
      ),
    })),
    mentorSessions: mentorSessions.map((m) => ({
      id: m.id,
      mentorName: m.mentor_name,
      topic: m.topic,
      scheduledAt: new Date(m.scheduled_at).toISOString(),
      status: m.status,
      notes: m.notes,
    })),
    config: configRow.config,
    virtualNowIso: now.toISOString(),
  };
}

async function assertParentScopeForStudent(
  sql: Sql,
  claims: SessionClaims,
  studentId: string
): Promise<string> {
  if (claims.role === 'ADMIN') {
    const [row] = await sql<{ parent_id: string }[]>`
      SELECT parent_id FROM students WHERE id = ${studentId} AND archived_at IS NULL LIMIT 1;
    `;
    if (!row) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    return row.parent_id;
  }

  const [access] = await sql<{ caller_parent_id: string }[]>`
    SELECT p.id AS caller_parent_id
    FROM parents p
    JOIN students s ON s.id = ${studentId} AND s.archived_at IS NULL
    LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
    WHERE p.user_id = ${claims.sub}
      AND (s.parent_id = p.id OR sg.parent_id = p.id)
    LIMIT 1;
  `;
  if (!access) {
    const err = new Error('Forbidden: student is outside your family scope');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  return access.caller_parent_id;
}

export async function addStudentGuardian(
  sql: Sql,
  claims: SessionClaims,
  input: {
    studentId: string;
    name: string;
    phone: string;
    email: string;
    relationship: 'parent' | 'guardian';
  }
) {
  await assertParentScopeForStudent(sql, claims, input.studentId);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`guardians:${input.studentId}`}));`;
    const [cntRow] = await tx<{ cnt: string }[]>`
      SELECT COUNT(*)::text AS cnt FROM student_guardians WHERE student_id = ${input.studentId};
    `;
    if (Number(cntRow?.cnt ?? '0') >= MAX_GUARDIANS_PER_STUDENT) {
      const err = new Error(`Maximum ${MAX_GUARDIANS_PER_STUDENT} parents/guardians allowed per student`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    let [guardianParent] = await tx<{ id: string }[]>`
      SELECT id FROM parents
      WHERE phone = ${input.phone} OR lower(email) = lower(${input.email})
      LIMIT 1
      FOR UPDATE;
    `;

    if (!guardianParent) {
      try {
        [guardianParent] = await tx<{ id: string }[]>`
          INSERT INTO parents (name, phone, email, timezone, created_at)
          VALUES (${input.name}, ${input.phone}, ${input.email.toLowerCase()}, 'Asia/Kolkata', ${now})
          RETURNING id;
        `;
      } catch (pgErr) {
        if ((pgErr as { code?: string })?.code === '23505') {
          const err = new Error('Guardian phone or email conflicts with an existing family record');
          (err as Error & { statusCode?: number }).statusCode = 409;
          throw err;
        }
        throw pgErr;
      }
    }

    const [dupLink] = await tx<{ id: string }[]>`
      SELECT id FROM student_guardians WHERE student_id = ${input.studentId} AND parent_id = ${guardianParent!.id};
    `;
    if (dupLink) {
      const err = new Error('This guardian is already linked to this student');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    await tx`
      INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
      VALUES (${input.studentId}, ${guardianParent!.id}, ${input.relationship}, false, ${now});
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'GUARDIAN_LINKED',
      targetType: 'student',
      targetId: input.studentId,
      reason: `Added ${input.relationship} (${input.name})`,
      diffJson: { relationship: input.relationship, email: input.email.toLowerCase() },
      createdAt: now,
    });
  });

  return getParentPortalOverview(sql, claims, input.studentId);
}

export async function removeStudentGuardian(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  guardianLinkId: string
) {
  await assertParentScopeForStudent(sql, claims, studentId);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string; is_primary: boolean }[]>`
      SELECT id, is_primary FROM student_guardians
      WHERE id = ${guardianLinkId} AND student_id = ${studentId}
      LIMIT 1;
    `;
    if (!row) {
      const err = new Error('Guardian link not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (row.is_primary) {
      const err = new Error('Primary parent contact cannot be removed');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    await tx`DELETE FROM student_guardians WHERE id = ${guardianLinkId};`;
    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'GUARDIAN_REMOVED',
      targetType: 'student',
      targetId: studentId,
      reason: 'Removed secondary guardian from student profile',
      diffJson: { guardianLinkId },
      createdAt: now,
    });
  });

  return getParentPortalOverview(sql, claims, studentId);
}

export async function updateStudentGuardian(
  sql: Sql,
  claims: SessionClaims,
  input: {
    studentId: string;
    guardianLinkId: string;
    name: string;
    phone: string;
    relationship: 'parent' | 'guardian';
  }
) {
  await assertParentScopeForStudent(sql, claims, input.studentId);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    const [linkRow] = await tx<{ id: string; parent_id: string }[]>`
      SELECT id, parent_id FROM student_guardians
      WHERE id = ${input.guardianLinkId} AND student_id = ${input.studentId}
      FOR UPDATE;
    `;
    if (!linkRow) {
      const err = new Error('Guardian link not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    try {
      await tx`
        UPDATE parents SET name = ${input.name}, phone = ${input.phone} WHERE id = ${linkRow.parent_id};
      `;
    } catch (pgErr) {
      if ((pgErr as { code?: string })?.code === '23505') {
        const err = new Error('That phone number belongs to another registered guardian');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
      throw pgErr;
    }

    await tx`
      UPDATE student_guardians SET relationship = ${input.relationship} WHERE id = ${linkRow.id};
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'GUARDIAN_UPDATED',
      targetType: 'student',
      targetId: input.studentId,
      reason: `Updated guardian ${input.name} (${input.relationship})`,
      diffJson: { guardianLinkId: linkRow.id, relationship: input.relationship },
      createdAt: now,
    });
  });

  return getParentPortalOverview(sql, claims, input.studentId);
}

export async function updateParentFamilySettings(
  sql: Sql,
  claims: SessionClaims,
  input: {
    studentId: string;
    name: string;
    phone: string;
    timezone: string;
    preferredChannel?: 'whatsapp' | 'sms' | 'email';
    quietHoursOverride: { startHour: number; endHour: number } | null;
  }
) {
  const callerParentId = await assertParentScopeForStudent(sql, claims, input.studentId);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  await sql.begin(async (tx) => {
    try {
      await tx`
        UPDATE parents
        SET name = ${input.name},
            phone = ${input.phone},
            timezone = ${input.timezone},
            preferred_channel = COALESCE(${input.preferredChannel ?? null}, preferred_channel)
        WHERE id = ${callerParentId};
      `;
    } catch (pgErr) {
      if ((pgErr as { code?: string })?.code === '23505') {
        const err = new Error('That phone number belongs to another registered guardian');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
      throw pgErr;
    }

    const qhJson =
      input.quietHoursOverride === null
        ? null
        : tx.json({
            startHour: input.quietHoursOverride.startHour,
            startMinute: 0,
            endHour: input.quietHoursOverride.endHour,
            endMinute: 0,
          } as never);

    await tx`
      INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, quiet_hours_override)
      VALUES (${input.studentId}, ${callerParentId}, 'parent', true, ${qhJson})
      ON CONFLICT (student_id, parent_id)
      DO UPDATE SET quiet_hours_override = EXCLUDED.quiet_hours_override;
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'PARENT_PREFERENCES_UPDATED',
      targetType: 'student',
      targetId: input.studentId,
      reason: 'Parent updated profile and per-student quiet hours',
      diffJson: { timezone: input.timezone, quietHoursOverride: input.quietHoursOverride },
      createdAt: now,
    });
  });

  return getParentPortalOverview(sql, claims, input.studentId);
}
