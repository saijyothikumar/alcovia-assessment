import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import { selectCroWithCapacity } from '../../core/escalation';
import { computeReminderRunAt, computeStudentJitterSeconds, resolveQuietHours } from '../../core/quiet-hours';
import { generateOpaqueToken, hashPassword, hashPayload, hashToken } from '../../core/security';
import { type StudentStage } from '../../core/state-machine';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig, getActiveQuestionTree } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { type OutboxEnqueueItem, transitionStudentStageAndEnqueue } from '../outbox/service';

function generateTempPassword(): string {
  return `Org@${crypto.randomBytes(6).toString('base64url')}`;
}

export interface EnterPipelineInput {
  scope: 'razorpay' | 'admin_trial';
  idempotencyKey: string;
  studentName: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  studentPhone?: string;
  studentEmail?: string;
  timezone?: string;
  croId?: string;
  buyerRole?: 'parent' | 'teen';
  paymentId?: string;
  actorId: string;
  actorRole: 'ADMIN' | 'SYSTEM';
  reason: string;
  hourlyAdminRateLimit?: number;
  faultFlags?: {
    forceFailChannels?: string[];
    forceBounceEmail?: boolean;
    forceInvalidPhone?: boolean;
  };
}

export interface EnterPipelineResult {
  studentId: string;
  publicCode?: string;
  stage: StudentStage;
  deduplicated: boolean;
  upgradedTrialToPaid: boolean;
  ephemeralOnboardingLink?: string;
}

export async function enterOnboardingPipeline(
  sql: Sql,
  input: EnterPipelineInput,
  baseUrl = ''
): Promise<EnterPipelineResult> {
  const payloadHash = hashPayload({
    studentName: input.studentName,
    parentName: input.parentName,
    parentPhone: input.parentPhone,
    parentEmail: input.parentEmail.toLowerCase(),
    studentPhone: input.studentPhone ?? '',
    paymentId: input.paymentId ?? null,
  });

  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`${input.scope}:${input.idempotencyKey}`}));`;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`parent:${input.parentPhone}`})), pg_advisory_xact_lock(hashtext(${`parent:${input.parentEmail.toLowerCase()}`}));`;

    // 1. Layer-1 Event Idempotency Check (never persists raw onboarding tokens)
    const [existingIdem] = await tx<{
      payload_hash: string;
      response_json: EnterPipelineResult | string;
    }[]>`
      SELECT payload_hash, response_json
      FROM idempotency_keys
      WHERE scope = ${input.scope} AND idem_key = ${input.idempotencyKey}
      LIMIT 1
      FOR UPDATE;
    `;

    if (existingIdem) {
      if (existingIdem.payload_hash !== payloadHash) {
        const err = new Error('Idempotency key reused with conflicting payload');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
      const cached = parseJsonColumn<EnterPipelineResult>(existingIdem.response_json);
      return { ...cached, deduplicated: true, ephemeralOnboardingLink: undefined };
    }

    // Real wall-clock hourly admin rate-limit checked AFTER idempotency replay
    if (input.scope === 'admin_trial' && input.hourlyAdminRateLimit !== undefined) {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`admin_trial_rl:${input.actorId}`}));`;
      const oneHourAgoReal = new Date(Date.now() - 60 * 60 * 1000);
      const [rateRow] = await tx<{ count: string }[]>`
        SELECT COUNT(*)::text AS count
        FROM audit_logs
        WHERE actor_id = ${input.actorId}
          AND action = 'ADMIN_GRANT_TRIAL'
          AND real_created_at >= ${oneHourAgoReal};
      `;
      if (Number(rateRow?.count ?? '0') >= input.hourlyAdminRateLimit) {
        const err = new Error(`Admin trial grant hourly rate limit exceeded (max ${input.hourlyAdminRateLimit}/hr)`);
        (err as Error & { statusCode?: number }).statusCode = 429;
        throw err;
      }
    }

    // Deduplicate identical external payment_id cleanly
    if (input.paymentId) {
      const [dupPay] = await tx<{ id: string; current_stage: StudentStage }[]>`
        SELECT id, current_stage FROM students WHERE payment_id = ${input.paymentId} LIMIT 1 FOR UPDATE;
      `;
      if (dupPay) {
        const dedupRes: EnterPipelineResult = {
          studentId: dupPay.id,
          stage: dupPay.current_stage,
          deduplicated: true,
          upgradedTrialToPaid: false,
        };
        const now = (await getDbVirtualClock(tx)).now();
        await tx`
          INSERT INTO idempotency_keys (scope, idem_key, payload_hash, response_json, created_at)
          VALUES (${input.scope}, ${input.idempotencyKey}, ${payloadHash}, ${tx.json(dedupRes as never)}, ${now});
        `;
        return dedupRes;
      }
    }

    const clock = await getDbVirtualClock(tx);
    const now = clock.now();
    const configRow = await getActiveConfig(tx);
    const config = configRow.config;
    const activeTree = await getActiveQuestionTree(tx);

    // 2. Resolve or create Parent (matched on phone OR lowercase email)
    let [parent] = await tx<{
      id: string;
      user_id: string | null;
      timezone: string;
      quiet_hours_override: Record<string, unknown> | null;
    }[]>`
      SELECT id, user_id, timezone, quiet_hours_override
      FROM parents
      WHERE phone = ${input.parentPhone} OR lower(email) = lower(${input.parentEmail})
      LIMIT 1
      FOR UPDATE;
    `;

    let parentTempPassword: string | null = null;
    if (!parent) {
      const normalizedParentEmail = input.parentEmail.toLowerCase();
      const [existingParentUser] = await tx<{ id: string }[]>`
        SELECT id FROM users WHERE lower(email) = ${normalizedParentEmail} LIMIT 1;
      `;
      let parentUserId = existingParentUser?.id ?? null;
      if (!parentUserId) {
        parentTempPassword = generateTempPassword();
        const hashedParentPass = await hashPassword(parentTempPassword);
        const [newParentUser] = await tx<{ id: string }[]>`
          INSERT INTO users (email, name, role, password_hash, must_change_password, created_at)
          VALUES (${normalizedParentEmail}, ${input.parentName}, 'PARENT', ${hashedParentPass}, true, ${now})
          ON CONFLICT (email) DO NOTHING
          RETURNING id;
        `;
        parentUserId = newParentUser?.id ?? null;
      }

      try {
        [parent] = await tx<{
          id: string;
          user_id: string | null;
          timezone: string;
          quiet_hours_override: Record<string, unknown> | null;
        }[]>`
          INSERT INTO parents (name, phone, email, timezone, user_id, created_at)
          VALUES (
            ${input.parentName},
            ${input.parentPhone},
            ${normalizedParentEmail},
            ${input.timezone ?? config.quietHours.timezone},
            ${parentUserId},
            ${now}
          )
          RETURNING id, user_id, timezone, quiet_hours_override;
        `;
      } catch (pgErr) {
        if ((pgErr as { code?: string })?.code === '23505') {
          const err = new Error('A parent record already conflicts on that phone or email');
          (err as Error & { statusCode?: number }).statusCode = 409;
          throw err;
        }
        throw pgErr;
      }
    } else if (!parent.user_id) {
      const normalizedParentEmail = input.parentEmail.toLowerCase();
      const [existingParentUser] = await tx<{ id: string }[]>`
        SELECT id FROM users WHERE lower(email) = ${normalizedParentEmail} LIMIT 1;
      `;
      if (existingParentUser) {
        await tx`UPDATE parents SET user_id = ${existingParentUser.id} WHERE id = ${parent.id};`;
      } else {
        parentTempPassword = generateTempPassword();
        const hashedParentPass = await hashPassword(parentTempPassword);
        const [newParentUser] = await tx<{ id: string }[]>`
          INSERT INTO users (email, name, role, password_hash, must_change_password, created_at)
          VALUES (${normalizedParentEmail}, ${input.parentName}, 'PARENT', ${hashedParentPass}, true, ${now})
          ON CONFLICT (email) DO NOTHING
          RETURNING id;
        `;
        if (newParentUser) {
          await tx`UPDATE parents SET user_id = ${newParentUser.id} WHERE id = ${parent.id};`;
        }
      }
    }

    const quietOverride = parent!.quiet_hours_override
      ? parseJsonColumn<{ startHour?: number; endHour?: number; timezone?: string }>(parent!.quiet_hours_override)
      : null;
    const quietPolicy = resolveQuietHours(quietOverride, config.quietHours, parent!.timezone);
    const phoneChannels = config.channelFallbackChain.filter((c) => c === 'whatsapp' || c === 'sms');
    const initialPhoneChain = phoneChannels.length > 0 ? phoneChannels : (['whatsapp', 'sms'] as const);

    // 3. Layer-2 Active Student Pipeline Uniqueness Guard
    const [existingStudent] = await tx<{
      id: string;
      current_stage: StudentStage;
      enrollment_tier: 'trial' | 'paid';
      payment_id: string | null;
      automation_paused: boolean;
    }[]>`
      SELECT id, current_stage, enrollment_tier, payment_id, automation_paused
      FROM students
      WHERE parent_id = ${parent!.id}
        AND lower(btrim(student_name)) = lower(btrim(${input.studentName}))
        AND archived_at IS NULL
      LIMIT 1
      FOR UPDATE;
    `;

    if (existingStudent) {
      let upgraded = false;
      let finalStage: StudentStage = existingStudent.current_stage;

      if (input.scope === 'razorpay' && existingStudent.enrollment_tier === 'trial') {
        await tx`
          UPDATE students
          SET enrollment_tier = 'paid',
              payment_id = ${input.paymentId ?? null}
          WHERE id = ${existingStudent.id};
        `;
        upgraded = true;

        // Re-activate escalated/triggered trial students with a fresh onboarding link
        if (existingStudent.current_stage === 'ESCALATED_TO_CRO' || existingStudent.current_stage === 'TRIGGERED') {
          const rawToken = generateOpaqueToken();
          const tokenHash = hashToken(rawToken);
          const expiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
          await tx`
            INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
            VALUES (${existingStudent.id}, 'parent_form', ${tokenHash}, ${expiresAt}, ${now});
          `;
          const onboardingLink = `${baseUrl}/onboard/${rawToken}`;
          const reminder1RunAt = computeReminderRunAt(
            now,
            config.reminderIntervalHours,
            quietPolicy,
            computeStudentJitterSeconds(existingStudent.id)
          );
          const stageEpoch = now.getTime();

          await transitionStudentStageAndEnqueue(tx, {
            studentId: existingStudent.id,
            fromStage: existingStudent.current_stage,
            toStage: 'PARENT_LINK_SENT',
            triggerSource: 'razorpay_trial_upgrade',
            actorId: input.actorId,
            reason: `${input.reason} (re-opened from ${existingStudent.current_stage})`,
            now,
            cancelPriorQueuedJobs: true,
            resetReminderCount: true,
            clearPaused: true,
            jobs: [
              {
                jobType: 'PARENT_ONBOARDING_LINK',
                expectedStage: 'PARENT_LINK_SENT',
                channelFallbackChain: [...initialPhoneChain],
                recipientRole: 'PARENT',
                payload: { link: onboardingLink, bypassQuietHours: true, faultFlags: input.faultFlags },
                runAt: now,
                dedupKey: `stage2_phone:${existingStudent.id}:${stageEpoch}`,
              },
              {
                jobType: 'PARENT_ONBOARDING_LINK',
                expectedStage: 'PARENT_LINK_SENT',
                channelFallbackChain: ['email'],
                recipientRole: 'PARENT',
                payload: { link: onboardingLink, bypassQuietHours: true, faultFlags: input.faultFlags },
                runAt: now,
                dedupKey: `stage2_email:${existingStudent.id}:${stageEpoch}`,
              },
              {
                jobType: 'STAGE3_REMINDER',
                expectedStage: 'PARENT_LINK_SENT',
                channelFallbackChain: config.channelFallbackChain,
                recipientRole: 'PARENT',
                payload: { link: onboardingLink, attemptNumber: 1, faultFlags: input.faultFlags },
                runAt: reminder1RunAt,
                dedupKey: `STAGE3_REMINDER:${existingStudent.id}:${stageEpoch}:1`,
              },
            ],
          });

          await tx`
            UPDATE needs_attention
            SET status = 'resolved', resolved_by = 'system-razorpay', resolved_reason = 'Upgraded trial to paid', resolved_at = ${now}
            WHERE student_id = ${existingStudent.id} AND category = 'MAX_REMINDERS_ESCALATED' AND status IN ('open', 'snoozed');
          `;
          finalStage = 'PARENT_LINK_SENT';
        } else if (existingStudent.current_stage === 'PARENT_LINK_SENT') {
          const [validToken] = await tx<{ id: string }[]>`
            SELECT id FROM onboarding_tokens
            WHERE student_id = ${existingStudent.id}
              AND purpose = 'parent_form'
              AND used_at IS NULL
              AND expires_at > ${now}
            LIMIT 1;
          `;
          if (!validToken) {
            const rawToken = generateOpaqueToken();
            const tokenHash = hashToken(rawToken);
            const expiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
            await tx`
              INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
              VALUES (${existingStudent.id}, 'parent_form', ${tokenHash}, ${expiresAt}, ${now});
            `;
            const onboardingLink = `${baseUrl}/onboard/${rawToken}`;
            await tx`
              INSERT INTO outbox_jobs (
                student_id, job_type, expected_stage, channel_fallback_chain,
                channel_attempt_index, recipient_role, payload, status, attempts,
                max_attempts, run_at, created_at
              )
              VALUES (
                ${existingStudent.id}, 'PARENT_ONBOARDING_LINK', 'PARENT_LINK_SENT',
                ${tx.json([...initialPhoneChain] as never)}, 0, 'PARENT',
                ${tx.json({ link: onboardingLink, bypassQuietHours: true } as never)}, 'queued', 0, 3, ${now}, ${now}
              );
            `;
          }
        }

        await appendAuditLog(tx, {
          actorId: input.actorId,
          actorRole: input.actorRole,
          action: 'UPGRADE_TRIAL_TO_PAID',
          targetType: 'student',
          targetId: existingStudent.id,
          reason: input.reason,
          diffJson: { paymentId: input.paymentId ?? null, stage: finalStage },
          createdAt: now,
        });
      }

      const storedRes: EnterPipelineResult = {
        studentId: existingStudent.id,
        stage: finalStage,
        deduplicated: !upgraded,
        upgradedTrialToPaid: upgraded,
      };
      await tx`
        INSERT INTO idempotency_keys (scope, idem_key, payload_hash, response_json, created_at)
        VALUES (${input.scope}, ${input.idempotencyKey}, ${payloadHash}, ${tx.json(storedRes as never)}, ${now});
      `;
      return storedRes;
    }

    // 4. Assign CRO (capacity-checked requested CRO or balanced cohort assignment)
    const croCapacityRows = await tx<{
      id: string;
      max_capacity: number;
      active_count: string;
    }[]>`
      SELECT c.id, c.max_capacity, COUNT(s.id)::text AS active_count
      FROM cros c
      LEFT JOIN students s ON s.assigned_cro_id = c.id AND s.archived_at IS NULL
      WHERE c.active = true
      GROUP BY c.id, c.max_capacity
      ORDER BY COUNT(s.id) ASC, c.created_at ASC;
    `;
    const candidates = croCapacityRows.map((c) => ({
      id: c.id,
      maxCapacity: Number(c.max_capacity ?? 25),
      activeCount: Number(c.active_count ?? '0'),
    }));
    const assignedCroId = selectCroWithCapacity(candidates, input.croId);
    if (!assignedCroId) {
      throw new Error('No active CRO found; run db:seed');
    }

    // Optional student account provisioning when studentEmail is supplied at enrollment
    let studentUserId: string | null = null;
    let studentTempPassword: string | null = null;
    const cleanStudentEmail = input.studentEmail?.trim().toLowerCase() || null;
    if (cleanStudentEmail) {
      const [existingStudentUser] = await tx<{ id: string }[]>`
        SELECT id FROM users WHERE lower(email) = ${cleanStudentEmail} LIMIT 1;
      `;
      if (existingStudentUser) {
        studentUserId = existingStudentUser.id;
      } else {
        studentTempPassword = generateTempPassword();
        const hashedStuPass = await hashPassword(studentTempPassword);
        const [createdStuUser] = await tx<{ id: string }[]>`
          INSERT INTO users (email, name, role, password_hash, must_change_password, created_at)
          VALUES (${cleanStudentEmail}, ${input.studentName}, 'STUDENT', ${hashedStuPass}, true, ${now})
          ON CONFLICT (email) DO NOTHING
          RETURNING id;
        `;
        studentUserId = createdStuUser?.id ?? null;
      }
    }

    // 5. Create Student + Guardian Link + Secure 256-bit Expiring Token + Atomic Transition to PARENT_LINK_SENT
    const [student] = await tx<{ id: string; public_code: string }[]>`
      INSERT INTO students (
        parent_id, assigned_cro_id, user_id, student_name, student_phone, student_email,
        enrollment_tier, buyer_role, payment_id, current_stage, stage_entered_at,
        tree_version_pinned, reminder_count, created_at
      )
      VALUES (
        ${parent!.id},
        ${assignedCroId},
        ${studentUserId},
        ${input.studentName},
        ${input.studentPhone && input.studentPhone.trim() ? input.studentPhone.trim() : null},
        ${cleanStudentEmail},
        ${input.scope === 'razorpay' ? 'paid' : 'trial'},
        ${input.buyerRole ?? 'parent'},
        ${input.paymentId ?? null},
        'TRIGGERED',
        ${now},
        ${activeTree.version},
        0,
        ${now}
      )
      RETURNING id, public_code;
    `;

    await tx`
      INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, quiet_hours_override, created_at)
      VALUES (${student!.id}, ${parent!.id}, 'parent', true, ${parent!.quiet_hours_override ? tx.json(parent!.quiet_hours_override as never) : null}, ${now})
      ON CONFLICT (student_id, parent_id) DO NOTHING;
    `;

    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(now.getTime() + config.tokenTtlHours * 60 * 60 * 1000);
    await tx`
      INSERT INTO onboarding_tokens (student_id, purpose, token_hash, expires_at, created_at)
      VALUES (${student!.id}, 'parent_form', ${tokenHash}, ${expiresAt}, ${now});
    `;

    const onboardingLink = `${baseUrl}/onboard/${rawToken}`;
    const reminder1RunAt = computeReminderRunAt(
      now,
      config.reminderIntervalHours,
      quietPolicy,
      computeStudentJitterSeconds(student!.id)
    );
    const stageEpoch = now.getTime();

    const stageJobs: OutboxEnqueueItem[] = [
      {
        jobType: 'PARENT_ONBOARDING_LINK',
        expectedStage: 'PARENT_LINK_SENT' as const,
        channelFallbackChain: [...initialPhoneChain],
        recipientRole: 'PARENT' as const,
        payload: {
          link: onboardingLink,
          bypassQuietHours: true,
          faultFlags: input.faultFlags,
        },
        runAt: now,
        dedupKey: `stage2_phone:${student!.id}:${stageEpoch}`,
      },
      {
        jobType: 'PARENT_ONBOARDING_LINK',
        expectedStage: 'PARENT_LINK_SENT' as const,
        channelFallbackChain: ['email'] as ('email')[],
        recipientRole: 'PARENT' as const,
        payload: {
          link: onboardingLink,
          bypassQuietHours: true,
          faultFlags: input.faultFlags,
        },
        runAt: now,
        dedupKey: `stage2_email:${student!.id}:${stageEpoch}`,
      },
      {
        jobType: 'CRO_NEW_STUDENT_ALERT',
        expectedStage: 'PARENT_LINK_SENT' as const,
        channelFallbackChain: ['cro_inbox', 'email'] as ('cro_inbox' | 'email')[],
        recipientRole: 'CRO' as const,
        payload: { bypassQuietHours: true },
        runAt: now,
        dedupKey: `stage2_cro:${student!.id}:${stageEpoch}`,
      },
    ];

    if (parentTempPassword) {
      stageJobs.push({
        jobType: 'PORTAL_WELCOME_CREDENTIALS',
        expectedStage: 'PARENT_LINK_SENT',
        channelFallbackChain: ['email'],
        recipientRole: 'PARENT',
        payload: {
          recipientName: input.parentName,
          loginEmail: input.parentEmail.toLowerCase(),
          tempPassword: parentTempPassword,
          loginUrl: `${baseUrl}/login`,
          bypassQuietHours: true,
        },
        runAt: now,
        dedupKey: `welcome_parent_creds:${student!.id}:${stageEpoch}`,
      });
    }

    if (studentTempPassword && cleanStudentEmail) {
      stageJobs.push({
        jobType: 'PORTAL_WELCOME_CREDENTIALS',
        expectedStage: 'PARENT_LINK_SENT',
        channelFallbackChain: ['email'],
        recipientRole: 'STUDENT',
        payload: {
          recipientName: input.studentName,
          loginEmail: cleanStudentEmail,
          tempPassword: studentTempPassword,
          loginUrl: `${baseUrl}/login`,
          bypassQuietHours: true,
        },
        runAt: now,
        dedupKey: `welcome_student_creds:${student!.id}:${stageEpoch}`,
      });
    }

    if (config.maxReminders > 0) {
      stageJobs.push(
        {
          jobType: 'STAGE3_REMINDER',
          expectedStage: 'PARENT_LINK_SENT' as const,
          channelFallbackChain: [...config.channelFallbackChain],
          recipientRole: 'PARENT' as const,
          payload: {
            link: onboardingLink,
            attemptNumber: 1,
            faultFlags: input.faultFlags,
          },
          runAt: reminder1RunAt,
          dedupKey: `STAGE3_REMINDER:${student!.id}:${stageEpoch}:1`,
        } as never,
        {
          jobType: 'STAGE3_REMINDER',
          expectedStage: 'PARENT_LINK_SENT' as const,
          channelFallbackChain: ['cro_inbox'] as ('cro_inbox')[],
          recipientRole: 'CRO' as const,
          payload: { attemptNumber: 1 },
          runAt: reminder1RunAt,
          dedupKey: `STAGE3_REMINDER:${student!.id}:${stageEpoch}:1:cro`,
        } as never
      );
    }

    await transitionStudentStageAndEnqueue(tx, {
      studentId: student!.id,
      fromStage: 'TRIGGERED',
      toStage: 'PARENT_LINK_SENT',
      triggerSource: input.scope,
      actorId: input.actorId,
      reason: input.reason,
      now,
      jobs: stageJobs,
    });

    await appendAuditLog(tx, {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.scope === 'razorpay' ? 'RAZORPAY_TRIGGER_ONBOARDING' : 'ADMIN_GRANT_TRIAL',
      targetType: 'student',
      targetId: student!.id,
      reason: input.reason,
      diffJson: {
        stage: 'PARENT_LINK_SENT',
        publicCode: student!.public_code,
        tier: input.scope === 'razorpay' ? 'paid' : 'trial',
        assignedCroId,
      },
      createdAt: now,
    });

    const persistedRes: EnterPipelineResult = {
      studentId: student!.id,
      publicCode: student!.public_code,
      stage: 'PARENT_LINK_SENT',
      deduplicated: false,
      upgradedTrialToPaid: false,
    };

    await tx`
      INSERT INTO idempotency_keys (scope, idem_key, payload_hash, response_json, created_at)
      VALUES (${input.scope}, ${input.idempotencyKey}, ${payloadHash}, ${tx.json(persistedRes as never)}, ${now});
    `;

    return {
      ...persistedRes,
      ...(input.scope === 'admin_trial' ? { ephemeralOnboardingLink: onboardingLink } : {}),
    };
  });
}
