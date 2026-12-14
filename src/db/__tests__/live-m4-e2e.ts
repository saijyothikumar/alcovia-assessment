import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyAuditChain } from '../../core/security';
import { createDbClient } from '../client';
import { getDbVirtualClock, resetDbClock, setDbClockOffsetMs } from '../clock-repo';
import { loadLocalEnvFiles } from '../env';
import { parseJsonColumn } from '../json';
import {
  inspectParentFormToken,
  requestFreshParentFormLink,
  submitParentOnboardingForm,
} from '../../features/parent-onboarding/service';
import {
  confirmFirstLoginHandshake,
  inspectApkToken,
  recordApkInstallBoot,
} from '../../features/app-handshake/service';
import {
  getStudentOnboardingState,
  submitStudentAnswer,
} from '../../features/adaptive-onboarding/service';
import { drainOutboxBatch } from '../../features/outbox/service';
import { enterOnboardingPipeline } from '../../features/triggers/service';

function extractLastSegment(linkOrBody: string, prefix: string): string {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`${escaped}([A-Za-z0-9_-]{20,128})`).exec(linkOrBody);
  assert.ok(m && m[1], `Expected token matching ${prefix} in ${linkOrBody}`);
  return m[1];
}

async function runLiveM4E2E() {
  loadLocalEnvFiles();
  const sql = createDbClient();
  let lastSubstep = 'init';
  const watchdog = setTimeout(() => {
    console.error(`[live-m4] HARD WATCHDOG TIMEOUT at substep=${lastSubstep}`);
    process.exit(2);
  }, 45_000);
  watchdog.unref();
  const testTag = crypto.randomBytes(4).toString('hex');
  const testPhone = `+9197${Math.floor(10000000 + Math.random() * 89999999)}`;
  const testEmail = `m4.parent.${testTag}@org-test.local`;
  let createdStudentId: string | null = null;
  let createdParentId: string | null = null;
  let createdUserId: string | null = null;

  try {
    console.info('[live-m4] 1. Pinning VirtualClock to daytime 14:00 IST...');
    const daytimeIst = new Date('2026-12-14T08:30:00.000Z');
    await setDbClockOffsetMs(sql, daytimeIst.getTime() - Date.now());

    const enterRes = await enterOnboardingPipeline(
      sql,
      {
        scope: 'razorpay',
        idempotencyKey: `evt_m4_${testTag}`,
        studentName: `Diya M4 ${testTag}`,
        parentName: 'Meenakshi Test',
        parentPhone: testPhone,
        parentEmail: testEmail,
        studentPhone: '+919822223333',
        paymentId: `pay_m4_${testTag}`,
        actorId: 'razorpay-webhook',
        actorRole: 'SYSTEM',
        reason: 'Live M4 E2E funnel test',
      },
      'http://localhost:3000'
    );
    createdStudentId = enterRes.studentId;
    const [stuRow] = await sql<{ parent_id: string }[]>`
      SELECT parent_id FROM students WHERE id = ${createdStudentId};
    `;
    createdParentId = stuRow!.parent_id;

    const nowAfterTrigger = (await getDbVirtualClock(sql)).now();
    await drainOutboxBatch(sql, nowAfterTrigger, 'm4_initial_drain');

    const [initialMsg] = await sql<{ body: string }[]>`
      SELECT body FROM notification_attempts
      WHERE student_id = ${createdStudentId}
        AND recipient_role = 'PARENT'
        AND body LIKE '%/onboard/%'
      ORDER BY created_at DESC LIMIT 1;
    `;
    const initialToken = extractLastSegment(initialMsg!.body, '/onboard/');

    console.info('[live-m4] 2. Testing preview-crawler immunity & zero-PII on invalid token...');
    const crawlerCheck1 = await inspectParentFormToken(sql, initialToken);
    const crawlerCheck2 = await inspectParentFormToken(sql, initialToken);
    assert.equal(crawlerCheck1.status, 'valid');
    assert.equal(crawlerCheck2.status, 'valid');

    const invalidCheck = await inspectParentFormToken(sql, 'totally_bogus_token_value_1234567890');
    assert.deepEqual(invalidCheck, { status: 'invalid' });

    console.info('[live-m4] 3. Testing expired token & rate-limited fresh link re-issue...');
    const pastTtl = new Date(daytimeIst.getTime() + 73 * 60 * 60 * 1000);
    await setDbClockOffsetMs(sql, pastTtl.getTime() - Date.now());

    const expiredCheck = await inspectParentFormToken(sql, initialToken);
    assert.deepEqual(expiredCheck, { status: 'expired' });

    const freshRes = await requestFreshParentFormLink(sql, initialToken, 'http://localhost:3000');
    assert.equal(freshRes.ok, true);

    const [freshMsg] = await sql<{ body: string }[]>`
      SELECT body FROM notification_attempts
      WHERE student_id = ${createdStudentId}
        AND recipient_role = 'PARENT'
        AND body LIKE '%/onboard/%'
      ORDER BY created_at DESC LIMIT 1;
    `;
    const freshToken = extractLastSegment(freshMsg!.body, '/onboard/');
    assert.notEqual(freshToken, initialToken);

    console.info('[live-m4] 4. Submitting Parent Form & verifying Stage 3 job cancellation...');
    const submitRes = await submitParentOnboardingForm(
      sql,
      freshToken,
      {
        studentName: `Diya Verified ${testTag}`,
        studentPhone: '+919822223333',
        grade: 'Grade 11',
        timezone: 'Asia/Kolkata',
        consentAccepted: true,
      },
      'http://localhost:3000'
    );
    assert.equal(submitRes.stage, 'APK_LINK_SENT');
    assert.ok(submitRes.apkLink);

    const [stuUserRow] = await sql<{ user_id: string | null }[]>`
      SELECT user_id FROM students WHERE id = ${createdStudentId};
    `;
    createdUserId = stuUserRow!.user_id;

    // Prior STAGE3_REMINDER jobs must be cancelled
    const stage3Queued = await sql<{ count: string }[]>`
      SELECT COUNT(*)::text AS count FROM outbox_jobs
      WHERE student_id = ${createdStudentId}
        AND job_type = 'STAGE3_REMINDER'
        AND status = 'queued';
    `;
    assert.equal(Number.parseInt(stage3Queued[0]!.count, 10), 0);

    // Token reuse blocked with 409
    await assert.rejects(
      () =>
        submitParentOnboardingForm(
          sql,
          freshToken,
          {
            studentName: 'Retry',
            grade: 'Grade 11',
            timezone: 'Asia/Kolkata',
            consentAccepted: true,
          },
          'http://localhost:3000'
        ),
      (e: Error & { statusCode?: number }) => e.statusCode === 409
    );

    console.info('[live-m4] 5. Testing 3-step APK handshake attribution...');
    const apkToken = extractLastSegment(submitRes.apkLink!, '/r/apk/');
    const apkInspect = await inspectApkToken(sql, apkToken);
    assert.equal(apkInspect.status, 'valid');

    // Step 2: Install boot keeps Stage 4 reminders alive even across outbox drain cycles!
    const bootRes = await recordApkInstallBoot(sql, apkToken, 'pixel-8-m4-test');
    assert.equal(bootRes.stage, 'APP_INSTALLED');

    const pastTtlClock = (await getDbVirtualClock(sql)).now();
    await drainOutboxBatch(sql, pastTtlClock, 'm4_after_install_boot');
    const stage4StillQueued = await sql<{ count: string }[]>`
      SELECT COUNT(*)::text AS count FROM outbox_jobs
      WHERE student_id = ${createdStudentId}
        AND job_type = 'STAGE4_REMINDER'
        AND status = 'queued';
    `;
    assert.ok(Number.parseInt(stage4StillQueued[0]!.count, 10) > 0, 'Stage 4 reminders must stay armed after install_boot + drain');

    // Step 3: First Login cancels Stage 4 reminders & enters FIRST_LOGIN_DONE
    const loginRes = await confirmFirstLoginHandshake(sql, apkToken, 'pixel-8-m4-test');
    assert.equal(loginRes.ok, true);
    assert.ok(loginRes.studentUserClaims?.id);

    // Single-use APK token must reject replay with 409!
    await assert.rejects(
      () => confirmFirstLoginHandshake(sql, apkToken, 'attacker-device'),
      (e: Error & { statusCode?: number }) => e.statusCode === 409
    );

    const stage4Cancelled = await sql<{ count: string }[]>`
      SELECT COUNT(*)::text AS count FROM outbox_jobs
      WHERE student_id = ${createdStudentId}
        AND job_type = 'STAGE4_REMINDER'
        AND status = 'queued';
    `;
    assert.equal(Number.parseInt(stage4Cancelled[0]!.count, 10), 0);

    console.info('[live-m4] 6. Testing Stage 5 adaptive DAG branching & soft contradiction pruning...');
    lastSubstep = '6a_track';
    await submitStudentAnswer(sql, createdStudentId, 'q_track', 'tech_ai', createdUserId ?? 'test');
    lastSubstep = '6b_coding_exp_true';
    await submitStudentAnswer(sql, createdStudentId, 'q_coding_exp', true, createdUserId ?? 'test');
    lastSubstep = '6c_ai_stack';
    await submitStudentAnswer(sql, createdStudentId, 'q_ai_stack', 'ai_agents', createdUserId ?? 'test');
    lastSubstep = '6d_midState';
    const midState = await getStudentOnboardingState(sql, createdStudentId);
    assert.equal(midState.dag.nextNode?.id, 'q_weekly_hours');

    // Back-navigate to q_coding_exp and flip true -> false (prunes Layer 3 q_ai_stack -> activates q_ai_starter)
    lastSubstep = '6e_prune';
    const pruneState = await submitStudentAnswer(sql, createdStudentId, 'q_coding_exp', false, createdUserId ?? 'test');
    assert.ok(pruneState.prunedNodeIds.includes('q_ai_stack'));
    assert.equal(pruneState.dag.nextNode?.id, 'q_ai_starter');

    // Verify q_ai_stack is softly deactivated (is_active = false), never hard-deleted
    const deactivatedRows = await sql<{ is_active: boolean }[]>`
      SELECT is_active FROM student_answers
      WHERE student_id = ${createdStudentId} AND node_id = 'q_ai_stack';
    `;
    assert.equal(deactivatedRows.length, 1);
    assert.equal(deactivatedRows[0]!.is_active, false);

    // Finish remaining path
    lastSubstep = '6f_ai_starter';
    await submitStudentAnswer(sql, createdStudentId, 'q_ai_starter', 'python_starter', createdUserId ?? 'test');
    lastSubstep = '6f2_weekly_hours';
    await submitStudentAnswer(sql, createdStudentId, 'q_weekly_hours', 'weekday_evenings_4_6h', createdUserId ?? 'test');
    lastSubstep = '6g_vision_pitch';
    const finalState = await submitStudentAnswer(
      sql,
      createdStudentId,
      'q_vision_pitch',
      'Ship an AI-assisted peer study tracker in 90 days.',
      createdUserId ?? 'test'
    );
    assert.equal(finalState.completedNow, true);
    assert.equal(finalState.student.currentStage, 'ACTIVE_ENGAGED');
    lastSubstep = '7_audit';

    console.info('[live-m4] 7. Verifying tamper-evident audit_logs chain...');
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
      FROM audit_logs ORDER BY id ASC;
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

    console.info('[live-m4] ALL LIVE M4 E2E CHECKS PASSED!');
  } finally {
    await resetDbClock(sql).catch(() => {});
    if (createdStudentId) {
      await sql`DELETE FROM student_answers WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM engagement_logs WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM needs_attention WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM notification_attempts WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM outbox_jobs WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM onboarding_tokens WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM stage_transitions WHERE student_id = ${createdStudentId};`.catch(() => {});
      await sql`DELETE FROM students WHERE id = ${createdStudentId};`.catch(() => {});
    }
    if (createdUserId) {
      await sql`DELETE FROM users WHERE id = ${createdUserId};`.catch(() => {});
    }
    if (createdParentId) {
      const [pUser] = await sql<{ user_id: string | null }[]>`SELECT user_id FROM parents WHERE id = ${createdParentId};`.catch(() => []);
      await sql`DELETE FROM parents WHERE id = ${createdParentId};`.catch(() => {});
      if (pUser?.user_id) {
        await sql`DELETE FROM users WHERE id = ${pUser.user_id};`.catch(() => {});
      }
    }
    await sql`DELETE FROM idempotency_keys WHERE idem_key = ${`evt_m4_${testTag}`};`.catch(() => {});
    await sql.end({ timeout: 5 });
  }
}

runLiveM4E2E().catch((err) => {
  console.error('[live-m4] FAILED:', err);
  process.exit(1);
});
