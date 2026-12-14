import type { Sql } from 'postgres';
import { hashToken } from '../../core/security';
import { type StudentStage } from '../../core/state-machine';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { transitionStudentStageAndEnqueue } from '../outbox/service';

export async function inspectApkToken(sql: Sql, rawToken: string) {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 128) {
    return { status: 'invalid' as const };
  }
  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  const [row] = await sql<{
    student_id: string;
    student_name: string;
    current_stage: StudentStage;
    expires_at: Date;
    used_at: Date | null;
    app_installed_at: Date | null;
    first_login_at: Date | null;
  }[]>`
    SELECT
      ot.student_id, s.student_name, s.current_stage,
      ot.expires_at, ot.used_at, s.app_installed_at, s.first_login_at
    FROM onboarding_tokens ot
    JOIN students s ON s.id = ot.student_id
    WHERE ot.token_hash = ${tokenHash}
      AND ot.purpose = 'apk_install'
      AND s.archived_at IS NULL
    LIMIT 1;
  `;

  if (!row) return { status: 'invalid' as const };
  if (row.used_at !== null) {
    return { status: 'already_used' as const };
  }
  if (row.expires_at.getTime() <= now.getTime()) {
    return { status: 'expired' as const };
  }
  return {
    status: 'valid' as const,
    studentName: row.student_name,
    currentStage: row.current_stage,
    installed: Boolean(row.app_installed_at),
    firstLoginDone: Boolean(row.first_login_at),
  };
}

/**
 * Step 2 of 3-step attribution: APP_INSTALL_BOOT (APK downloaded & opened on device).
 * Deliberately keeps Stage 4 reminders alive until FIRST_LOGIN_CONFIRMED completes.
 */
export async function recordApkInstallBoot(
  sql: Sql,
  rawToken: string,
  deviceId: string,
  devicePrecheck?: { os: string; storageMb: number; compatible: boolean }
) {
  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  return sql.begin(async (tx) => {
    const [tok] = await tx<{
      id: string;
      student_id: string;
      expires_at: Date;
      used_at: Date | null;
      current_stage: StudentStage;
      app_installed_at: Date | null;
    }[]>`
      SELECT ot.id, ot.student_id, ot.expires_at, ot.used_at, s.current_stage, s.app_installed_at
      FROM onboarding_tokens ot
      JOIN students s ON s.id = ot.student_id
      WHERE ot.token_hash = ${tokenHash}
        AND ot.purpose = 'apk_install'
        AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!tok) {
      const err = new Error('Invalid APK install token');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (tok.used_at !== null) {
      const err = new Error('APK install link has already been consumed');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (tok.expires_at.getTime() <= now.getTime()) {
      const err = new Error('APK install token expired');
      (err as Error & { statusCode?: number }).statusCode = 410;
      throw err;
    }

    await tx`
      UPDATE students
      SET apk_clicked_at = COALESCE(apk_clicked_at, ${now}),
          app_installed_at = COALESCE(app_installed_at, ${now}),
          device_id = COALESCE(device_id, ${deviceId}),
          device_precheck_json = COALESCE(${devicePrecheck ? tx.json(devicePrecheck as never) : null}, device_precheck_json)
      WHERE id = ${tok.student_id};
    `;

    let nextStage: StudentStage = tok.current_stage;
    if (tok.current_stage === 'APK_LINK_SENT') {
      await transitionStudentStageAndEnqueue(tx, {
        studentId: tok.student_id,
        fromStage: 'APK_LINK_SENT',
        toStage: 'APP_INSTALLED',
        triggerSource: 'apk_install_boot',
        actorId: deviceId,
        reason: 'APK installed and booted; awaiting student first login',
        now,
      });
      nextStage = 'APP_INSTALLED';
    }

    await appendAuditLog(tx, {
      actorId: tok.student_id,
      actorRole: 'STUDENT',
      action: 'APK_INSTALL_BOOT',
      targetType: 'student',
      targetId: tok.student_id,
      reason: 'APK install boot handshake recorded (Stage 4 reminders kept armed)',
      diffJson: { deviceId, stage: nextStage },
      createdAt: now,
    });

    return { ok: true, studentId: tok.student_id, stage: nextStage };
  });
}

/**
 * Step 3 of 3-step attribution: FIRST_LOGIN_CONFIRMED.
 * Consumes single-use APK handshake token, cancels Stage 4 reminders, and unlocks Stage 5.
 */
export async function confirmFirstLoginHandshake(
  sql: Sql,
  rawToken: string,
  deviceId: string
) {
  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  return sql.begin(async (tx) => {
    const [tok] = await tx<{
      id: string;
      student_id: string;
      user_id: string | null;
      student_name: string;
      expires_at: Date;
      used_at: Date | null;
      current_stage: StudentStage;
    }[]>`
      SELECT ot.id, ot.student_id, s.user_id, s.student_name, ot.expires_at, ot.used_at, s.current_stage
      FROM onboarding_tokens ot
      JOIN students s ON s.id = ot.student_id
      WHERE ot.token_hash = ${tokenHash}
        AND ot.purpose = 'apk_install'
        AND s.archived_at IS NULL
      FOR UPDATE;
    `;
    if (!tok) {
      const err = new Error('Invalid APK handshake token');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (tok.used_at !== null) {
      const err = new Error('APK handshake link has already been used');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (tok.expires_at.getTime() <= now.getTime()) {
      const err = new Error('APK handshake token expired');
      (err as Error & { statusCode?: number }).statusCode = 410;
      throw err;
    }

    let studentUserClaims: {
      id: string;
      email: string;
      name: string;
      tokenVersion: number;
    } | null = null;

    if (tok.user_id) {
      const [u] = await tx<{ id: string; email: string; name: string; token_version: number }[]>`
        SELECT id, email, name, token_version
        FROM users
        WHERE id = ${tok.user_id}
          AND archived_at IS NULL
          AND (locked_until IS NULL OR locked_until <= NOW())
        LIMIT 1;
      `;
      if (u) {
        studentUserClaims = { id: u.id, email: u.email, name: u.name, tokenVersion: u.token_version };
      }
    }

    await tx`UPDATE onboarding_tokens SET used_at = ${now} WHERE id = ${tok.id};`;

    await tx`
      UPDATE students
      SET apk_clicked_at = COALESCE(apk_clicked_at, ${now}),
          app_installed_at = COALESCE(app_installed_at, ${now}),
          first_login_at = COALESCE(first_login_at, ${now}),
          device_id = COALESCE(device_id, ${deviceId})
      WHERE id = ${tok.student_id};
    `;

    if (
      tok.current_stage === 'APK_LINK_SENT' ||
      tok.current_stage === 'APP_INSTALLED' ||
      tok.current_stage === 'ESCALATED_TO_CRO'
    ) {
      await transitionStudentStageAndEnqueue(tx, {
        studentId: tok.student_id,
        fromStage: tok.current_stage,
        toStage: 'FIRST_LOGIN_DONE',
        triggerSource: 'first_login_handshake',
        actorId: tok.user_id ?? deviceId,
        reason: 'Student completed APK install & first authenticated login',
        now,
        cancelPriorQueuedJobs: true,
        resetReminderCount: true,
        clearPaused: true,
      });

      await tx`
        UPDATE needs_attention
        SET status = 'resolved', resolved_by = 'first_login_handshake', resolved_reason = 'Student logged in', resolved_at = ${now}
        WHERE student_id = ${tok.student_id}
          AND category = 'MAX_REMINDERS_ESCALATED'
          AND status IN ('open', 'snoozed');
      `;
    }

    await appendAuditLog(tx, {
      actorId: tok.user_id ?? tok.student_id,
      actorRole: 'STUDENT',
      action: 'FIRST_LOGIN_HANDSHAKE_CONFIRMED',
      targetType: 'student',
      targetId: tok.student_id,
      reason: 'App installed & first login verified atomically',
      diffJson: { deviceId },
      createdAt: now,
    });

    return {
      ok: true,
      studentId: tok.student_id,
      studentName: tok.student_name,
      studentUserClaims,
    };
  });
}
