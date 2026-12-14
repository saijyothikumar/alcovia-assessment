import type { Sql, TransactionSql } from 'postgres';
import {
  evaluateReminderDecision,
  type NotificationChannel,
  selectNextChannel,
  shouldTriggerIvrCall,
} from '../../core/escalation';
import {
  computeReminderRunAt,
  computeStudentJitterSeconds,
  isInQuietHours,
  nextAllowedUtc,
  resolveQuietHours,
} from '../../core/quiet-hours';
import { shouldExecuteOutboxJob, type StudentStage } from '../../core/state-machine';
import { type EngineConfigJson } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { dispatchNotification, renderTemplate } from './channel-dispatcher';

export type AnyChannel = NotificationChannel | 'cro_inbox' | 'in_app';

export interface ClaimedJobRow {
  id: string;
  student_id: string;
  job_type: string;
  expected_stage: StudentStage;
  channel_fallback_chain: AnyChannel[];
  channel_attempt_index: number;
  recipient_role: 'PARENT' | 'STUDENT' | 'CRO';
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  run_at: Date;
}

export interface OutboxStudentContext {
  student_id: string;
  public_code: string;
  student_name: string;
  student_phone: string | null;
  student_email: string | null;
  current_stage: StudentStage;
  stage_entered_at: Date;
  automation_paused: boolean;
  reminder_count: number;
  parent_id: string;
  parent_name: string;
  parent_phone: string;
  parent_email: string;
  parent_timezone: string;
  quiet_hours_override: Record<string, unknown> | null;
  cro_id: string;
  cro_name: string;
  cro_email: string;
  cro_phone: string;
}

export interface JobRunOutcome {
  sent: number;
  deferredQuietHours: number;
  coalesced: number;
  retriedOrFallback: number;
  deadLettered: number;
  superseded: number;
}

export type EscalateFn = (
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
) => Promise<void>;

export function selectChannelFromChain(
  chain: readonly AnyChannel[],
  startIndex: number,
  contacts: { phone?: string | null; email?: string | null }
): { channel: AnyChannel | null; selectedIndex: number; nextStartIndex: number } {
  const start = Number.isFinite(startIndex) ? Math.max(0, Math.trunc(startIndex)) : 0;
  const alreadyTried = new Set<AnyChannel>(chain.slice(0, start));
  for (let i = start; i < chain.length; i++) {
    const ch = chain[i];
    if (!ch || alreadyTried.has(ch)) continue;
    alreadyTried.add(ch);
    if (ch === 'cro_inbox' || ch === 'in_app') {
      return { channel: ch, selectedIndex: i, nextStartIndex: i + 1 };
    }
    const ext = selectNextChannel([ch], 0, contacts);
    if (!ext.deadLetter && ext.channel) {
      return { channel: ext.channel, selectedIndex: i, nextStartIndex: i + 1 };
    }
  }
  return { channel: null, selectedIndex: chain.length, nextStartIndex: chain.length };
}

function resolveRecipientAddress(
  channel: AnyChannel,
  role: 'PARENT' | 'STUDENT' | 'CRO',
  ctx: OutboxStudentContext
): string {
  if (channel === 'cro_inbox') return ctx.cro_email;
  if (channel === 'in_app') return role === 'STUDENT' ? `ID:${ctx.public_code}` : ctx.cro_email;
  if (channel === 'email') {
    if (role === 'CRO') return ctx.cro_email;
    if (role === 'STUDENT' && ctx.student_email) return ctx.student_email;
    return ctx.parent_email;
  }
  if (role === 'STUDENT') return ctx.student_phone ?? `ID:${ctx.public_code}`;
  if (role === 'CRO') return ctx.cro_phone;
  return ctx.parent_phone;
}

function buildMessageText(
  job: ClaimedJobRow,
  config: EngineConfigJson,
  vars: Record<string, string | number | undefined>
): { subject: string; body: string } {
  const customBody = typeof job.payload.customBody === 'string' ? job.payload.customBody : null;
  const customSubject = typeof job.payload.customSubject === 'string' ? job.payload.customSubject : null;
  if (customBody) {
    return { subject: customSubject ?? 'Cohort Update', body: renderTemplate(customBody, vars) };
  }

  switch (job.job_type) {
    case 'PARENT_ONBOARDING_LINK':
      return { subject: 'Welcome: Complete Student Onboarding', body: renderTemplate(config.templates.parent_onboarding_link, vars) };
    case 'STAGE3_REMINDER':
    case 'STAGE4_REMINDER':
      return { subject: `Action Needed: Reminder #${vars.attempt ?? 1}`, body: renderTemplate(config.templates.parent_reminder, vars) };
    case 'APK_INSTALL_LINK':
      return { subject: 'Install the Student Mobile App', body: renderTemplate(config.templates.apk_install_link, vars) };
    case 'CRO_ESCALATION_ALERT':
      return { subject: `Escalation Required: ${vars.student_name ?? 'Student'}`, body: renderTemplate(config.templates.cro_escalation, vars) };
    case 'CRO_NEW_STUDENT_ALERT':
      return { subject: `New Student Assigned: ${vars.student_name ?? 'Student'}`, body: `Assigned new student ${vars.student_name} (Parent: ${vars.parent_name}, ${vars.parent_phone}) entering Stage 2.` };
    case 'STAGE6_DAILY_NUDGE':
      return {
        subject: `Daily Check-in (${vars.student_name ?? 'Student'})`,
        body: typeof job.payload.nudgeText === 'string' ? job.payload.nudgeText : `Friendly nudge for ${vars.student_name}: log today's study & health block in your student portal.`,
      };
    case 'STAGE6_MENTOR_NUDGE':
      return {
        subject: `Mentor Session Alert: ${vars.student_name ?? 'Student'}`,
        body: typeof job.payload.nudgeText === 'string' ? job.payload.nudgeText : `Mentor check-in missed for ${vars.student_name}. Please reschedule your 1:1 session in the app.`,
      };
    case 'PORTAL_WELCOME_CREDENTIALS':
    case 'PORTAL_CREDENTIALS':
      return {
        subject: `Your Portal Sign-In Details (${vars.student_name ?? 'Student'})`,
        body: typeof job.payload.customBody === 'string' ? job.payload.customBody : `Welcome ${vars.recipient_name ?? ''}! Sign in at ${vars.login_url ?? '/login'} with email ${vars.login_email ?? ''} and temporary password ${vars.temp_password ?? ''}. You will be prompted to set a new password on sign-in.`,
      };
    case 'PASSWORD_RESET_LINK':
      return { subject: 'Reset Your Portal Password', body: `Use this single-use password reset link (expires in 30 minutes): ${vars.link ?? ''}` };
    default:
      return { subject: 'Cohort Notification', body: `Update for ${vars.student_name ?? 'student'}: ${job.job_type}` };
  }
}

async function releaseJobAndPeers(
  tx: TransactionSql,
  jobId: string,
  peerIds: string[],
  workerId: string,
  status: 'superseded' | 'paused',
  now: Date
) {
  const completedAt = status === 'superseded' ? now : null;
  const own = await tx<{ id: string }[]>`
    UPDATE outbox_jobs
    SET status = ${status}, completed_at = ${completedAt}, locked_by = NULL, locked_until = NULL
    WHERE id = ${jobId} AND locked_by = ${workerId} AND status = 'running'
    RETURNING id;
  `;
  if (peerIds.length > 0) {
    await tx`
      UPDATE outbox_jobs
      SET status = ${status}, completed_at = ${completedAt}, locked_by = NULL, locked_until = NULL
      WHERE id = ANY(${peerIds}::uuid[]) AND locked_by = ${workerId} AND status = 'running';
    `;
  }
  return own.length > 0;
}

export async function executeClaimedOutboxJob(
  sql: Sql,
  job: ClaimedJobRow,
  peerIds: string[],
  ctx: OutboxStudentContext | undefined,
  config: EngineConfigJson,
  workerId: string,
  now: Date,
  escalateFn: EscalateFn
): Promise<JobRunOutcome> {
  const res: JobRunOutcome = { sent: 0, deferredQuietHours: 0, coalesced: 0, retriedOrFallback: 0, deadLettered: 0, superseded: 0 };

  if (!ctx) {
    await sql.begin((tx) => releaseJobAndPeers(tx, job.id, peerIds, workerId, 'superseded', now));
    res.superseded = 1;
    return res;
  }

  const preCheck = shouldExecuteOutboxJob(job.expected_stage, ctx.current_stage, ctx.automation_paused);
  if (preCheck !== 'EXECUTE') {
    await sql.begin((tx) =>
      releaseJobAndPeers(tx, job.id, peerIds, workerId, preCheck === 'PAUSED' ? 'paused' : 'superseded', now)
    );
    if (preCheck === 'SUPERSEDED') res.superseded = 1;
    return res;
  }

  if ((job.job_type === 'STAGE3_REMINDER' || job.job_type === 'STAGE4_REMINDER') && job.recipient_role === 'PARENT') {
    if (evaluateReminderDecision(ctx.reminder_count, config.maxReminders).action === 'ESCALATE_TO_CRO') {
      await sql.begin(async (tx) => {
        const [live] = await tx<{ current_stage: StudentStage; stage_entered_at: Date; reminder_count: number }[]>`
          SELECT current_stage, stage_entered_at, reminder_count FROM students WHERE id = ${job.student_id} FOR UPDATE;
        `;
        const owned = await releaseJobAndPeers(tx, job.id, peerIds, workerId, 'superseded', now);
        if (owned && live && shouldExecuteOutboxJob(job.expected_stage, live.current_stage, false) === 'EXECUTE') {
          await escalateFn(tx, {
            studentId: job.student_id,
            currentStage: live.current_stage,
            stageEnteredAt: live.stage_entered_at,
            reminderCount: live.reminder_count,
            maxReminders: config.maxReminders,
            now,
            triggerSource: 'escalation-policy',
            reason: `Reached max ${config.maxReminders} reminders in ${live.current_stage}`,
          });
        }
      });
      res.superseded = 1;
      return res;
    }
  }

  const quietOverride = ctx.quiet_hours_override
    ? parseJsonColumn<{ startHour?: number; endHour?: number; timezone?: string }>(ctx.quiet_hours_override)
    : null;
  const effectiveQuietPolicy = resolveQuietHours(quietOverride, config.quietHours, ctx.parent_timezone);
  const contacts =
    job.recipient_role === 'PARENT'
      ? { phone: ctx.parent_phone, email: ctx.parent_email }
      : job.recipient_role === 'CRO'
      ? { phone: ctx.cro_phone, email: ctx.cro_email }
      : { phone: ctx.student_phone, email: ctx.student_email };

  if (job.payload.bypassQuietHours !== true && isInQuietHours(now, effectiveQuietPolicy)) {
    const nextOpen = nextAllowedUtc(now, effectiveQuietPolicy, computeStudentJitterSeconds(job.student_id));
    const defSel = selectChannelFromChain(job.channel_fallback_chain, job.channel_attempt_index, contacts);
    const ch = defSel.channel ?? job.channel_fallback_chain[job.channel_attempt_index] ?? 'whatsapp';
    const addr = resolveRecipientAddress(ch, job.recipient_role, ctx);

    await sql.begin(async (tx) => {
      const own = await tx<{ id: string }[]>`
        UPDATE outbox_jobs SET status = 'queued', run_at = ${nextOpen}, locked_by = NULL, locked_until = NULL
        WHERE id = ${job.id} AND locked_by = ${workerId} AND status = 'running' RETURNING id;
      `;
      if (own.length === 0) return;
      if (peerIds.length > 0) {
        await tx`
          UPDATE outbox_jobs SET status = 'queued', run_at = ${nextOpen}, locked_by = NULL, locked_until = NULL
          WHERE id = ANY(${peerIds}::uuid[]) AND locked_by = ${workerId} AND status = 'running';
        `;
      }
      await tx`
        INSERT INTO notification_attempts (outbox_job_id, student_id, recipient_role, channel, recipient_address, status, subject_or_preview, body, scheduled_for, created_at)
        VALUES (${job.id}, ${job.student_id}, ${job.recipient_role}, ${ch}, ${addr}, 'held_quiet_hours', 'Deferred by Quiet Hours', ${`Held during quiet hours (${effectiveQuietPolicy.timezone}); rescheduled to ${nextOpen.toISOString()}`}, ${job.run_at}, ${now});
      `;
    });
    res.deferredQuietHours = 1;
    return res;
  }

  const sel = selectChannelFromChain(job.channel_fallback_chain, job.channel_attempt_index, contacts);
  if (!sel.channel) {
    await sql.begin(async (tx) => {
      const own = await tx<{ id: string }[]>`
        UPDATE outbox_jobs SET status = 'dead_letter', last_error = 'All fallback channels exhausted or unreachable', completed_at = ${now}, locked_by = NULL, locked_until = NULL
        WHERE id = ${job.id} AND locked_by = ${workerId} AND status = 'running' RETURNING id;
      `;
      if (own.length === 0) return;
      if (peerIds.length > 0) {
        await tx`
          UPDATE outbox_jobs SET status = 'superseded', completed_at = ${now}, locked_by = NULL, locked_until = NULL, last_error = 'Dead-letter sibling cancelled'
          WHERE id = ANY(${peerIds}::uuid[]) AND locked_by = ${workerId} AND status = 'running';
        `;
      }
      await tx`
        INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
        VALUES (${job.student_id}, 'FAILED_DELIVERY', 'HIGH', ${`All channels failed for ${job.recipient_role} (${job.job_type})`}, ${tx.json({ jobId: job.id, jobType: job.job_type } as never)}, 'open', ${now})
        ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed') DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details, status = 'open';
      `;
      if ((job.job_type === 'STAGE3_REMINDER' || job.job_type === 'STAGE4_REMINDER') && job.recipient_role === 'PARENT') {
        const [live] = await tx<{ current_stage: StudentStage; stage_entered_at: Date; reminder_count: number }[]>`
          SELECT current_stage, stage_entered_at, reminder_count FROM students WHERE id = ${job.student_id} FOR UPDATE;
        `;
        if (live && shouldExecuteOutboxJob(job.expected_stage, live.current_stage, false) === 'EXECUTE') {
          await escalateFn(tx, {
            studentId: job.student_id, currentStage: live.current_stage, stageEnteredAt: live.stage_entered_at, reminderCount: live.reminder_count,
            maxReminders: config.maxReminders, now, triggerSource: 'delivery-dead-letter', reason: `All reminder channels unreachable in ${live.current_stage}`,
          });
        }
      }
    });
    res.deadLettered = 1;
    return res;
  }

  const selectedChannel = sel.channel;
  const recipientAddress = resolveRecipientAddress(selectedChannel, job.recipient_role, ctx);
  const templateVars = {
    student_name: ctx.student_name,
    student_code: ctx.public_code,
    parent_name: ctx.parent_name,
    parent_phone: ctx.parent_phone,
    cro_name: ctx.cro_name,
    link: typeof job.payload.link === 'string' ? job.payload.link : '',
    apk_link: typeof job.payload.apkLink === 'string' ? job.payload.apkLink : '',
    attempt: typeof job.payload.attemptNumber === 'number' ? job.payload.attemptNumber : ctx.reminder_count + 1,
    max_reminders: config.maxReminders,
    stage: ctx.current_stage,
    recipient_name: typeof job.payload.recipientName === 'string' ? job.payload.recipientName : ctx.parent_name,
    login_url: typeof job.payload.loginUrl === 'string' ? job.payload.loginUrl : '/login',
    login_email: typeof job.payload.loginEmail === 'string' ? job.payload.loginEmail : '',
    temp_password: typeof job.payload.tempPassword === 'string' ? job.payload.tempPassword : '',
  };

  const msg = buildMessageText(job, config, templateVars);
  const bodyWithDigest = peerIds.length > 0 ? `${msg.body} [Coalesced ${peerIds.length + 1} queued nudges]` : msg.body;
  const dispatchRes = await dispatchNotification({
    channel: selectedChannel,
    recipientAddress,
    subject: msg.subject,
    body: bodyWithDigest,
    idempotencyKey: `${job.id}_${job.attempts}_${selectedChannel}`,
    faultFlags: job.payload.faultFlags as { forceFailChannels?: string[]; forceBounceEmail?: boolean; forceInvalidPhone?: boolean } | undefined,
    useRealResend: job.payload.useRealResend === true,
  });

  if (dispatchRes.ok) {
    const txRes = await sql.begin(async (tx): Promise<{ outcome: 'sent' | 'superseded' | 'ignored'; coalesced: number }> => {
      const [live] = await tx<{ current_stage: StudentStage; stage_entered_at: Date; automation_paused: boolean; reminder_count: number }[]>`
        SELECT current_stage, stage_entered_at, automation_paused, reminder_count FROM students WHERE id = ${job.student_id} FOR UPDATE;
      `;
      if (!live) {
        return { outcome: (await releaseJobAndPeers(tx, job.id, peerIds, workerId, 'superseded', now)) ? 'superseded' : 'ignored', coalesced: 0 };
      }
      const post = shouldExecuteOutboxJob(job.expected_stage, live.current_stage, live.automation_paused);
      if (post !== 'EXECUTE') {
        const st = post === 'PAUSED' ? 'paused' : 'superseded';
        const owned = await releaseJobAndPeers(tx, job.id, peerIds, workerId, st, now);
        return { outcome: owned && st === 'superseded' ? 'superseded' : 'ignored', coalesced: 0 };
      }

      const updated = await tx<{ id: string }[]>`
        UPDATE outbox_jobs SET status = 'sent', completed_at = ${now}, locked_by = NULL, locked_until = NULL
        WHERE id = ${job.id} AND locked_by = ${workerId} AND status = 'running' RETURNING id;
      `;
      if (updated.length === 0) return { outcome: 'ignored', coalesced: 0 };

      let coalescedInTx = 0;
      if (peerIds.length > 0) {
        await tx`UPDATE outbox_jobs SET status = 'superseded', completed_at = ${now}, locked_by = NULL, locked_until = NULL, last_error = 'Coalesced into single wakeup digest' WHERE id = ANY(${peerIds}::uuid[]) AND locked_by = ${workerId};`;
        await tx`UPDATE notification_attempts SET status = 'coalesced' WHERE outbox_job_id = ANY(${peerIds}::uuid[]) AND status = 'held_quiet_hours';`;
        coalescedInTx = peerIds.length;
      }
      await tx`UPDATE notification_attempts SET status = 'released' WHERE outbox_job_id = ${job.id} AND status = 'held_quiet_hours';`;
      await tx`
        INSERT INTO notification_attempts (outbox_job_id, student_id, recipient_role, channel, recipient_address, status, subject_or_preview, body, scheduled_for, sent_at, created_at)
        VALUES (${job.id}, ${job.student_id}, ${job.recipient_role}, ${selectedChannel}, ${recipientAddress}, 'sent', ${msg.subject}, ${bodyWithDigest}, ${job.run_at}, ${now}, ${now});
      `;

      if ((job.job_type === 'STAGE3_REMINDER' || job.job_type === 'STAGE4_REMINDER') && job.recipient_role === 'PARENT') {
        const newCount = live.reminder_count + 1;
        await tx`UPDATE students SET reminder_count = ${newCount} WHERE id = ${job.student_id};`;
        if (evaluateReminderDecision(newCount, config.maxReminders).action === 'SEND_REMINDER') {
          const nextRun = computeReminderRunAt(now, config.reminderIntervalHours, effectiveQuietPolicy, computeStudentJitterSeconds(job.student_id));
          const nextAttempt = newCount + 1;
          const dedup = `${job.job_type}:${job.student_id}:${live.stage_entered_at.getTime()}:${nextAttempt}`;
          const nextPayload = { ...job.payload, attemptNumber: nextAttempt };
          await tx`
            INSERT INTO outbox_jobs (student_id, job_type, expected_stage, channel_fallback_chain, channel_attempt_index, recipient_role, payload, status, attempts, max_attempts, run_at, created_at, dedup_key)
            VALUES
              (${job.student_id}, ${job.job_type}, ${live.current_stage}, ${tx.json(config.channelFallbackChain as never)}, 0, 'PARENT', ${tx.json(nextPayload as never)}, 'queued', 0, 3, ${nextRun}, ${now}, ${dedup}),
              (${job.student_id}, ${job.job_type}, ${live.current_stage}, ${tx.json(['cro_inbox'] as never)}, 0, 'CRO', ${tx.json(nextPayload as never)}, 'queued', 0, 3, ${nextRun}, ${now}, ${`${dedup}:cro`})
            ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING;
          `;
          if (shouldTriggerIvrCall(newCount, config.ivrTriggerAfterAttempt ?? 3, config.maxReminders)) {
            await tx`
              INSERT INTO outbox_jobs (student_id, job_type, expected_stage, channel_fallback_chain, channel_attempt_index, recipient_role, payload, status, attempts, max_attempts, run_at, created_at, dedup_key)
              VALUES (${job.student_id}, ${job.job_type}, ${live.current_stage}, ${tx.json(['ivr_call'] as never)}, 0, 'PARENT', ${tx.json({ ...nextPayload, attemptNumber: nextAttempt, ivrCall: true } as never)}, 'queued', 0, 2, ${nextRun}, ${now}, ${`${dedup}:ivr`})
              ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING;
            `;
          }
        } else {
          await escalateFn(tx, {
            studentId: job.student_id, currentStage: live.current_stage, stageEnteredAt: live.stage_entered_at, reminderCount: newCount,
            maxReminders: config.maxReminders, now, triggerSource: 'escalation-policy', reason: `Reached max ${config.maxReminders} reminders in ${live.current_stage}`,
          });
        }
      }
      return { outcome: 'sent', coalesced: coalescedInTx };
    });
    res.coalesced = txRes.coalesced;
    if (txRes.outcome === 'sent') res.sent = 1;
    else if (txRes.outcome === 'superseded') res.superseded = 1;
    return res;
  }

  const hasMoreFallbacks = selectChannelFromChain(job.channel_fallback_chain, sel.nextStartIndex, contacts).channel !== null;
  const isPermanentFault = dispatchRes.status === 'bounced' || dispatchRes.status === 'invalid_number';
  const nextAttempts = hasMoreFallbacks ? job.attempts : job.attempts + 1;
  const canRetry = hasMoreFallbacks || (!isPermanentFault && nextAttempts < job.max_attempts);

  const outcome = await sql.begin(async (tx): Promise<'retry' | 'dead_letter' | 'ignored'> => {
    const retryDelay = hasMoreFallbacks ? 0 : Math.max(1, nextAttempts) * 30_000;
    const own = canRetry
      ? await tx<{ id: string }[]>`
          UPDATE outbox_jobs SET status = 'queued', attempts = ${nextAttempts}, channel_attempt_index = ${hasMoreFallbacks ? sel.nextStartIndex : job.channel_attempt_index}, run_at = ${new Date(now.getTime() + retryDelay)}, last_error = ${dispatchRes.errorCode ?? 'DELIVERY_FAILED'}, locked_by = NULL, locked_until = NULL
          WHERE id = ${job.id} AND locked_by = ${workerId} AND status = 'running' RETURNING id;
        `
      : await tx<{ id: string }[]>`
          UPDATE outbox_jobs SET status = 'dead_letter', attempts = ${nextAttempts}, last_error = ${dispatchRes.errorCode ?? 'MAX_RETRIES_EXHAUSTED'}, completed_at = ${now}, locked_by = NULL, locked_until = NULL
          WHERE id = ${job.id} AND locked_by = ${workerId} AND status = 'running' RETURNING id;
        `;
    if (own.length === 0) return 'ignored';

    if (!canRetry) {
      await tx`
        INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
        VALUES (${job.student_id}, 'FAILED_DELIVERY', 'HIGH', ${`Notification permanently failed on ${selectedChannel}: ${dispatchRes.errorCode}`}, ${tx.json({ jobId: job.id, errorCode: dispatchRes.errorCode } as never)}, 'open', ${now})
        ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed') DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details, status = 'open';
      `;
      if ((job.job_type === 'STAGE3_REMINDER' || job.job_type === 'STAGE4_REMINDER') && job.recipient_role === 'PARENT') {
        const [live] = await tx<{ current_stage: StudentStage; stage_entered_at: Date; reminder_count: number }[]>`
          SELECT current_stage, stage_entered_at, reminder_count FROM students WHERE id = ${job.student_id} FOR UPDATE;
        `;
        if (live && shouldExecuteOutboxJob(job.expected_stage, live.current_stage, false) === 'EXECUTE') {
          await escalateFn(tx, {
            studentId: job.student_id, currentStage: live.current_stage, stageEnteredAt: live.stage_entered_at, reminderCount: live.reminder_count,
            maxReminders: config.maxReminders, now, triggerSource: 'delivery-dead-letter', reason: `Reminder delivery permanently failed (${dispatchRes.errorCode})`,
          });
        }
      }
    }

    if (peerIds.length > 0) {
      await tx`UPDATE outbox_jobs SET status = 'queued', locked_by = NULL, locked_until = NULL WHERE id = ANY(${peerIds}::uuid[]) AND locked_by = ${workerId} AND status = 'running';`;
    }
    await tx`
      INSERT INTO notification_attempts (outbox_job_id, student_id, recipient_role, channel, recipient_address, status, subject_or_preview, body, error_code, scheduled_for, created_at)
      VALUES (${job.id}, ${job.student_id}, ${job.recipient_role}, ${selectedChannel}, ${recipientAddress}, ${dispatchRes.status}, ${msg.subject}, ${bodyWithDigest}, ${dispatchRes.errorCode ?? 'DELIVERY_FAILED'}, ${job.run_at}, ${now});
    `;
    if (isPermanentFault) {
      const cat = dispatchRes.status === 'bounced' ? 'BOUNCED_EMAIL' : 'INVALID_PHONE';
      await tx`
        INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
        VALUES (${job.student_id}, ${cat}, 'HIGH', ${`${selectedChannel} failed (${dispatchRes.errorCode}) for ${recipientAddress}`}, ${tx.json({ channel: selectedChannel, address: recipientAddress, jobId: job.id } as never)}, 'open', ${now})
        ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed') DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details, status = 'open';
      `;
    }
    return canRetry ? 'retry' : 'dead_letter';
  });

  if (outcome === 'retry') res.retriedOrFallback = 1;
  else if (outcome === 'dead_letter') res.deadLettered = 1;
  return res;
}
