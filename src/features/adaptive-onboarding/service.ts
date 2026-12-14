import type { Sql } from 'postgres';
import { computeNextQuestionAndPrune, isValidAnswerValue, SKIP_ANSWER_SENTINEL } from '../../core/dag-rules';
import { type StudentStage } from '../../core/state-machine';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { getActiveConfig, getActiveQuestionTree } from '../../db/config-repo';
import { parseJsonColumn } from '../../db/json';
import { formatIstDateKey } from '../../lib/brand';
import type { VentureInitiativeDto } from '../engagement/initiatives';
import { transitionStudentStageAndEnqueue } from '../outbox/service';

export async function getStudentOnboardingState(sql: Sql, studentId: string) {
  const [bundle] = await sql<{
    offset_ms: string;
    id: string;
    public_code: string;
    student_name: string;
    current_stage: StudentStage;
    tree_version_pinned: number;
    config_version_pinned: number | null;
    buyer_role: 'parent' | 'teen';
    streak_days: number;
    streak_freezes: number;
    created_at: Date;
    parent_name: string;
    parent_code: string | null;
    parent_phone: string;
    parent_email: string;
    parent_timezone: string;
    cro_name: string;
    cro_code: string | null;
    answers: Array<{ node_id: string; answer_json: { value: unknown } | string }>;
    logs: Array<{ id: string; log_type: string; log_date: string; status: string; payload: unknown }>;
    mentor_sessions: Array<{
      id: string;
      mentor_name: string;
      topic: string;
      scheduled_at: string;
      status: string;
      notes: string | null;
      meet_url: string | null;
      assigned_by: string | null;
      reschedule_reason: string | null;
      feedback_issue: string | null;
      broken_link_reported_at: string | null;
    }>;
    initiatives: Array<{
      id: string;
      title: string;
      summary: string;
      current_phase: 'discovery' | 'prototype' | 'launch' | 'growth';
      status: 'active' | 'completed' | 'stopped';
      stopped_reason: string | null;
      completed_at: string | null;
      mentor_feedback: string | null;
      achievements_json: unknown;
      tasks: Array<{ id: string; phase: string; title: string; status: string; due_label: string | null }>;
      comments: Array<{ id: string; author_name: string; author_role: string; body: string; created_at: string }>;
    }>;
    pending_parent_change: {
      id: string;
      proposed_parent_name: string;
      proposed_parent_email: string;
      status: string;
      created_at: string;
    } | null;
  }[]>`
    SELECT
      COALESCE((SELECT offset_ms::text FROM sim_clock WHERE id = 1 LIMIT 1), '0') AS offset_ms,
      s.id, s.public_code, s.student_name, s.current_stage, s.tree_version_pinned,
      s.config_version_pinned, s.buyer_role, s.streak_days, s.streak_freezes, s.created_at,
      p.name AS parent_name, p.parent_code, p.phone AS parent_phone, p.email AS parent_email,
      p.timezone AS parent_timezone, c.name AS cro_name, c.cro_code,
      COALESCE((
        SELECT json_agg(row_to_json(a))
        FROM (SELECT node_id, answer_json FROM student_answers WHERE student_id = s.id AND tree_version = s.tree_version_pinned AND is_active = true) a
      ), '[]'::json) AS answers,
      COALESCE((
        SELECT json_agg(row_to_json(el))
        FROM (SELECT id, log_type, log_date::text AS log_date, status, payload FROM engagement_logs WHERE student_id = s.id ORDER BY log_date DESC, created_at DESC LIMIT 30) el
      ), '[]'::json) AS logs,
      COALESCE((
        SELECT json_agg(row_to_json(ms))
        FROM (SELECT id, mentor_name, topic, scheduled_at, status, notes, meet_url, assigned_by, reschedule_reason, feedback_issue, broken_link_reported_at FROM mentor_sessions WHERE student_id = s.id ORDER BY scheduled_at DESC LIMIT 15) ms
      ), '[]'::json) AS mentor_sessions,
      COALESCE((
        SELECT json_agg(json_build_object(
          'id', bi.id,
          'title', bi.title,
          'summary', bi.summary,
          'current_phase', bi.current_phase,
          'status', bi.status,
          'stopped_reason', bi.stopped_reason,
          'completed_at', bi.completed_at,
          'mentor_feedback', bi.mentor_feedback,
          'achievements_json', bi.achievements_json,
          'tasks', COALESCE((SELECT json_agg(json_build_object('id', t.id, 'phase', t.phase, 'title', t.title, 'status', t.status, 'due_label', t.due_label) ORDER BY t.created_at ASC) FROM initiative_tasks t WHERE t.initiative_id = bi.id), '[]'::json),
          'comments', COALESCE((SELECT json_agg(json_build_object('id', ic.id, 'author_name', ic.author_name, 'author_role', ic.author_role, 'body', ic.body, 'created_at', ic.created_at) ORDER BY ic.created_at ASC) FROM initiative_comments ic WHERE ic.initiative_id = bi.id), '[]'::json)
        ) ORDER BY (bi.status = 'active') DESC, bi.updated_at DESC, bi.created_at DESC)
        FROM business_initiatives bi WHERE bi.student_id = s.id
      ), '[]'::json) AS initiatives,
      (
        SELECT json_build_object('id', pcr.id, 'proposed_parent_name', pcr.proposed_parent_name, 'proposed_parent_email', pcr.proposed_parent_email, 'status', pcr.status, 'created_at', pcr.created_at)
        FROM parent_change_requests pcr
        WHERE pcr.student_id = s.id AND pcr.status = 'pending'
        ORDER BY pcr.created_at DESC LIMIT 1
      ) AS pending_parent_change
    FROM students s
    JOIN parents p ON p.id = s.parent_id
    JOIN cros c ON c.id = s.assigned_cro_id
    WHERE s.id = ${studentId} AND s.archived_at IS NULL
    LIMIT 1;
  `;

  if (!bundle) {
    const err = new Error('Student not found');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const now = new Date(Date.now() + Number(bundle.offset_ms || '0'));
  const configRow = await getActiveConfig(sql, bundle.config_version_pinned);
  const treeRow = await getActiveQuestionTree(sql, bundle.tree_version_pinned);
  const answerRows = Array.isArray(bundle.answers) ? bundle.answers : [];
  const logs = Array.isArray(bundle.logs) ? bundle.logs : [];
  const mentorSessions = Array.isArray(bundle.mentor_sessions) ? bundle.mentor_sessions : [];
  const rawInits = Array.isArray(bundle.initiatives) ? bundle.initiatives.slice(0, 25) : [];
  const initiatives: VentureInitiativeDto[] = rawInits.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    currentPhase: r.current_phase,
    status: r.status ?? 'active',
    stoppedReason: r.stopped_reason ?? null,
    completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
    mentorFeedback: r.mentor_feedback ?? null,
    achievements: Array.isArray(r.achievements_json) ? (r.achievements_json as string[]) : [],
    tasks: Array.isArray(r.tasks)
      ? r.tasks.map((t) => ({ id: t.id, phase: t.phase, title: t.title, status: t.status, dueLabel: t.due_label }))
      : [],
    comments: Array.isArray(r.comments)
      ? r.comments.map((c) => ({
          id: c.id,
          authorName: c.author_name,
          authorRole: c.author_role,
          body: c.body,
          createdAt: new Date(c.created_at).toISOString(),
        }))
      : [],
  }));
  const initiative = initiatives.find((i) => i.status === 'active') ?? initiatives[0] ?? null;
  const pendingParentChange = bundle.pending_parent_change;
  const student = bundle;

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const answersMap: Record<string, unknown> = {};
  for (const row of answerRows) {
    if (FORBIDDEN_KEYS.has(row.node_id)) continue;
    const parsed = parseJsonColumn<{ value: unknown }>(row.answer_json);
    answersMap[row.node_id] = parsed.value;
  }

  const dag = computeNextQuestionAndPrune(treeRow.tree, answersMap);
  const todayDateKey = formatIstDateKey(now, student.parent_timezone);
  const yesterdayDateKey = formatIstDateKey(new Date(now.getTime() - 86_400_000), student.parent_timezone);
  const joinDateKey = formatIstDateKey(student.created_at, student.parent_timezone);

  const parsedLogs = logs.map((l) => ({ ...l, payload: parseJsonColumn(l.payload) }));
  const todayStudyLog = parsedLogs.find(
    (l) => l.log_type === 'study_health' && l.log_date === todayDateKey
  );
  const yesterdayStudyLog = parsedLogs.find(
    (l) => l.log_type === 'study_health' && l.log_date === yesterdayDateKey && l.status === 'submitted'
  );

  const alerts: Array<{ id: string; kind: 'log' | 'session' | 'approval' | 'nudge'; title: string; detail: string; href: string }> = [];
  if (!todayStudyLog && (student.current_stage === 'ADAPTIVE_ONBOARDED' || student.current_stage === 'ACTIVE_ENGAGED')) {
    alerts.push({
      id: 'alert_today_log',
      kind: 'log',
      title: 'Today’s study & movement check-in is open',
      detail: 'Log a quick focus block before 8:00 PM IST to keep your streak going.',
      href: '#daily-log',
    });
  }
  const upcomingSess = mentorSessions.find(
    (m) =>
      (m.status === 'scheduled' || m.status === 'rescheduled') &&
      new Date(m.scheduled_at).getTime() >= now.getTime() - 3600_000
  );
  if (upcomingSess) {
    alerts.push({
      id: `alert_sess_${upcomingSess.id}`,
      kind: 'session',
      title: `Upcoming 1:1: ${upcomingSess.topic}`,
      detail: `With ${upcomingSess.mentor_name}. Join button unlocks 10 minutes before start.`,
      href: '#mentor-sessions',
    });
  }
  if (!initiatives.some((i) => i.status === 'active')) {
    alerts.push({
      id: 'alert_start_venture',
      kind: 'nudge',
      title: 'Start your first real-world project',
      detail: 'Kick off a venture idea and track milestones, tasks, and mentor feedback (up to 5 live).',
      href: '#business-venture',
    });
  }
  if (pendingParentChange) {
    alerts.push({
      id: `alert_parent_${pendingParentChange.id}`,
      kind: 'approval',
      title: 'Parent change request pending advisor approval',
      detail: `Requested switch to ${pendingParentChange.proposed_parent_name}.`,
      href: '#profile',
    });
  }

  return {
    virtualNowIso: now.toISOString(),
    student: {
      id: student.id,
      publicCode: student.public_code,
      studentName: student.student_name,
      currentStage: student.current_stage,
      treeVersionPinned: student.tree_version_pinned,
      buyerRole: student.buyer_role,
      streakDays: student.streak_days,
      streakFreezes: student.streak_freezes,
      joinDateKey,
      todayDateKey,
      yesterdayDateKey,
      todayStatus: todayStudyLog?.status ?? 'pending',
      freezeActiveToday: todayStudyLog?.status === 'streak_frozen',
      croName: student.cro_name,
      croCode: student.cro_code,
    },
    linkedParent: {
      name: student.parent_name,
      parentCode: student.parent_code,
      phone: student.parent_phone,
      email: student.parent_email,
      pendingChange: pendingParentChange
        ? {
            id: pendingParentChange.id,
            proposedParentName: pendingParentChange.proposed_parent_name,
            proposedParentEmail: pendingParentChange.proposed_parent_email,
            status: pendingParentChange.status,
          }
        : null,
    },
    yesterdayStudyLog: yesterdayStudyLog
      ? (yesterdayStudyLog.payload as { studyMinutes?: number; healthActivity?: string; subjects?: string; reflectionNote?: string })
      : null,
    answers: answersMap,
    dag,
    engagementLogs: parsedLogs,
    mentorSessions: mentorSessions.map((m) => ({
      id: m.id,
      mentorName: m.mentor_name,
      topic: m.topic,
      scheduledAt: new Date(m.scheduled_at).toISOString(),
      status: m.status,
      notes: m.notes,
      meetUrl: m.meet_url,
      assignedBy: m.assigned_by ?? 'mentor',
      rescheduleReason: m.reschedule_reason,
      feedbackIssue: m.feedback_issue,
      brokenLinkReportedAt: m.broken_link_reported_at ? new Date(m.broken_link_reported_at).toISOString() : null,
    })),
    initiatives,
    businessInitiative: initiative,
    alerts,
    plaqueNotice: configRow.config.plaqueNotice ?? null,
    resources: (configRow.config.resources ?? []).filter(
      (r) => r.audience === 'student' || r.audience === 'both'
    ),
    visibilityContract: {
      sharedWithParentAndCro: [
        'Onboarding completion milestones',
        'Missed 1:1 mentor sessions',
        'Repeated study/health log misses (after student-only Day 1 nudge)',
      ],
      privateToYou: [
        'Personal 90-day vision & reflection notes',
        'Individual study block scratchpads',
      ],
    },
  };
}

export async function submitStudentAnswer(
  sql: Sql,
  studentId: string,
  nodeId: string,
  value: unknown,
  actorId: string,
  actorRole: 'STUDENT' | 'ADMIN' = 'STUDENT'
) {
  const clock = await getDbVirtualClock(sql);
  const now = clock.now();
  let prunedNodeIds: string[] = [];
  let completedNow = false;
  let finalStage: StudentStage = 'FIRST_LOGIN_DONE';
  let finalAnswers: Record<string, unknown> = {};
  let finalDag!: ReturnType<typeof computeNextQuestionAndPrune>;

  await sql.begin(async (tx) => {
    const [student] = await tx<{
      id: string;
      current_stage: StudentStage;
      tree_version_pinned: number;
    }[]>`
      SELECT id, current_stage, tree_version_pinned
      FROM students
      WHERE id = ${studentId} AND archived_at IS NULL
      FOR UPDATE;
    `;
    if (!student) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    if (
      student.current_stage !== 'APP_INSTALLED' &&
      student.current_stage !== 'FIRST_LOGIN_DONE' &&
      student.current_stage !== 'ADAPTIVE_ONBOARDED' &&
      student.current_stage !== 'ACTIVE_ENGAGED'
    ) {
      const err = new Error(`Student stage ${student.current_stage} has not unlocked adaptive onboarding`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    const treeRow = await getActiveQuestionTree(tx, student.tree_version_pinned);
    const targetNode = treeRow.tree.nodes.find((n) => n.id === nodeId);
    if (!targetNode) {
      const err = new Error(`Invalid question node: ${nodeId}`);
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    // Read current active answers BEFORE mutating to verify target node is actually reachable/visible
    const priorRows = await tx<{ node_id: string; answer_json: { value: unknown } | string }[]>`
      SELECT node_id, answer_json
      FROM student_answers
      WHERE student_id = ${studentId}
        AND tree_version = ${student.tree_version_pinned}
        AND is_active = true;
    `;
    const priorAnswers: Record<string, unknown> = Object.create(null);
    for (const r of priorRows) {
      priorAnswers[r.node_id] = parseJsonColumn<{ value: unknown }>(r.answer_json).value;
    }
    const priorDag = computeNextQuestionAndPrune(treeRow.tree, priorAnswers);
    const isReachableOnPath =
      priorDag.visiblePath.some((n) => n.id === nodeId) || priorDag.nextNode?.id === nodeId;
    if (!isReachableOnPath) {
      const err = new Error(`Question node '${nodeId}' is not currently reachable in the adaptive path`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (!isValidAnswerValue(targetNode, value)) {
      const msg =
        value === SKIP_ANSWER_SENTINEL
          ? 'This question cannot be skipped'
          : targetNode.type === 'short_text'
            ? `Please enter between ${targetNode.minLength ?? 1} and ${targetNode.maxLength ?? 240} characters`
            : 'Invalid answer option selected for this question';
      const err = new Error(msg);
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    // Supersede any prior active answer for this node cleanly (never hard delete!)
    await tx`
      UPDATE student_answers
      SET is_active = false, superseded_at = ${now}
      WHERE student_id = ${studentId}
        AND tree_version = ${student.tree_version_pinned}
        AND node_id = ${nodeId}
        AND is_active = true;
    `;

    await tx`
      INSERT INTO student_answers (student_id, tree_version, node_id, answer_json, is_active, answered_at)
      VALUES (${studentId}, ${student.tree_version_pinned}, ${nodeId}, ${tx.json({ value } as never)}, true, ${now});
    `;

    // Build updated answer map in-memory to avoid a redundant DB SELECT inside transaction
    const answersMap: Record<string, unknown> = { ...priorAnswers, [nodeId]: value };

    const dag = computeNextQuestionAndPrune(treeRow.tree, answersMap);
    prunedNodeIds = dag.invalidatedNodeIds;
    finalAnswers = answersMap;
    finalDag = dag;
    finalStage = student.current_stage;

    // Mark invalidated downstream answers (e.g. exam_prep flipped true -> false) as superseded
    if (dag.invalidatedNodeIds.length > 0) {
      await tx`
        UPDATE student_answers
        SET is_active = false, superseded_at = ${now}
        WHERE student_id = ${studentId}
          AND tree_version = ${student.tree_version_pinned}
          AND node_id = ANY(${dag.invalidatedNodeIds}::text[])
          AND is_active = true;
      `;
    }

    await appendAuditLog(tx, {
      actorId,
      actorRole,
      action: 'ADAPTIVE_ANSWER_SAVED',
      targetType: 'student',
      targetId: studentId,
      reason: `Submitted answer for node '${nodeId}'`,
      diffJson: {
        nodeId,
        treeVersion: student.tree_version_pinned,
        prunedNodeIds: dag.invalidatedNodeIds,
      },
      createdAt: now,
    });

    if (dag.isComplete && (student.current_stage === 'FIRST_LOGIN_DONE' || student.current_stage === 'APP_INSTALLED')) {
      if (student.current_stage === 'APP_INSTALLED') {
        await tx`
          UPDATE students
          SET first_login_at = COALESCE(first_login_at, ${now})
          WHERE id = ${studentId};
        `;
        await transitionStudentStageAndEnqueue(tx, {
          studentId,
          fromStage: 'APP_INSTALLED',
          toStage: 'FIRST_LOGIN_DONE',
          triggerSource: 'adaptive_onboarding',
          actorId,
          reason: 'Confirmed login during Stage 5 onboarding',
          now,
          cancelPriorQueuedJobs: true,
          resetReminderCount: true,
          clearPaused: true,
        });
      }
      await transitionStudentStageAndEnqueue(tx, {
        studentId,
        fromStage: 'FIRST_LOGIN_DONE',
        toStage: 'ADAPTIVE_ONBOARDED',
        triggerSource: 'adaptive_onboarding',
        actorId,
        reason: 'Completed adaptive onboarding DAG cleanly',
        now,
      });
      await transitionStudentStageAndEnqueue(tx, {
        studentId,
        fromStage: 'ADAPTIVE_ONBOARDED',
        toStage: 'ACTIVE_ENGAGED',
        triggerSource: 'adaptive_onboarding',
        actorId,
        reason: 'Student entered active ongoing engagement (Stage 6)',
        now,
      });

      completedNow = true;
      finalStage = 'ACTIVE_ENGAGED';
      await appendAuditLog(tx, {
        actorId,
        actorRole,
        action: 'ADAPTIVE_ONBOARDING_COMPLETED',
        targetType: 'student',
        targetId: studentId,
        reason: 'Completed deterministic Stage 5 onboarding tree',
        diffJson: { treeVersion: student.tree_version_pinned, pruned: dag.invalidatedNodeIds },
        createdAt: now,
      });
    }
  });

  return {
    student: { currentStage: finalStage },
    answers: finalAnswers,
    dag: finalDag,
    prunedNodeIds,
    completedNow,
  };
}
