import type { Sql, TransactionSql } from 'postgres';
import { appendAuditLog } from './audit';
import { invalidateConfigAndTreeCaches } from './config-repo';
import { ROHAN_DEMO_BASELINE } from './seed-common';

function httpError(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

const BASELINE_STUDENT_EMAILS = new Set([
  ROHAN_DEMO_BASELINE.email,
  'ananya.kapoor@org-demo.local',
  'kavya.iyer@org-demo.local',
]);

const BASELINE_PARENT_EMAILS = new Set([
  'neha.parent@org-demo.local',
  'rajesh.kapoor@org-demo.local',
  'meenakshi.guardian@org-demo.local',
  'priya.iyer@org-demo.local',
  'vikram.rao@org-demo.local',
]);

async function restoreRohanBaseline(tx: TransactionSql, rohanId: string, croId: string) {
  const baseDate = new Date(ROHAN_DEMO_BASELINE.baseDateIso);

  await tx`
    UPDATE students
    SET current_stage = 'ACTIVE_ENGAGED',
        stage_entered_at = ${baseDate},
        automation_paused = false,
        reminder_count = 0,
        tree_version_pinned = 1,
        config_version_pinned = NULL,
        streak_days = 6,
        streak_freezes = 2,
        archived_at = NULL
    WHERE id = ${rohanId};
  `;

  await tx`DELETE FROM parent_change_requests WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM business_initiatives WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM mentor_sessions WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM student_answers WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM engagement_logs WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM needs_attention WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM notification_attempts WHERE student_id = ${rohanId};`;
  await tx`DELETE FROM outbox_jobs WHERE student_id = ${rohanId};`;

  const nodeIds = ROHAN_DEMO_BASELINE.answers.map(([nodeId]) => nodeId);
  const answerPayloads = ROHAN_DEMO_BASELINE.answers.map(([, val]) => JSON.stringify(val));
  await tx`
    INSERT INTO student_answers (student_id, tree_version, node_id, answer_json, is_active, answered_at)
    SELECT ${rohanId}, 1, nid, payload::jsonb, true, ${baseDate}
    FROM unnest(${nodeIds}::text[], ${answerPayloads}::text[]) AS t(nid, payload)
    ON CONFLICT DO NOTHING;
  `;

  const logDates = ROHAN_DEMO_BASELINE.historyEntries.map((h) => h.date);
  const logStatuses = ROHAN_DEMO_BASELINE.historyEntries.map((h) => h.status);
  const logPayloads = ROHAN_DEMO_BASELINE.historyEntries.map((h) => JSON.stringify(h.payload));
  await tx`
    INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
    SELECT ${rohanId}, 'study_health', d::date, st, p::jsonb, ${baseDate}
    FROM unnest(${logDates}::text[], ${logStatuses}::text[], ${logPayloads}::text[]) AS t(d, st, p)
    ON CONFLICT DO NOTHING;
  `;

  const mNames = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.mentorName);
  const mTopics = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.topic);
  const mTimes = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.scheduledAtIso);
  const mStatuses = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.status);
  const mNotes = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.notes);
  const mUrls = ROHAN_DEMO_BASELINE.mentorSessions.map((m) => m.meetUrl);
  await tx`
    INSERT INTO mentor_sessions (student_id, cro_id, mentor_name, topic, scheduled_at, status, notes, meet_url, assigned_by, created_at, updated_at)
    SELECT ${rohanId}, ${croId}, mn, mt, msched::timestamptz, mst, mnote, murl, 'mentor', ${baseDate}, ${baseDate}
    FROM unnest(${mNames}::text[], ${mTopics}::text[], ${mTimes}::text[], ${mStatuses}::text[], ${mNotes}::text[], ${mUrls}::text[]) AS t(mn, mt, msched, mst, mnote, murl);
  `;

  const init = ROHAN_DEMO_BASELINE.initiative;
  const [initRow] = await tx<{ id: string }[]>`
    INSERT INTO business_initiatives (student_id, title, summary, current_phase, mentor_feedback, achievements_json, status, created_at, updated_at)
    VALUES (
      ${rohanId},
      ${init.title},
      ${init.summary},
      ${init.currentPhase},
      ${init.mentorFeedback},
      ${tx.json(init.achievements as never)},
      'active',
      ${baseDate},
      ${baseDate}
    )
    RETURNING id;
  `;
  if (initRow) {
    const tPhases = init.tasks.map((t) => t.phase);
    const tTitles = init.tasks.map((t) => t.title);
    const tStatuses = init.tasks.map((t) => t.status);
    const tDues = init.tasks.map((t) => t.dueLabel);
    await tx`
      INSERT INTO initiative_tasks (initiative_id, phase, title, status, due_label, created_at)
      SELECT ${initRow.id}, ph, tt, st, dl, ${baseDate}
      FROM unnest(${tPhases}::text[], ${tTitles}::text[], ${tStatuses}::text[], ${tDues}::text[]) AS t(ph, tt, st, dl);
    `;
  }
}

/**
 * Restores the clean demo snapshot by removing ad-hoc test students,
 * restoring baseline student Rohan Kapoor, and resetting sim_clock to Real Time.
 */
export async function resetDemoSnapshot(
  sql: Sql,
  actorId: string,
  reason = 'Admin reset cohort snapshot to baseline'
): Promise<{ removedStudents: number; resetAt: string }> {
  const realNow = new Date();
  let removedStudents = 0;

  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO sim_clock (id, offset_ms, updated_at)
      VALUES (1, 0, ${realNow})
      ON CONFLICT (id) DO UPDATE SET offset_ms = 0, updated_at = ${realNow};
    `;

    const extraStudents = await tx<{ id: string; user_id: string | null; parent_id: string }[]>`
      SELECT s.id, s.user_id, s.parent_id
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE (s.student_email IS NULL OR lower(s.student_email) != ALL(${Array.from(BASELINE_STUDENT_EMAILS)}::text[]))
        AND NOT (lower(s.student_name) = 'devika rao' AND lower(p.email) = 'vikram.rao@org-demo.local');
    `;

    removedStudents = extraStudents.length;
    if (extraStudents.length > 0) {
      const sIds = extraStudents.map((s) => s.id);
      await tx`DELETE FROM parent_change_requests WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM business_initiatives WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM mentor_sessions WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM student_guardians WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM student_answers WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM engagement_logs WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM needs_attention WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM notification_attempts WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM outbox_jobs WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM onboarding_tokens WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM stage_transitions WHERE student_id = ANY(${sIds}::uuid[]);`;
      await tx`DELETE FROM students WHERE id = ANY(${sIds}::uuid[]);`;

      const uIds = extraStudents.map((s) => s.user_id).filter((id): id is string => Boolean(id));
      if (uIds.length > 0) {
        await tx`DELETE FROM users WHERE id = ANY(${uIds}::uuid[]);`;
      }
    }

    await tx`
      UPDATE students
      SET config_version_pinned = NULL, archived_at = NULL
      WHERE lower(COALESCE(student_email, '')) = ANY(${Array.from(BASELINE_STUDENT_EMAILS)}::text[])
         OR lower(student_name) = 'devika rao';
    `;

    const [rohan] = await tx<{ id: string; assigned_cro_id: string }[]>`
      SELECT id, assigned_cro_id
      FROM students
      WHERE lower(student_email) = ${ROHAN_DEMO_BASELINE.email}
      LIMIT 1 FOR UPDATE;
    `;
    if (rohan) {
      await restoreRohanBaseline(tx, rohan.id, rohan.assigned_cro_id);
    }

    await tx`
      DELETE FROM parents p
      WHERE lower(p.email) != ALL(${Array.from(BASELINE_PARENT_EMAILS)}::text[])
        AND NOT EXISTS (SELECT 1 FROM students s WHERE s.parent_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM student_guardians sg WHERE sg.parent_id = p.id);
    `;
    await tx`DELETE FROM idempotency_keys WHERE created_at > ${new Date(0)};`;

    await appendAuditLog(tx, {
      actorId,
      actorRole: 'ADMIN',
      action: 'DEMO_SNAPSHOT_RESET',
      targetType: 'system',
      targetId: 'sim_clock',
      reason,
      diffJson: { removedStudents },
      createdAt: realNow,
    });
  });

  invalidateConfigAndTreeCaches();
  return { removedStudents, resetAt: realNow.toISOString() };
}

/**
 * Resets the demo student workspace (rohan.student@org-demo.local) back to baseline answers,
 * logs, streak, mentor sessions, and starter venture without touching other cohort rows.
 */
export async function resetStudentDemoAccount(
  sql: Sql,
  studentId: string,
  actorId: string,
  actorRole: 'STUDENT' | 'ADMIN'
): Promise<{ resetAt: string }> {
  const realNow = new Date();

  await sql.begin(async (tx) => {
    const [student] = await tx<{ id: string; student_email: string | null; assigned_cro_id: string }[]>`
      SELECT id, student_email, assigned_cro_id
      FROM students
      WHERE id = ${studentId} AND archived_at IS NULL
      LIMIT 1 FOR UPDATE;
    `;
    if (!student) throw httpError('Student not found', 404);
    if (student.student_email?.toLowerCase() !== ROHAN_DEMO_BASELINE.email) {
      throw httpError('Only the Student Demo workspace can be reset from this action', 403);
    }

    await restoreRohanBaseline(tx, student.id, student.assigned_cro_id);

    await appendAuditLog(tx, {
      actorId,
      actorRole,
      action: 'DEMO_STUDENT_RESET',
      targetType: 'student',
      targetId: student.id,
      reason: 'Reset demo student workspace to clean seeded snapshot',
      diffJson: { studentEmail: student.student_email },
      createdAt: realNow,
    });
  });

  invalidateConfigAndTreeCaches();
  return { resetAt: realNow.toISOString() };
}
