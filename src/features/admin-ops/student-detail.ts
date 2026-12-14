import type { Sql } from 'postgres';
import { type SessionClaims, verifyAuditChainSlice } from '../../core/security';
import { type StudentStage } from '../../core/state-machine';
import { getActiveQuestionTree } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';

function toIso(d: string | Date | null | undefined): string | null {
  if (!d) return null;
  return new Date(d).toISOString();
}

export async function getStudentDetail(sql: Sql, claims: SessionClaims, studentId: string) {
  const [bundle] = await sql<{
    id: string;
    public_code: string;
    student_name: string;
    student_phone: string | null;
    student_email: string | null;
    grade: string | null;
    enrollment_tier: 'trial' | 'paid';
    payment_id: string | null;
    current_stage: StudentStage;
    stage_entered_at: Date;
    automation_paused: boolean;
    reminder_count: number;
    tree_version_pinned: number;
    streak_days: number;
    streak_freezes: number;
    apk_clicked_at: Date | null;
    app_installed_at: Date | null;
    first_login_at: Date | null;
    device_id: string | null;
    assigned_cro_id: string;
    cro_name: string;
    parent_id: string;
    parent_name: string;
    parent_phone: string;
    parent_email: string;
    parent_timezone: string;
    quiet_hours_override: Record<string, unknown> | null;
    transitions: Array<{ id: string; from_stage: string | null; to_stage: string; trigger_source: string; actor_id: string; reason: string; occurred_at: string }>;
    notifications: Array<{ id: string; recipient_role: string; channel: string; recipient_address: string; status: string; subject_or_preview: string; body: string; error_code: string | null; scheduled_for: string; sent_at: string | null; created_at: string }>;
    engagement_logs: Array<{ id: string; log_type: string; log_date: string; status: string; payload: unknown; created_at: string }>;
    attention_items: Array<{ id: string; category: string; severity: string; summary: string; status: string; created_at: string; resolved_at: string | null }>;
    outbox_jobs: Array<{ id: string; job_type: string; expected_stage: string; recipient_role: string; status: string; attempts: number; run_at: string; last_error: string | null }>;
    answers: Array<{ node_id: string; tree_version: number; answer_json: unknown; is_active: boolean; answered_at: string }>;
    guardians: Array<{ id: string; parent_id: string; name: string; phone: string; email: string; relationship: 'parent' | 'guardian'; is_primary: boolean }>;
    mentor_sessions: Array<{ id: string; mentor_name: string; topic: string; scheduled_at: string; status: string; notes: string | null }>;
    audits: Array<{ id: string; actor_id: string; actor_role: string; action: string; reason: string; diff_json: unknown; created_at: string }>;
    tail_audit_rows: Array<{ actor_id: string; actor_role: string; action: string; target_type: string; target_id: string; reason: string; diff_json: unknown; prev_hash: string; entry_hash: string; created_at: string }>;
  }[]>`
    SELECT
      s.id, s.public_code, s.student_name, s.student_phone, s.student_email,
      s.grade, s.enrollment_tier, s.payment_id, s.current_stage, s.stage_entered_at,
      s.automation_paused, s.reminder_count, s.tree_version_pinned, s.streak_days,
      s.streak_freezes, s.apk_clicked_at, s.app_installed_at, s.first_login_at,
      s.device_id, s.assigned_cro_id, c.name AS cro_name,
      p.id AS parent_id, p.name AS parent_name, p.phone AS parent_phone,
      p.email AS parent_email, p.timezone AS parent_timezone,
      COALESCE(sg.quiet_hours_override, p.quiet_hours_override) AS quiet_hours_override,
      COALESCE((SELECT json_agg(row_to_json(t)) FROM (SELECT id, from_stage, to_stage, trigger_source, actor_id, reason, occurred_at FROM stage_transitions WHERE student_id = s.id ORDER BY occurred_at DESC LIMIT 50) t), '[]'::json) AS transitions,
      COALESCE((SELECT json_agg(row_to_json(n)) FROM (SELECT id, recipient_role, channel, recipient_address, status, subject_or_preview, body, error_code, scheduled_for, sent_at, created_at FROM notification_attempts WHERE student_id = s.id ORDER BY created_at DESC LIMIT 100) n), '[]'::json) AS notifications,
      COALESCE((SELECT json_agg(row_to_json(e)) FROM (SELECT id, log_type, log_date::text AS log_date, status, payload, created_at FROM engagement_logs WHERE student_id = s.id ORDER BY log_date DESC, created_at DESC LIMIT 30) e), '[]'::json) AS engagement_logs,
      COALESCE((SELECT json_agg(row_to_json(na)) FROM (SELECT id, category, severity, summary, status, created_at, resolved_at FROM needs_attention WHERE student_id = s.id ORDER BY created_at DESC LIMIT 20) na), '[]'::json) AS attention_items,
      COALESCE((SELECT json_agg(row_to_json(oj)) FROM (SELECT id, job_type, expected_stage, recipient_role, status, attempts, run_at, last_error FROM outbox_jobs WHERE student_id = s.id ORDER BY run_at DESC LIMIT 30) oj), '[]'::json) AS outbox_jobs,
      COALESCE((SELECT json_agg(row_to_json(sa)) FROM (SELECT node_id, tree_version, answer_json, is_active, answered_at FROM student_answers WHERE student_id = s.id ORDER BY answered_at ASC) sa), '[]'::json) AS answers,
      COALESCE((SELECT json_agg(row_to_json(g)) FROM (SELECT sg2.id, p2.id AS parent_id, p2.name, p2.phone, p2.email, sg2.relationship, sg2.is_primary FROM student_guardians sg2 JOIN parents p2 ON p2.id = sg2.parent_id WHERE sg2.student_id = s.id ORDER BY sg2.is_primary DESC, sg2.created_at ASC LIMIT 5) g), '[]'::json) AS guardians,
      COALESCE((SELECT json_agg(row_to_json(ms)) FROM (SELECT id, mentor_name, topic, scheduled_at, status, notes FROM mentor_sessions WHERE student_id = s.id ORDER BY scheduled_at DESC LIMIT 15) ms), '[]'::json) AS mentor_sessions,
      COALESCE((SELECT json_agg(row_to_json(al)) FROM (SELECT id::text AS id, actor_id, actor_role, action, reason, diff_json, created_at FROM audit_logs WHERE target_id = ${studentId} ORDER BY id DESC LIMIT 30) al), '[]'::json) AS audits,
      COALESCE((SELECT json_agg(row_to_json(tal)) FROM (SELECT actor_id, actor_role, action, target_type, target_id, reason, diff_json, prev_hash, entry_hash, created_at FROM audit_logs ORDER BY id DESC LIMIT 51) tal), '[]'::json) AS tail_audit_rows
    FROM students s
    JOIN parents p ON p.id = s.parent_id
    LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.parent_id = p.id
    JOIN cros c ON c.id = s.assigned_cro_id
    WHERE s.id = ${studentId} AND s.archived_at IS NULL
    LIMIT 1;
  `;

  if (!bundle) {
    const err = new Error('Student not found');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (claims.role !== 'ADMIN' && !(claims.role === 'CRO' && claims.croId === bundle.assigned_cro_id)) {
    const err = new Error('Forbidden: student is outside your assigned CRO scope');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const pinnedTreeRow = await getActiveQuestionTree(sql, bundle.tree_version_pinned).catch(() => null);
  const nodeById = new Map(pinnedTreeRow?.tree.nodes.map((n) => [n.id, n]) ?? []);

  const envSecret = process.env.AUDIT_HMAC_SECRET;
  if ((!envSecret || envSecret.length < 16) && process.env.NODE_ENV === 'production') {
    throw new Error('AUDIT_HMAC_SECRET (16+ chars) must be set in production');
  }
  const auditSecret = envSecret && envSecret.length >= 16 ? envSecret : 'dev-seed-audit-hmac-secret-change-me';
  const tailRows = Array.isArray(bundle.tail_audit_rows) ? bundle.tail_audit_rows : [];
  const ascRows = tailRows.slice(0, 50).reverse();
  const chainIntegrity = verifyAuditChainSlice(
    ascRows.map((r) => ({
      actorId: r.actor_id,
      actorRole: r.actor_role,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
      diffJson: parseJsonColumn(r.diff_json),
      createdAtIso: toIso(r.created_at) ?? new Date().toISOString(),
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    })),
    auditSecret,
    tailRows.length <= 50
  );

  return {
    student: {
      id: bundle.id,
      publicCode: bundle.public_code,
      studentName: bundle.student_name,
      studentPhone: bundle.student_phone,
      studentEmail: bundle.student_email,
      grade: bundle.grade,
      enrollmentTier: bundle.enrollment_tier,
      paymentId: bundle.payment_id,
      currentStage: bundle.current_stage,
      stageEnteredAt: bundle.stage_entered_at.toISOString(),
      automationPaused: bundle.automation_paused,
      reminderCount: bundle.reminder_count,
      treeVersionPinned: bundle.tree_version_pinned,
      streakDays: bundle.streak_days,
      streakFreezes: bundle.streak_freezes,
      apkClickedAt: toIso(bundle.apk_clicked_at),
      appInstalledAt: toIso(bundle.app_installed_at),
      firstLoginAt: toIso(bundle.first_login_at),
      deviceId: bundle.device_id,
      assignedCroId: bundle.assigned_cro_id,
      croName: bundle.cro_name,
      parentName: bundle.parent_name,
      parentPhone: bundle.parent_phone,
      parentEmail: bundle.parent_email,
      parentTimezone: bundle.parent_timezone,
      parentQuietHoursOverride: bundle.quiet_hours_override
        ? parseJsonColumn<{ startHour?: number; endHour?: number }>(bundle.quiet_hours_override)
        : null,
    },
    transitions: (Array.isArray(bundle.transitions) ? bundle.transitions : []).map((t) => ({
      ...t,
      occurred_at: toIso(t.occurred_at) ?? '',
    })),
    notifications: (Array.isArray(bundle.notifications) ? bundle.notifications : []).map((n) => ({
      ...n,
      scheduled_for: toIso(n.scheduled_for) ?? '',
      sent_at: toIso(n.sent_at),
      created_at: toIso(n.created_at) ?? '',
    })),
    engagementLogs: (Array.isArray(bundle.engagement_logs) ? bundle.engagement_logs : []).map((l) => ({
      ...l,
      payload: parseJsonColumn(l.payload),
      created_at: toIso(l.created_at) ?? '',
    })),
    attentionItems: (Array.isArray(bundle.attention_items) ? bundle.attention_items : []).map((a) => ({
      ...a,
      created_at: toIso(a.created_at) ?? '',
      resolved_at: toIso(a.resolved_at),
    })),
    guardians: (Array.isArray(bundle.guardians) ? bundle.guardians : []).map((g) => ({
      id: g.id,
      parentId: g.parent_id,
      name: g.name,
      phone: g.phone,
      email: g.email,
      relationship: g.relationship,
      isPrimary: g.is_primary,
    })),
    mentorSessions: (Array.isArray(bundle.mentor_sessions) ? bundle.mentor_sessions : []).map((m) => ({
      id: m.id,
      mentorName: m.mentor_name,
      topic: m.topic,
      scheduledAt: toIso(m.scheduled_at) ?? '',
      status: m.status,
      notes: m.notes,
    })),
    outboxJobs: (Array.isArray(bundle.outbox_jobs) ? bundle.outbox_jobs : []).map((j) => ({
      ...j,
      run_at: toIso(j.run_at) ?? '',
    })),
    answers: (Array.isArray(bundle.answers) ? bundle.answers : []).map((a) => {
      const parsedAnswer = parseJsonColumn<{ value?: unknown; skipped?: boolean; customText?: string } | unknown>(a.answer_json);
      const rawVal = parsedAnswer && typeof parsedAnswer === 'object' && 'value' in parsedAnswer
        ? (parsedAnswer as { value?: unknown }).value
        : parsedAnswer;
      const isSkipped = Boolean(parsedAnswer && typeof parsedAnswer === 'object' && (parsedAnswer as { skipped?: boolean }).skipped);
      const customText = parsedAnswer && typeof parsedAnswer === 'object' && typeof (parsedAnswer as { customText?: unknown }).customText === 'string'
        ? (parsedAnswer as { customText: string }).customText
        : null;
      const node = nodeById.get(a.node_id);
      const optMatch = node?.options?.find((o) => o.value === rawVal);
      const answerLabel = isSkipped
        ? 'Skipped for later'
        : customText
        ? `Other: ${customText}`
        : optMatch
        ? optMatch.label
        : typeof rawVal === 'boolean'
        ? rawVal ? 'Yes' : 'No'
        : String(rawVal ?? '');
      return {
        nodeId: a.node_id,
        questionPrompt: node?.prompt ?? a.node_id,
        treeVersion: a.tree_version,
        answer: parsedAnswer,
        answerLabel,
        isActive: a.is_active,
        answeredAt: toIso(a.answered_at) ?? '',
      };
    }),
    audits: (Array.isArray(bundle.audits) ? bundle.audits : []).map((a) => ({
      ...a,
      diff_json: parseJsonColumn(a.diff_json),
      created_at: toIso(a.created_at) ?? '',
    })),
    auditChainValid: chainIntegrity.valid,
  };
}
