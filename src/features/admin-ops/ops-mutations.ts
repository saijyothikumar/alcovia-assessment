import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import { generateOpaqueToken, hashPassword, hashToken, type SessionClaims, type UserRole } from '@/core/security';
import { appendAuditLog } from '@/db/audit';
import { getDbVirtualClock } from '@/db/clock-repo';
import { drainOutboxBatch } from '@/features/outbox/service';
import { manualResendStudentStep } from './service';

export async function fixStudentContact(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  input: {
    parentPhone?: string;
    parentEmail?: string;
    studentPhone?: string;
    timezone?: string;
    quietHoursOverride?: { startHour: number; endHour: number } | null;
    resendAfterFix: boolean;
    reason: string;
  },
  baseUrl: string
) {
  const now = (await getDbVirtualClock(sql)).now();

  await sql.begin(async (tx) => {
    const [row] = await tx<{
      id: string;
      parent_id: string;
      assigned_cro_id: string;
      parent_phone: string;
      parent_email: string;
      student_phone: string | null;
      timezone: string;
    }[]>`
      SELECT s.id, s.parent_id, s.assigned_cro_id, p.phone AS parent_phone, p.email AS parent_email, s.student_phone, p.timezone
      FROM students s JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!row) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (claims.role === 'CRO' && claims.croId !== row.assigned_cro_id) {
      const err = new Error('Forbidden: student outside CRO scope');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }

    const nextParentPhone = input.parentPhone ?? row.parent_phone;
    const nextParentEmail = input.parentEmail ?? row.parent_email;
    const nextTimezone = input.timezone ?? row.timezone;
    const nextStudentPhone = input.studentPhone !== undefined ? input.studentPhone || null : row.student_phone;

    try {
      await tx`
        UPDATE parents SET phone = ${nextParentPhone}, email = ${nextParentEmail}, timezone = ${nextTimezone}
        WHERE id = ${row.parent_id};
      `;
    } catch (pgErr) {
      if ((pgErr as { code?: string })?.code === '23505') {
        const err = new Error('Another family already uses that parent phone or email');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
      throw pgErr;
    }

    if (input.quietHoursOverride !== undefined) {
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
        VALUES (${studentId}, ${row.parent_id}, 'parent', true, ${qhJson})
        ON CONFLICT (student_id, parent_id) DO UPDATE SET quiet_hours_override = EXCLUDED.quiet_hours_override;
      `;
    }

    await tx`UPDATE students SET student_phone = ${nextStudentPhone} WHERE id = ${studentId};`;

    await tx`
      UPDATE needs_attention
      SET status = 'resolved', resolved_by = ${claims.sub}, resolved_reason = ${input.reason}, resolved_at = ${now}
      WHERE student_id = ${studentId}
        AND category IN ('BOUNCED_EMAIL', 'INVALID_PHONE', 'FAILED_DELIVERY')
        AND status IN ('open', 'snoozed');
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'FIX_CONTACT_DETAILS',
      targetType: 'student',
      targetId: studentId,
      reason: input.reason,
      diffJson: { parentPhone: nextParentPhone, parentEmail: nextParentEmail, studentPhone: nextStudentPhone, timezone: nextTimezone },
      createdAt: now,
    });
  });

  let resendExecuted = false;
  let resendSkippedReason: string | undefined;
  if (input.resendAfterFix) {
    try {
      await manualResendStudentStep(sql, claims, studentId, `Resend after contact fix: ${input.reason}`, baseUrl);
      resendExecuted = true;
    } catch (resendErr) {
      const sc = (resendErr as { statusCode?: number })?.statusCode;
      if (sc && sc >= 400 && sc < 500) {
        resendSkippedReason = resendErr instanceof Error ? resendErr.message : 'Resend skipped';
      } else {
        throw resendErr;
      }
    }
  }

  return { ok: true, resendExecuted, ...(resendSkippedReason ? { resendSkippedReason } : {}) };
}

export async function assignStudentCroAndSendCredentials(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  input: { croId: string; sendWelcomeCredentials?: boolean; targetRole?: 'STUDENT' | 'PARENT' | 'BOTH'; reason: string },
  baseUrl: string
) {
  const now = (await getDbVirtualClock(sql)).now();
  const realNow = new Date();
  let enqueued = false;

  await sql.begin(async (tx) => {
    const [cro] = await tx<{ id: string; name: string; cro_code: string | null }[]>`
      SELECT id, name, cro_code FROM cros WHERE id = ${input.croId} AND active = true LIMIT 1;
    `;
    if (!cro) {
      const err = new Error('Selected Advisor (CRO) not found or inactive');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const [student] = await tx<{
      id: string;
      student_name: string;
      student_email: string | null;
      user_id: string | null;
      parent_id: string;
      parent_name: string;
      parent_email: string;
      parent_user_id: string | null;
      assigned_cro_id: string;
    }[]>`
      SELECT s.id, s.student_name, s.student_email, s.user_id, s.assigned_cro_id,
             p.id AS parent_id, p.name AS parent_name, p.email AS parent_email, p.user_id AS parent_user_id
      FROM students s JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${studentId} AND s.archived_at IS NULL FOR UPDATE OF s;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    await tx`UPDATE students SET assigned_cro_id = ${cro.id} WHERE id = ${student.id};`;

    if (input.sendWelcomeCredentials) {
      const target = input.targetRole ?? 'BOTH';
      const rolesToSend: Array<'PARENT' | 'STUDENT'> = target === 'BOTH' ? ['PARENT', 'STUDENT'] : [target];

      for (const r of rolesToSend) {
        const email = r === 'PARENT' ? student.parent_email : student.student_email;
        const userId = r === 'PARENT' ? student.parent_user_id : student.user_id;
        if (!email) continue;

        const tempPass = `Org@${crypto.randomBytes(6).toString('base64url')}`;
        const passHash = await hashPassword(tempPass);
        let resolvedUserId = userId;

        if (resolvedUserId) {
          await tx`UPDATE users SET password_hash = ${passHash}, must_change_password = true WHERE id = ${resolvedUserId};`;
        } else {
          const [createdUser] = await tx<{ id: string }[]>`
            INSERT INTO users (email, name, role, password_hash, must_change_password, created_at)
            VALUES (${email.toLowerCase()}, ${r === 'PARENT' ? student.parent_name : student.student_name}, ${r}, ${passHash}, true, ${realNow})
            ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, must_change_password = true
            RETURNING id;
          `;
          resolvedUserId = createdUser!.id;
          if (r === 'PARENT') {
            await tx`UPDATE parents SET user_id = ${resolvedUserId} WHERE id = ${student.parent_id};`;
          } else {
            await tx`UPDATE students SET user_id = ${resolvedUserId} WHERE id = ${student.id};`;
          }
        }

        const rawTok = generateOpaqueToken();
        const tokHash = hashToken(rawTok);
        await tx`
          INSERT INTO onboarding_tokens (student_id, user_id, purpose, token_hash, expires_at, created_at)
          VALUES (${student.id}, ${resolvedUserId}, 'password_reset', ${tokHash}, ${new Date(realNow.getTime() + 86_400_000)}, ${realNow});
        `;
        const signInLink = `${baseUrl}/reset-password/${rawTok}`;

        await tx`
          INSERT INTO outbox_jobs (
            student_id, job_type, expected_stage, channel_fallback_chain,
            channel_attempt_index, recipient_role, payload, status, attempts,
            max_attempts, run_at, created_at, dedup_key
          )
          VALUES (
            ${student.id}, 'PORTAL_CREDENTIALS', 'ANY', '["email"]'::jsonb, 0, ${r},
            ${tx.json({
              recipientName: r === 'PARENT' ? student.parent_name : student.student_name,
              loginEmail: email,
              tempPassword: tempPass,
              loginUrl: signInLink,
              bypassQuietHours: true,
            } as never)},
            'queued', 0, 3, ${now}, ${now},
            ${`manual_welcome:${student.id}:${r}:${realNow.getTime()}`}
          );
        `;
        enqueued = true;
      }
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: 'ADMIN',
      action: 'ASSIGN_CRO_AND_CREDENTIALS',
      targetType: 'student',
      targetId: student.id,
      reason: input.reason,
      diffJson: {
        previousCroId: student.assigned_cro_id,
        assignedCroId: cro.id,
        croCode: cro.cro_code,
        sentCredentials: Boolean(input.sendWelcomeCredentials),
      },
      createdAt: now,
    });
  });

  if (enqueued) {
    await drainOutboxBatch(sql, now, 'assign_cro_welcome');
  }
}

export async function archiveOrRestoreStudent(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  archived: boolean,
  reason: string
) {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    const [stu] = await tx<{ id: string }[]>`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE;`;
    if (!stu) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    await tx`
      UPDATE students
      SET archived_at = ${archived ? now : null},
          automation_paused = ${archived ? true : tx`automation_paused`}
      WHERE id = ${studentId};
    `;
    if (archived) {
      await tx`UPDATE outbox_jobs SET status = 'paused' WHERE student_id = ${studentId} AND status = 'queued';`;
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: 'ADMIN',
      action: archived ? 'STUDENT_ARCHIVED' : 'STUDENT_RESTORED',
      targetType: 'student',
      targetId: studentId,
      reason,
      diffJson: { archived },
      createdAt: now,
    });
  });
}

export async function resolveParentChangeRequest(
  sql: Sql,
  claims: SessionClaims,
  requestId: string,
  decision: 'approve' | 'reject',
  reason: string
) {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    const [reqRow] = await tx<{
      id: string;
      student_id: string;
      assigned_cro_id: string;
      proposed_parent_name: string;
      proposed_parent_phone: string;
      proposed_parent_email: string;
      relationship: 'parent' | 'guardian';
      status: string;
    }[]>`
      SELECT pcr.id, pcr.student_id, s.assigned_cro_id,
             pcr.proposed_parent_name, pcr.proposed_parent_phone, pcr.proposed_parent_email,
             pcr.relationship, pcr.status
      FROM parent_change_requests pcr
      JOIN students s ON s.id = pcr.student_id
      WHERE pcr.id = ${requestId}
      FOR UPDATE OF pcr, s;
    `;
    if (!reqRow) {
      const err = new Error('Parent change request not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (claims.role === 'CRO' && claims.croId !== reqRow.assigned_cro_id) {
      const err = new Error('Forbidden: student is outside your CRO scope');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    if (reqRow.status !== 'pending') {
      const err = new Error(`Request already ${reqRow.status}`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (decision === 'approve') {
      let [parent] = await tx<{ id: string }[]>`
        SELECT id FROM parents
        WHERE phone = ${reqRow.proposed_parent_phone} OR lower(email) = lower(${reqRow.proposed_parent_email})
        LIMIT 1 FOR UPDATE;
      `;
      if (!parent) {
        const [created] = await tx<{ id: string }[]>`
          INSERT INTO parents (name, phone, email, timezone, created_at)
          VALUES (${reqRow.proposed_parent_name}, ${reqRow.proposed_parent_phone}, ${reqRow.proposed_parent_email.toLowerCase()}, 'Asia/Kolkata', ${now})
          RETURNING id;
        `;
        parent = created!;
      } else {
        await tx`UPDATE parents SET name = ${reqRow.proposed_parent_name} WHERE id = ${parent.id};`;
      }

      await tx`UPDATE students SET parent_id = ${parent.id} WHERE id = ${reqRow.student_id};`;
      await tx`
        INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
        VALUES (${reqRow.student_id}, ${parent.id}, ${reqRow.relationship}, true, ${now})
        ON CONFLICT (student_id, parent_id) DO UPDATE SET is_primary = true, relationship = EXCLUDED.relationship;
      `;
    }

    await tx`
      UPDATE parent_change_requests
      SET status = ${decision === 'approve' ? 'approved' : 'rejected'},
          reviewed_by_user_id = ${claims.sub}, review_note = ${reason}, reviewed_at = ${now}
      WHERE id = ${requestId};
    `;

    await tx`
      UPDATE needs_attention
      SET status = 'resolved', resolved_by = ${claims.sub}, resolved_reason = ${reason}, resolved_at = ${now}
      WHERE student_id = ${reqRow.student_id} AND category = 'PARENT_CHANGE_APPROVAL' AND status IN ('open', 'snoozed');
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role as 'ADMIN' | 'CRO',
      action: `PARENT_CHANGE_${decision.toUpperCase()}`,
      targetType: 'student',
      targetId: reqRow.student_id,
      reason,
      diffJson: { requestId, proposedEmail: reqRow.proposed_parent_email },
      createdAt: now,
    });
  });
}

export async function resolveNeedsAttentionItem(
  sql: Sql,
  claims: SessionClaims,
  alertId: string,
  action: 'resolve' | 'snooze' | 'reopen',
  snoozeHours: number,
  reason: string
) {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    const [alert] = await tx<{ id: string; student_id: string; assigned_cro_id: string }[]>`
      SELECT na.id, na.student_id, s.assigned_cro_id
      FROM needs_attention na JOIN students s ON s.id = na.student_id
      WHERE na.id = ${alertId} FOR UPDATE;
    `;
    if (!alert) {
      const err = new Error('Needs attention item not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (claims.role === 'CRO' && claims.croId !== alert.assigned_cro_id) {
      const err = new Error('Forbidden: alert outside CRO scope');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }

    if (action === 'resolve') {
      await tx`
        UPDATE needs_attention
        SET status = 'resolved', resolved_by = ${claims.sub}, resolved_reason = ${reason}, resolved_at = ${now}
        WHERE id = ${alertId};
      `;
    } else if (action === 'snooze') {
      const snoozeUntil = new Date(now.getTime() + snoozeHours * 3_600_000);
      await tx`UPDATE needs_attention SET status = 'snoozed', snoozed_until = ${snoozeUntil} WHERE id = ${alertId};`;
    } else {
      try {
        await tx`
          UPDATE needs_attention
          SET status = 'open', snoozed_until = NULL, resolved_by = NULL, resolved_reason = NULL, resolved_at = NULL
          WHERE id = ${alertId};
        `;
      } catch (pgErr) {
        if ((pgErr as { code?: string })?.code === '23505') {
          const err = new Error('An active alert of this category is already open for this student');
          (err as Error & { statusCode?: number }).statusCode = 409;
          throw err;
        }
        throw pgErr;
      }
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role as UserRole,
      action: `NEEDS_ATTENTION_${action.toUpperCase()}`,
      targetType: 'needs_attention',
      targetId: alertId,
      reason,
      diffJson: { studentId: alert.student_id, action },
      createdAt: now,
    });
  });
}
