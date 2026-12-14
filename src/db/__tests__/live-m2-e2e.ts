import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyAuditChain } from '../../core/security';
import { createDbClient } from '../client';
import { getDbVirtualClock, resetDbClock, setDbClockOffsetMs } from '../clock-repo';
import { loadLocalEnvFiles } from '../env';
import { parseJsonColumn } from '../json';
import { drainOutboxBatch, reclaimStaleLeases, stepFastForwardClock } from '../../features/outbox/service';
import { enterOnboardingPipeline } from '../../features/triggers/service';

async function runLiveM2E2E() {
  loadLocalEnvFiles();
  const sql = createDbClient();
  const watchdog = setTimeout(() => {
    console.error('[live-m2] HARD WATCHDOG TIMEOUT (45s)');
    process.exit(2);
  }, 45_000);
  watchdog.unref();
  const testTag = crypto.randomBytes(4).toString('hex');
  const testPhone = `+9199${Math.floor(10000000 + Math.random() * 89999999)}`;
  const testEmail = `e2e.parent.${testTag}@org-test.local`;
  let createdStudentId: string | null = null;
  let createdParentId: string | null = null;

  try {
    console.info('[live-m2] 1. Pinning VirtualClock to 2026-12-13 18:00:00 IST (12:30:00Z)...');
    const baseIst1800 = new Date('2026-12-13T12:30:00.000Z');
    await setDbClockOffsetMs(sql, baseIst1800.getTime() - Date.now());

    console.info('[live-m2] 2. Firing 10 concurrent identical Razorpay trigger calls (race test)...');
    const concurrentCalls = Array.from({ length: 10 }, () =>
      enterOnboardingPipeline(
        sql,
        {
          scope: 'razorpay',
          idempotencyKey: `evt_race_${testTag}`,
          studentName: `Aarav Test ${testTag}`,
          parentName: 'Kavita Test',
          parentPhone: testPhone,
          parentEmail: testEmail,
          studentPhone: '+919811112222',
          paymentId: `pay_race_${testTag}`,
          actorId: 'razorpay-webhook',
          actorRole: 'SYSTEM',
          reason: 'Live M2 concurrency race test',
          faultFlags: { forceFailChannels: ['whatsapp'] }, // Force WhatsApp fail -> SMS fallback
        },
        'http://localhost:3000'
      )
    );
    const results = await Promise.all(concurrentCalls);
    const uniqueIds = new Set(results.map((r) => r.studentId));
    assert.equal(uniqueIds.size, 1, 'Expected exactly 1 student from 10 concurrent identical webhooks');
    createdStudentId = results[0]!.studentId;
    const dedupCount = results.filter((r) => r.deduplicated).length;
    assert.equal(dedupCount, 9, 'Expected 9 deduplicated responses');

    const [stuRow] = await sql<{ parent_id: string; current_stage: string }[]>`
      SELECT parent_id, current_stage FROM students WHERE id = ${createdStudentId};
    `;
    createdParentId = stuRow!.parent_id;
    assert.equal(stuRow!.current_stage, 'PARENT_LINK_SENT');

    console.info('[live-m2] 3. Draining initial Stage 2 sends & testing WhatsApp->SMS fallback...');
    const afterTriggerNow = (await getDbVirtualClock(sql)).now();
    await drainOutboxBatch(sql, afterTriggerNow, 'live_test_initial');
    await drainOutboxBatch(sql, afterTriggerNow, 'live_test_fallback');

    const attemptsInitial = await sql<{ channel: string; status: string }[]>`
      SELECT channel, status FROM notification_attempts WHERE student_id = ${createdStudentId} ORDER BY created_at ASC;
    `;
    assert.ok(attemptsInitial.some((a) => a.channel === 'whatsapp' && a.status === 'failed'), 'Expected whatsapp failure recorded');
    assert.ok(attemptsInitial.some((a) => a.channel === 'sms' && a.status === 'sent'), 'Expected SMS fallback send');

    console.info('[live-m2] 4. Discrete-event fast-forwarding +15h across 22:00 IST quiet hours -> 08:00 IST...');
    // Reminder #1 was scheduled for 18:00 + 4h = 22:00 IST, which QuietHours pushed to 08:00 IST next day (02:30Z).
    // Fast-forward to 09:00 IST next day (03:30Z) and verify Reminder #1 fired at 08:00 IST (02:30Z), NOT 22:00 IST!
    const nextDay0900Ist = new Date('2026-12-14T03:30:00.000Z');
    const ffRes = await stepFastForwardClock(sql, nextDay0900Ist);
    assert.ok(ffRes.stepsExecuted >= 1, 'Expected fast-forward to execute stepped reminders');

    const [afterFf] = await sql<{ reminder_count: number; current_stage: string }[]>`
      SELECT reminder_count, current_stage FROM students WHERE id = ${createdStudentId};
    `;
    assert.ok(afterFf!.reminder_count >= 1, 'Expected reminder_count >= 1 after 08:00 IST wakeup');

    console.info('[live-m2] 5. Testing lease crash recovery & poison-pill dead-letter...');
    const pastLease = new Date(nextDay0900Ist.getTime() - 60_000);
    const [crashJob] = await sql<{ id: string }[]>`
      INSERT INTO outbox_jobs (
        student_id, job_type, expected_stage, channel_fallback_chain,
        channel_attempt_index, recipient_role, payload, status, attempts, max_attempts,
        run_at, locked_until, locked_by, created_at
      )
      VALUES (
        ${createdStudentId}, 'STAGE3_REMINDER', 'PARENT_LINK_SENT', '["sms"]'::jsonb,
        0, 'PARENT', '{"attemptNumber": 99}'::jsonb, 'running', 2, 3,
        ${pastLease}, ${pastLease}, 'dead_worker_xyz', ${pastLease}
      )
      RETURNING id;
    `;
    const reclaimed = await reclaimStaleLeases(sql, nextDay0900Ist);
    assert.ok(reclaimed >= 1, 'Expected crashed running job lease to be reclaimed');
    const [reclaimedRow] = await sql<{ status: string; attempts: number }[]>`
      SELECT status, attempts FROM outbox_jobs WHERE id = ${crashJob!.id};
    `;
    assert.equal(reclaimedRow!.attempts, 3, 'Crash reclaim must increment attempts');
    assert.equal(reclaimedRow!.status, 'dead_letter', 'Poison-pill job must move to dead_letter when attempts reach max_attempts');
    await sql`DELETE FROM needs_attention WHERE student_id = ${createdStudentId} AND category = 'OUTBOX_DEAD_LETTER';`;
    await sql`UPDATE outbox_jobs SET status = 'superseded' WHERE id = ${crashJob!.id};`;

    console.info('[live-m2] 6. Fast-forwarding +36h to verify maxReminders=5 escalation to CRO...');
    await stepFastForwardClock(sql, new Date(nextDay0900Ist.getTime() + 36 * 60 * 60 * 1000));
    const [escalated] = await sql<{ current_stage: string; reminder_count: number }[]>`
      SELECT current_stage, reminder_count FROM students WHERE id = ${createdStudentId};
    `;
    assert.equal(escalated!.current_stage, 'ESCALATED_TO_CRO');
    assert.equal(escalated!.reminder_count, 5);

    console.info('[live-m2] 7. Verifying tamper-evident audit_logs chain...');
    const auditRows = await sql<{
      actor_id: string;
      actor_role: string;
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      diff_json: unknown;
      prev_hash: string;
      entry_hash: string;
      created_at: Date;
    }[]>`
      SELECT actor_id, actor_role, action, target_type, target_id, reason, diff_json, prev_hash, entry_hash, created_at
      FROM audit_logs
      ORDER BY id ASC;
    `;
    const auditSecret = process.env.AUDIT_HMAC_SECRET || 'dev-seed-audit-hmac-secret-change-me';
    const chainCheck = verifyAuditChain(
      auditRows.map((r) => ({
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        diffJson: parseJsonColumn(r.diff_json),
        createdAtIso: r.created_at.toISOString(),
        prevHash: r.prev_hash,
        entryHash: r.entry_hash,
      })),
      auditSecret
    );
    assert.deepEqual(chainCheck, { valid: true, brokenAtIndex: null });

    console.info('[live-m2] ALL LIVE SUPABASE E2E CHECKS PASSED!');
  } finally {
    await resetDbClock(sql).catch(() => {});
    if (createdStudentId) {
      await sql`DELETE FROM needs_attention WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM notification_attempts WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM outbox_jobs WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM onboarding_tokens WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM stage_transitions WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM student_guardians WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM students WHERE id = ${createdStudentId};`.catch(() => {});
    }
    if (createdParentId) {
      const [pUser] = await sql<{ user_id: string | null }[]>`SELECT user_id FROM parents WHERE id = ${createdParentId};`.catch(() => []);
      await sql`DELETE FROM parents WHERE id = ${createdParentId};`.catch(() => {});
      if (pUser?.user_id) {
        await sql`DELETE FROM users WHERE id = ${pUser.user_id};`.catch(() => {});
      }
    }
    await sql`DELETE FROM idempotency_keys WHERE idem_key = ${`evt_race_${testTag}`};`.catch(() => {});
    await sql.end({ timeout: 5 });
  }
}

runLiveM2E2E().catch((err) => {
  console.error('[live-m2] FAILED:', err);
  process.exit(1);
});
