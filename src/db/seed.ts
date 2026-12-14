import { hashPassword } from '../core/security';
import { appendAuditLog } from './audit';
import { createDbClient } from './client';
import { loadLocalEnvFiles } from './env';
import { BASELINE_CONFIG_V1, BASELINE_TREE_V1, ROHAN_DEMO_BASELINE } from './seed-common';

/**
 * Demo cohort seed (APP_MODE=demo ONLY):
 * Provisions Admin, 2 Advisors (CRO), Parent & Student logins, and 4 rich cohort profiles:
 * 1) Newly onboarded student (Awaiting Parent Form)
 * 2) Long-tenured active member (10 days check-ins, streak, freezes, mentor sessions)
 * 3) Multi-child & multi-guardian family (Parent owns 2 children; primary + secondary parent + guardian)
 * 4) Escalated / bounced-email student (ready for Needs Attention & Fix Contact tests)
 */
async function seedDemo() {
  loadLocalEnvFiles();
  const sql = createDbClient();

  try {
    const adminPass = await hashPassword('OrgAdmin!2026');
    const croPass = await hashPassword('OrgAdvisor!2026');
    const studentPass = await hashPassword('OrgStudent!2026');
    const parentPass = await hashPassword('OrgParent!2026');

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO sim_clock (id, offset_ms)
        VALUES (1, 0)
        ON CONFLICT (id) DO NOTHING;
      `;

      const [adminUser] = await tx<{ id: string }[]>`
        INSERT INTO users (email, name, role, password_hash, must_change_password, failed_login_count, locked_until, archived_at)
        VALUES ('admin@org-demo.local', 'Cohort Ops Admin', 'ADMIN', ${adminPass}, false, 0, NULL, NULL)
        ON CONFLICT (email) DO UPDATE
          SET name = EXCLUDED.name,
              password_hash = EXCLUDED.password_hash,
              failed_login_count = 0,
              locked_until = NULL,
              archived_at = NULL
        RETURNING id;
      `;

      const croSeeds = [
        { email: 'aarav.cro@org-demo.local', name: 'Aarav Mehta', phone: '+919810000101' },
        { email: 'meera.cro@org-demo.local', name: 'Meera Nair', phone: '+919810000102' },
      ];

      const croIds: string[] = [];
      for (const cro of croSeeds) {
        const [u] = await tx<{ id: string }[]>`
          INSERT INTO users (email, name, role, password_hash, must_change_password, failed_login_count, locked_until, archived_at)
          VALUES (${cro.email}, ${cro.name}, 'CRO', ${croPass}, false, 0, NULL, NULL)
          ON CONFLICT (email) DO UPDATE
            SET name = EXCLUDED.name,
                password_hash = EXCLUDED.password_hash,
                failed_login_count = 0,
                locked_until = NULL,
                archived_at = NULL
          RETURNING id;
        `;
        if (u) {
          const [croRow] = await tx<{ id: string }[]>`
            INSERT INTO cros (user_id, name, email, phone)
            VALUES (${u.id}, ${cro.name}, ${cro.email}, ${cro.phone})
            ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, active = true
            RETURNING id;
          `;
          if (croRow) croIds.push(croRow.id);
        }
      }

      const [rohanUser] = await tx<{ id: string }[]>`
        INSERT INTO users (email, name, role, password_hash, must_change_password, failed_login_count, locked_until, archived_at)
        VALUES ('rohan.student@org-demo.local', 'Rohan Kapoor', 'STUDENT', ${studentPass}, false, 0, NULL, NULL)
        ON CONFLICT (email) DO UPDATE
          SET name = EXCLUDED.name,
              password_hash = EXCLUDED.password_hash,
              failed_login_count = 0,
              locked_until = NULL,
              archived_at = NULL
        RETURNING id;
      `;

      const [nehaUser] = await tx<{ id: string }[]>`
        INSERT INTO users (email, name, role, password_hash, must_change_password, failed_login_count, locked_until, archived_at)
        VALUES ('neha.parent@org-demo.local', 'Neha Kapoor', 'PARENT', ${parentPass}, false, 0, NULL, NULL)
        ON CONFLICT (email) DO UPDATE
          SET name = EXCLUDED.name,
              password_hash = EXCLUDED.password_hash,
              failed_login_count = 0,
              locked_until = NULL,
              archived_at = NULL
        RETURNING id;
      `;

      await tx`
        INSERT INTO config_versions (version, is_active, config_json, created_by, reason)
        VALUES (1, true, ${tx.json(BASELINE_CONFIG_V1 as never)}, 'system-seed-demo', 'Initial demo configuration')
        ON CONFLICT (version) DO UPDATE
          SET config_json = EXCLUDED.config_json
          WHERE config_versions.version = 1;
      `;

      await tx`
        INSERT INTO question_tree_versions (version, is_active, tree_json, created_by, reason)
        VALUES (1, true, ${tx.json(BASELINE_TREE_V1 as never)}, 'system-seed-demo', 'Initial demo onboarding tree')
        ON CONFLICT (version) DO UPDATE
          SET tree_json = EXCLUDED.tree_json
          WHERE question_tree_versions.version = 1;
      `;

      const cro1 = croIds[0]!;
      const cro2 = croIds[1] ?? cro1;
      const baseDate = new Date('2026-12-12T10:00:00.000Z');

      // Multi-guardian records for the Kapoor family (up to 3 guardians on Rohan + multi-child Ananya)
      async function upsertParent(p: {
        name: string;
        phone: string;
        email: string;
        timezone: string;
        userId?: string | null;
      }) {
        const [existing] = await tx<{ id: string }[]>`
          SELECT id FROM parents WHERE phone = ${p.phone} OR lower(email) = lower(${p.email}) LIMIT 1 FOR UPDATE;
        `;
        if (existing) {
          if (p.userId) {
            await tx`UPDATE parents SET user_id = ${p.userId} WHERE id = ${existing.id};`;
          }
          return existing.id;
        }
        const [created] = await tx<{ id: string }[]>`
          INSERT INTO parents (name, phone, email, timezone, user_id, created_at)
          VALUES (${p.name}, ${p.phone}, ${p.email.toLowerCase()}, ${p.timezone}, ${p.userId ?? null}, ${baseDate})
          RETURNING id;
        `;
        return created!.id;
      }

      const nehaParentId = await upsertParent({
        name: 'Neha Kapoor',
        phone: '+919810000999',
        email: 'neha.parent@org-demo.local',
        timezone: 'Asia/Kolkata',
        userId: nehaUser?.id ?? null,
      });
      const rajeshParentId = await upsertParent({
        name: 'Rajesh Kapoor',
        phone: '+919810000997',
        email: 'rajesh.kapoor@org-demo.local',
        timezone: 'Asia/Kolkata',
      });
      const meenakshiGuardianId = await upsertParent({
        name: 'Meenakshi Kapoor (Guardian)',
        phone: '+919810000996',
        email: 'meenakshi.guardian@org-demo.local',
        timezone: 'Asia/Kolkata',
      });
      const priyaParentId = await upsertParent({
        name: 'Priya Iyer',
        phone: '+919810000881',
        email: 'priya.iyer@org-demo.local',
        timezone: 'Asia/Kolkata',
      });
      const vikramParentId = await upsertParent({
        name: 'Vikram Rao',
        phone: '+919810000771',
        email: 'vikram.rao@org-demo.local',
        timezone: 'Asia/Kolkata',
      });

      // Profile 1 (Long-Tenured Active Student): Rohan Kapoor + 10 days of logs + mentor sessions + 3 guardians
      let [rohanStudent] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE parent_id = ${nehaParentId} AND lower(student_name) = 'rohan kapoor' AND archived_at IS NULL LIMIT 1;
      `;
      if (!rohanStudent && rohanUser) {
        [rohanStudent] = await tx<{ id: string }[]>`
          INSERT INTO students (
            parent_id, assigned_cro_id, user_id, student_name, student_phone, student_email, grade,
            enrollment_tier, payment_id, current_stage, stage_entered_at, tree_version_pinned,
            streak_days, streak_freezes, first_login_at, device_id, created_at
          )
          VALUES (
            ${nehaParentId}, ${cro1}, ${rohanUser.id}, 'Rohan Kapoor', '+919810000998', 'rohan.student@org-demo.local', 'Grade 9',
            'paid', 'pay_demo_rohan_001', 'ACTIVE_ENGAGED', ${baseDate}, 1,
            6, 2, ${baseDate}, 'demo-android-pixel-01', ${baseDate}
          )
          ON CONFLICT DO NOTHING
          RETURNING id;
        `;

        if (rohanStudent) {
          await tx`
            INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
            VALUES
              (${rohanStudent.id}, ${nehaParentId}, 'parent', true, ${baseDate}),
              (${rohanStudent.id}, ${rajeshParentId}, 'parent', false, ${baseDate}),
              (${rohanStudent.id}, ${meenakshiGuardianId}, 'guardian', false, ${baseDate})
            ON CONFLICT DO NOTHING;
          `;

          await tx`
            INSERT INTO stage_transitions (student_id, from_stage, to_stage, trigger_source, actor_id, reason, occurred_at)
            VALUES (${rohanStudent.id}, 'TRIGGERED', 'ACTIVE_ENGAGED', 'system-seed', ${adminUser!.id}, 'Seeded active student cohort member', ${baseDate});
          `;

          for (const [nodeId, answerJson] of ROHAN_DEMO_BASELINE.answers) {
            await tx`
              INSERT INTO student_answers (student_id, tree_version, node_id, answer_json, is_active, answered_at)
              VALUES (${rohanStudent.id}, 1, ${nodeId}, ${tx.json(answerJson as never)}, true, ${baseDate})
              ON CONFLICT DO NOTHING;
            `;
          }

          // 8 realistic days of history (mix of submitted & 1 freeze day)
          for (const h of ROHAN_DEMO_BASELINE.historyEntries) {
            await tx`
              INSERT INTO engagement_logs (student_id, log_type, log_date, status, payload, created_at)
              VALUES (${rohanStudent.id}, 'study_health', ${h.date}::date, ${h.status}, ${tx.json(h.payload as never)}, ${baseDate})
              ON CONFLICT DO NOTHING;
            `;
          }

          for (const ms of ROHAN_DEMO_BASELINE.mentorSessions) {
            await tx`
              INSERT INTO mentor_sessions (student_id, cro_id, mentor_name, topic, scheduled_at, status, notes, meet_url, assigned_by, created_at, updated_at)
              VALUES (${rohanStudent.id}, ${cro1}, ${ms.mentorName}, ${ms.topic}, ${ms.scheduledAtIso}, ${ms.status}, ${ms.notes}, ${ms.meetUrl}, 'mentor', ${baseDate}, ${baseDate})
              ON CONFLICT DO NOTHING;
            `;
          }

          const init = ROHAN_DEMO_BASELINE.initiative;
          const [initRow] = await tx<{ id: string }[]>`
            INSERT INTO business_initiatives (student_id, title, summary, current_phase, mentor_feedback, achievements_json, created_at, updated_at)
            VALUES (
              ${rohanStudent.id},
              ${init.title},
              ${init.summary},
              ${init.currentPhase},
              ${init.mentorFeedback},
              ${tx.json(init.achievements as never)},
              ${baseDate}, ${baseDate}
            )
            ON CONFLICT (student_id) DO NOTHING
            RETURNING id;
          `;
          if (initRow) {
            for (const task of init.tasks) {
              await tx`
                INSERT INTO initiative_tasks (initiative_id, phase, title, status, due_label, created_at)
                VALUES (${initRow.id}, ${task.phase}, ${task.title}, ${task.status}, ${task.dueLabel}, ${baseDate});
              `;
            }
          }
        }
      }

      // Profile 2 (Multi-child sibling under Neha Kapoor): Ananya Kapoor (APK_LINK_SENT)
      const [existingAnanya] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE parent_id = ${nehaParentId} AND lower(student_name) = 'ananya kapoor' AND archived_at IS NULL LIMIT 1;
      `;
      if (!existingAnanya) {
        const [ananya] = await tx<{ id: string }[]>`
          INSERT INTO students (
            parent_id, assigned_cro_id, student_name, student_phone, student_email, grade,
            enrollment_tier, payment_id, current_stage, stage_entered_at, tree_version_pinned,
            streak_days, streak_freezes, created_at
          )
          VALUES (
            ${nehaParentId}, ${cro2}, 'Ananya Kapoor', '+919810000995', 'ananya.kapoor@org-demo.local', 'Grade 8',
            'paid', 'pay_demo_ananya_002', 'APK_LINK_SENT', ${baseDate}, 1,
            0, 1, ${baseDate}
          )
          RETURNING id;
        `;
        if (ananya) {
          await tx`
            INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
            VALUES
              (${ananya.id}, ${nehaParentId}, 'parent', true, ${baseDate}),
              (${ananya.id}, ${rajeshParentId}, 'parent', false, ${baseDate})
            ON CONFLICT DO NOTHING;
          `;
          await tx`
            INSERT INTO stage_transitions (student_id, from_stage, to_stage, trigger_source, actor_id, reason, occurred_at)
            VALUES (${ananya.id}, 'PARENT_FORM_COMPLETED', 'APK_LINK_SENT', 'system-seed', ${adminUser!.id}, 'Seeded second child for multi-child Parent Portal testing', ${baseDate});
          `;
        }
      }

      // Profile 3 (Newly Onboarded): Kavya Iyer (PARENT_LINK_SENT)
      const [existingKavya] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE parent_id = ${priyaParentId} AND lower(student_name) = 'kavya iyer' AND archived_at IS NULL LIMIT 1;
      `;
      if (!existingKavya) {
        const [kavya] = await tx<{ id: string }[]>`
          INSERT INTO students (
            parent_id, assigned_cro_id, student_name, student_phone, student_email, grade,
            enrollment_tier, current_stage, stage_entered_at, tree_version_pinned, reminder_count, created_at
          )
          VALUES (
            ${priyaParentId}, ${cro1}, 'Kavya Iyer', '+919810000882', 'kavya.iyer@org-demo.local', 'Grade 10',
            'trial', 'PARENT_LINK_SENT', ${baseDate}, 1, 1, ${baseDate}
          )
          RETURNING id;
        `;
        if (kavya) {
          await tx`
            INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
            VALUES (${kavya.id}, ${priyaParentId}, 'parent', true, ${baseDate})
            ON CONFLICT DO NOTHING;
          `;
          await tx`
            INSERT INTO stage_transitions (student_id, from_stage, to_stage, trigger_source, actor_id, reason, occurred_at)
            VALUES (${kavya.id}, 'TRIGGERED', 'PARENT_LINK_SENT', 'system-seed', ${adminUser!.id}, 'Newly granted demo trial student', ${baseDate});
          `;
        }
      }

      // Profile 4 (Escalated / Needs Attention): Devika Rao (ESCALATED_TO_CRO + open alert)
      const [existingDevika] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE parent_id = ${vikramParentId} AND lower(student_name) = 'devika rao' AND archived_at IS NULL LIMIT 1;
      `;
      if (!existingDevika) {
        const [devika] = await tx<{ id: string }[]>`
          INSERT INTO students (
            parent_id, assigned_cro_id, student_name, grade,
            enrollment_tier, current_stage, stage_entered_at, tree_version_pinned, reminder_count, created_at
          )
          VALUES (
            ${vikramParentId}, ${cro2}, 'Devika Rao', 'Grade 11',
            'paid', 'ESCALATED_TO_CRO', ${baseDate}, 1, 5, ${baseDate}
          )
          RETURNING id;
        `;
        if (devika) {
          await tx`
            INSERT INTO student_guardians (student_id, parent_id, relationship, is_primary, created_at)
            VALUES (${devika.id}, ${vikramParentId}, 'parent', true, ${baseDate})
            ON CONFLICT DO NOTHING;
          `;
          await tx`
            INSERT INTO needs_attention (student_id, category, severity, summary, status, created_at)
            VALUES (${devika.id}, 'MAX_REMINDERS_ESCALATED', 'HIGH', 'Reached 5 reminders without form completion; advisor follow-up needed', 'open', ${baseDate})
            ON CONFLICT DO NOTHING;
          `;
        }
      }

      const [lastAudit] = await tx<{ id: string }[]>`
        SELECT id::text AS id FROM audit_logs ORDER BY id DESC LIMIT 1;
      `;
      if (!lastAudit && rohanStudent && adminUser) {
        await appendAuditLog(tx, {
          actorId: adminUser.id,
          actorRole: 'ADMIN',
          action: 'SEED_DEMO_BASELINE',
          targetType: 'student',
          targetId: rohanStudent.id,
          reason: 'Seed initial demo cohort with 4 student lifecycle profiles',
          diffJson: { profiles: 4, treeVersion: 1 },
          createdAt: baseDate,
        });
      }
    });

    console.info('[seed:demo] seeded 1 Admin, 2 Advisors (CRO), 1 Parent (multi-child), 4 Demo Students (+logs/mentor sessions/guardians).');
  } finally {
    await sql.end({ timeout: 5 });
  }
}

seedDemo().catch((err) => {
  console.error('[seed:demo] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
