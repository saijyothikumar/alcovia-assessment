import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import { computeReminderRunAt, computeStudentJitterSeconds, resolveQuietHours } from '../../core/quiet-hours';
import { generateOpaqueToken, hashPassword, hashToken } from '../../core/security';
import { isIdempotentNoOpTransition, type StudentStage } from '../../core/state-machine';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { drainOutboxBatch, transitionStudentStageAndEnqueue } from '../outbox/service';

export type ParentTokenState =
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'already_used'; stage: StudentStage }
  | {
      status: 'valid';
      expiresAtIso: string;
      hasStudentPhone: boolean;
    };

/**
 * Strictly READ-ONLY check used by GET /onboard/[token].
 * Preview crawlers (WhatsApp/2.x, SafeLinks) never mutate used_at or read PII.
 */
export async function inspectParentFormToken(
  sql: Sql,
  rawToken: string
): Promise<ParentTokenState> {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 128) {
    return { status: 'invalid' };
  }
  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();

  const [row] = await sql<{
    student_id: string;
    purpose: string;
    expires_at: Date;
    used_at: Date | null;
    student_name: string;
    student_phone: string | null;
    current_stage: StudentStage;
    timezone: string;
  }[]>`
    SELECT
      ot.student_id, ot.purpose, ot.expires_at, ot.used_at,
      s.student_name, s.student_phone, s.current_stage,
      p.timezone
    FROM onboarding_tokens ot
    JOIN students s ON s.id = ot.student_id
    JOIN parents p ON p.id = s.parent_id
    WHERE ot.token_hash = ${tokenHash}
      AND ot.purpose = 'parent_form'
      AND s.archived_at IS NULL
    LIMIT 1;
  `;

  if (!row) return { status: 'invalid' };
  if (row.used_at !== null) {
    return { status: 'already_used', stage: row.current_stage };
  }
  if (row.expires_at.getTime() <= now.getTime()) {
    return { status: 'expired' };
  }
  return {
    status: 'valid',
    expiresAtIso: row.expires_at.toISOString(),
    hasStudentPhone: Boolean(row.student_phone),
  };
}

export async function submitParentOnboardingForm(
  sql: Sql,
  rawToken: string,
  input: {
    studentName: string;
    studentPhone?: string;
    studentEmail?: string;
    grade: string;
    timezone: string;
    preferredChannel?: 'whatsapp' | 'sms' | 'email';
    coGuardian?: { name: string; phone: string; email: string };
    consentAccepted: boolean;
  },
  baseUrl: string
) {
  if (!input.consentAccepted) {
    const err = new Error('Parental consent is required');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const config = configRow.config;

  const outcome = await sql.begin(async (tx) => {
    const [tok] = await tx<{
      id: string;
      student_id: string;
      expires_at: Date;
      used_at: Date | null;
      parent_id: string;
      current_stage: StudentStage;
      quiet_hours_override: Record<string, unknown> | null;
    }[]>`
      SELECT
        ot.id, ot.student_id, ot.expires_at, ot.used_at,
        s.parent_id, s.current_stage,
        COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS quiet_hours_override
      FROM onboarding_tokens ot
      JOIN students s ON s.id = ot.student_id
      JOIN parents p ON p.id = s.parent_id
      LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
      WHERE ot.token_hash = ${tokenHash}
        AND ot.purpose = 'parent_form'
        AND s.archived_at IS NULL
      FOR UPDATE OF ot, s;
    `;

    if (!tok) {
      const err = new Error('Invalid onboarding link');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (tok.used_at !== null) {
      const err = new Error('Onboarding form has already been submitted');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (tok.expires_at.getTime() <= now.getTime()) {
      const err = new Error('Onboarding link has expired');
      (err as Error & { statusCode?: number }).statusCode = 410;
      throw err;
    }

    if (isIdempotentNoOpTransition(tok.current_stage, 'APK_LINK_SENT')) {
      await tx`UPDATE onboarding_tokens SET used_at = ${now} WHERE id = ${tok.id};`;
      await appendAuditLog(tx, {
        actorId: tok.student_id,
        actorRole: 'PARENT',
        action: 'PARENT_FORM_LATE_REPLAY',
        targetType: 'student',
        targetId: tok.student_id,
        reason: 'Parent onboarding token consumed idempotently after stage progression',
        diffJson: { currentStage: tok.current_stage },
        createdAt: now,
      });
      return { studentId: tok.student_id, stage: tok.current_stage, apkLink: null };
    }

    await tx`UPDATE onboarding_tokens SET used_at = ${now} WHERE id = ${tok.id};`;

    const cleanStudentPhone =
      input.studentPhone && input.studentPhone.trim() ? input.studentPhone.trim() : null;
    const cleanStudentEmail =
      input.studentEmail && input.studentEmail.trim() ? input.studentEmail.trim().toLowerCase() : null;

    await tx`
      UPDATE parents
      SET timezone = ${input.timezone},
          preferred_channel = COALESCE(${input.preferredChannel ?? null}, preferred_channel)
      WHERE id = ${tok.parent_id};
    `;

    if (input.coGuardian) {
      let [coParent] = await tx<{ id: string }[]>`
        SELECT id FROM parents
        WHERE phone = ${input.coGuardian.phone} OR lower(email) = lower(${input.coGuardian.email})
        LIMIT 1;
      `;
      if (!coParent) {
        const [createdCo] = await tx<{ id: string }[]>`
          INSERT INTO parents (name, phone, email, timezone, created_at)
          VALUES (${input.coGuardian.name}, ${input.coGuardian.phone}, ${input.coGuardian.email.toLowerCase()}, ${input.timezone}, ${now})
          RETURNING id;
        `;
        coParent = createdCo!;
      }
      await tx`
        INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
        VALUES (${tok.student_id}, ${coParent.id}, 'guardian', false, ${now})
        ON CONFLICT (student_id, parent_id) DO NOTHING;
      `;
    }
    try {
      await tx`
        UPDATE students
        SET student_name = ${input.studentName},
            student_phone = ${cleanStudentPhone},
            student_email = COALESCE(${cleanStudentEmail}, student_email),
            grade = ${input.grade}
        WHERE id = ${tok.student_id};
      `;
    } catch (pgErr) {
      if ((pgErr as { code?: string })?.code === '23505') {
        const err = new Error('Another active child under this family already uses that name');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
      throw pgErr;
    }

    // Transition TRIGGERED / PARENT_LINK_SENT / ESCALATED_TO_CRO -> PARENT_FORM_COMPLETED -> APK_LINK_SENT
    if (
      tok.current_stage === 'PARENT_LINK_SENT' ||
      tok.current_stage === 'TRIGGERED'
    ) {
      await transitionStudentStageAndEnqueue(tx, {
        studentId: tok.student_id,
        fromStage: tok.current_stage,
        toStage: 'PARENT_FORM_COMPLETED',
        triggerSource: 'parent_form_submit',
        actorId: 'parent_token',
        reason: 'Parent submitted onboarding form',
        now,
        cancelPriorQueuedJobs: true,
        resetReminderCount: true,
      });
    } else if (tok.current_stage === 'ESCALATED_TO_CRO') {
      await transitionStudentStageAndEnqueue(tx, {
        studentId: tok.student_id,
        fromStage: 'ESCALATED_TO_CRO',
        toStage: 'PARENT_FORM_COMPLETED',
        triggerSource: 'parent_form_submit',
        actorId: 'parent_token',
        reason: 'Parent submitted onboarding form after CRO escalation',
        now,
        cancelPriorQueuedJobs: true,
        resetReminderCount: true,
        clearPaused: true,
      });
    }

    // Resolve any pending Stage 3 escalation alerts cleanly
    await tx`
      UPDATE needs_attention
      SET status = 'resolved', resolved_by = 'parent_form_submit', resolved_reason = 'Parent completed form', resolved_at = ${now}
      WHERE student_id = ${tok.student_id}
        AND category = 'MAX_REMINDERS_ESCALATED'
        AND status IN ('open', 'snoozed');
    `;

    // Mint single-use APK install & handshake token
    const rawApkToken = generateOpaqueToken();
    const apkTokenHash = hashToken(rawApkToken);
    const apkExpiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
    await tx`
      INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
      VALUES (${tok.student_id}, 'apk_install', ${apkTokenHash}, ${apkExpiresAt}, ${now});
    `;

    const apkLink = `${baseUrl}/r/apk/${rawApkToken}`;
    const quietOverride = tok.quiet_hours_override
      ? parseJsonColumn<{ startHour?: number; endHour?: number; timezone?: string }>(tok.quiet_hours_override)
      : null;
    const quietPolicy = resolveQuietHours(quietOverride, config.quietHours, input.timezone);
    const stage4RemRunAt = computeReminderRunAt(
      now,
      config.reminderIntervalHours,
      quietPolicy,
      computeStudentJitterSeconds(tok.student_id)
    );
    const stageEpoch = now.getTime();
    const mobileChain = config.channelFallbackChain.filter((c) => c === 'whatsapp' || c === 'sms');
    const apkMobileChain = mobileChain.length > 0 ? mobileChain : (['whatsapp', 'sms'] as const);

    const jobs = [
      {
        jobType: 'APK_INSTALL_LINK',
        expectedStage: 'APK_LINK_SENT' as const,
        channelFallbackChain: [...apkMobileChain],
        recipientRole: 'PARENT' as const,
        payload: { apkLink, bypassQuietHours: true },
        runAt: now,
        dedupKey: `apk_parent:${tok.student_id}:${stageEpoch}`,
      },
      ...(cleanStudentPhone
        ? [
            {
              jobType: 'APK_INSTALL_LINK',
              expectedStage: 'APK_LINK_SENT' as const,
              channelFallbackChain: [...apkMobileChain],
              recipientRole: 'STUDENT' as const,
              payload: { apkLink, bypassQuietHours: true },
              runAt: now,
              dedupKey: `apk_student:${tok.student_id}:${stageEpoch}`,
            },
          ]
        : []),
      ...(config.maxReminders > 0
        ? [
            {
              jobType: 'STAGE4_REMINDER',
              expectedStage: 'APK_LINK_SENT' as const,
              channelFallbackChain: [...config.channelFallbackChain],
              recipientRole: 'PARENT' as const,
              payload: { apkLink, attemptNumber: 1 },
              runAt: stage4RemRunAt,
              dedupKey: `STAGE4_REMINDER:${tok.student_id}:${stageEpoch}:1`,
            },
            {
              jobType: 'STAGE4_REMINDER',
              expectedStage: 'APK_LINK_SENT' as const,
              channelFallbackChain: ['cro_inbox' as const],
              recipientRole: 'CRO' as const,
              payload: { attemptNumber: 1 },
              runAt: stage4RemRunAt,
              dedupKey: `STAGE4_REMINDER:${tok.student_id}:${stageEpoch}:1:cro`,
            },
          ]
        : []),
    ];

    await transitionStudentStageAndEnqueue(tx, {
      studentId: tok.student_id,
      fromStage: 'PARENT_FORM_COMPLETED',
      toStage: 'APK_LINK_SENT',
      triggerSource: 'stage4_apk_dispatch',
      actorId: 'system-pipeline',
      reason: 'Parent form submitted -> APK link dispatched immediately',
      now,
      jobs,
    });

    // Provision or upgrade STUDENT login cleanly if not yet linked or if studentEmail was just provided
    const [stuUserCheck] = await tx<{
      user_id: string | null;
      student_email: string | null;
      user_email: string | null;
    }[]>`
      SELECT s.user_id, s.student_email, u.email AS user_email
      FROM students s
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = ${tok.student_id};
    `;
    const effectiveStudentEmail = cleanStudentEmail || stuUserCheck?.student_email || null;
    if (stuUserCheck && !stuUserCheck.user_id) {
      const loginEmail = effectiveStudentEmail || `student.${tok.student_id}@org-portal.local`;
      const tempPassPlain = effectiveStudentEmail ? `Org@${crypto.randomBytes(6).toString('base64url')}` : generateOpaqueToken();
      const studentPassHash = await hashPassword(tempPassPlain);
      const [createdUser] = await tx<{ id: string }[]>`
        INSERT INTO users (email, name, role, password_hash, must_change_password, created_at)
        VALUES (${loginEmail}, ${input.studentName}, 'STUDENT', ${studentPassHash}, ${Boolean(effectiveStudentEmail)}, ${now})
        ON CONFLICT (email) DO NOTHING
        RETURNING id;
      `;
      if (createdUser) {
        await tx`UPDATE students SET user_id = ${createdUser.id} WHERE id = ${tok.student_id};`;
        if (effectiveStudentEmail) {
          await tx`
            INSERT INTO outbox_jobs (
              student_id, job_type, expected_stage, channel_fallback_chain,
              channel_attempt_index, recipient_role, payload, status, attempts,
              max_attempts, run_at, created_at, dedup_key
            )
            VALUES (
              ${tok.student_id}, 'PORTAL_WELCOME_CREDENTIALS', 'APK_LINK_SENT', '["email"]'::jsonb, 0, 'STUDENT',
              ${tx.json({
                recipientName: input.studentName,
                loginEmail: effectiveStudentEmail,
                tempPassword: tempPassPlain,
                loginUrl: `${baseUrl}/login`,
                bypassQuietHours: true,
              } as never)},
              'queued', 0, 3, ${now}, ${now},
              ${`welcome_student_stage4:${tok.student_id}:${stageEpoch}`}
            );
          `;
        }
      }
    } else if (
      stuUserCheck?.user_id &&
      effectiveStudentEmail &&
      stuUserCheck.user_email?.endsWith('@org-portal.local')
    ) {
      // Upgrade synthetic internal email cleanly when parent provides real studentEmail
      const [emailInUse] = await tx<{ id: string }[]>`
        SELECT id FROM users WHERE lower(email) = lower(${effectiveStudentEmail}) LIMIT 1;
      `;
      if (!emailInUse) {
        const tempPassPlain = `Org@${crypto.randomBytes(6).toString('base64url')}`;
        const studentPassHash = await hashPassword(tempPassPlain);
        await tx`
          UPDATE users
          SET email = ${effectiveStudentEmail},
              password_hash = ${studentPassHash},
              must_change_password = true,
              token_version = token_version + 1
          WHERE id = ${stuUserCheck.user_id};
        `;
        await tx`
          INSERT INTO outbox_jobs (
            student_id, job_type, expected_stage, channel_fallback_chain,
            channel_attempt_index, recipient_role, payload, status, attempts,
            max_attempts, run_at, created_at, dedup_key
          )
          VALUES (
            ${tok.student_id}, 'PORTAL_WELCOME_CREDENTIALS', 'APK_LINK_SENT', '["email"]'::jsonb, 0, 'STUDENT',
            ${tx.json({
              recipientName: input.studentName,
              loginEmail: effectiveStudentEmail,
              tempPassword: tempPassPlain,
              loginUrl: `${baseUrl}/login`,
              bypassQuietHours: true,
            } as never)},
            'queued', 0, 3, ${now}, ${now},
            ${`welcome_student_upgrade:${tok.student_id}:${stageEpoch}`}
          );
        `;
      }
    }

    await appendAuditLog(tx, {
      actorId: tok.student_id,
      actorRole: 'PARENT',
      action: 'PARENT_FORM_SUBMITTED',
      targetType: 'student',
      targetId: tok.student_id,
      reason: 'Parent completed onboarding form -> APK dispatched',
      diffJson: { hasStudentPhone: Boolean(cleanStudentPhone), timezone: input.timezone },
      createdAt: now,
    });

    return { studentId: tok.student_id, stage: 'APK_LINK_SENT' as const, apkLink };
  });

  await drainOutboxBatch(sql, now, 'parent_form_inline');
  return outcome;
}

/**
 * Rate-limited, zero-PII re-issue of an expired parent_form onboarding token.
 * Enqueues a fresh PARENT_FORM_LINK dispatch and drains it inline so demo/real inboxes receive it immediately.
 */
export async function requestFreshParentFormLink(
  sql: Sql,
  rawToken: string,
  baseUrl: string
): Promise<{ ok: true; message: string }> {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 128) {
    const err = new Error('Invalid onboarding link');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const tokenHash = hashToken(rawToken);
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  const configRow = await getActiveConfig(sql);
  const config = configRow.config;

  await sql.begin(async (tx) => {
    const [tok] = await tx<{
      id: string;
      student_id: string;
      expires_at: Date;
      used_at: Date | null;
      current_stage: StudentStage;
    }[]>`
      SELECT ot.id, ot.student_id, ot.expires_at, ot.used_at, s.current_stage
      FROM onboarding_tokens ot
      JOIN students s ON s.id = ot.student_id
      WHERE ot.token_hash = ${tokenHash}
        AND ot.purpose = 'parent_form'
        AND s.archived_at IS NULL
      FOR UPDATE OF ot, s;
    `;

    if (!tok) {
      const err = new Error('Invalid onboarding link');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (tok.used_at !== null) {
      const err = new Error('Onboarding form has already been completed');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (tok.expires_at.getTime() > now.getTime()) {
      const err = new Error('Current onboarding link is still active');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    if (
      tok.current_stage !== 'PARENT_LINK_SENT' &&
      tok.current_stage !== 'ESCALATED_TO_CRO'
    ) {
      const err = new Error('Student stage no longer accepts parent form links');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    await tx`SELECT pg_advisory_xact_lock(hashtext(${`parent_fresh:${tok.student_id}`}));`;
    const oneHourAgoReal = new Date(Date.now() - 60 * 60 * 1000);
    const [rateRow] = await tx<{ count: string }[]>`
      SELECT COUNT(*)::text AS count
      FROM audit_logs
      WHERE target_id = ${tok.student_id}
        AND action = 'PARENT_REQUEST_FRESH_LINK'
        AND real_created_at >= ${oneHourAgoReal};
    `;
    if (Number.parseInt(rateRow?.count ?? '0', 10) >= 3) {
      const err = new Error('Fresh link rate limit reached. Please contact Support.');
      (err as Error & { statusCode?: number }).statusCode = 429;
      throw err;
    }

    const freshRaw = generateOpaqueToken();
    const freshHash = hashToken(freshRaw);
    const freshExpiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);

    await tx`
      UPDATE onboarding_tokens
      SET expires_at = created_at
      WHERE student_id = ${tok.student_id}
        AND purpose = 'parent_form'
        AND used_at IS NULL
        AND id <> ${tok.id};
    `;

    await tx`
      INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
      VALUES (${tok.student_id}, 'parent_form', ${freshHash}, ${freshExpiresAt}, ${now});
    `;

    const freshLink = `${baseUrl}/onboard/${freshRaw}`;
    const dedupKey = `parent_fresh:${tok.student_id}:${crypto.randomUUID()}`;

    // Refresh any already-queued or paused Stage 3 reminder jobs so they carry the newly minted link
    await tx`
      UPDATE outbox_jobs
      SET payload = payload || ${tx.json({ link: freshLink } as never)}
      WHERE student_id = ${tok.student_id}
        AND job_type = 'STAGE3_REMINDER'
        AND status IN ('queued', 'paused');
    `;

    await tx`
      INSERT INTO outbox_jobs (
        student_id, job_type, expected_stage, channel_fallback_chain,
        channel_attempt_index, recipient_role, payload, status, attempts,
        max_attempts, run_at, created_at, dedup_key
      ) VALUES (
        ${tok.student_id}, 'PARENT_ONBOARDING_LINK', ${tok.current_stage},
        ${tx.json(config.channelFallbackChain as never)}, 0, 'PARENT',
        ${tx.json({ link: freshLink, bypassQuietHours: true, reissued: true } as never)},
        'queued', 0, 3, ${now}, ${now}, ${dedupKey}
      )
      ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING;
    `;

    await appendAuditLog(tx, {
      actorId: tok.student_id,
      actorRole: 'PARENT',
      action: 'PARENT_REQUEST_FRESH_LINK',
      targetType: 'student',
      targetId: tok.student_id,
      reason: 'Parent requested fresh onboarding link after expiry',
      diffJson: { expiredTokenId: tok.id },
      createdAt: now,
    });
  });

  await drainOutboxBatch(sql, now, 'parent_request_fresh');
  return {
    ok: true,
    message: 'A fresh onboarding link has been dispatched to the registered parent contact.',
  };
}
