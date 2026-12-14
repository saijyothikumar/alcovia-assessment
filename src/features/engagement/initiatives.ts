import type { Sql } from 'postgres';
import { computeResumeRunAt, resolveQuietHours } from '@/core/quiet-hours';
import type { SessionClaims } from '@/core/security';
import { SAFE_PROSE_WHITELIST } from '@/core/validators';
import { appendAuditLog } from '@/db/audit';
import { getActiveConfig } from '@/db/config-repo';
import { drainOutboxBatch } from '@/features/outbox/service';

export const MAX_LIVE_VENTURES = 5;

export interface VentureTaskDto {
  id: string;
  phase: string;
  title: string;
  status: string;
  dueLabel: string | null;
}

export interface VentureCommentDto {
  id: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface VentureInitiativeDto {
  id: string;
  title: string;
  summary: string;
  currentPhase: 'discovery' | 'prototype' | 'launch' | 'growth';
  status: 'active' | 'completed' | 'stopped';
  stoppedReason: string | null;
  completedAt: string | null;
  mentorFeedback: string | null;
  achievements: string[];
  tasks: VentureTaskDto[];
  comments: VentureCommentDto[];
}

export async function listStudentInitiatives(
  sql: Sql,
  studentId: string
): Promise<VentureInitiativeDto[]> {
  const rows = await sql<{
    id: string;
    title: string;
    summary: string;
    current_phase: 'discovery' | 'prototype' | 'launch' | 'growth';
    status: 'active' | 'completed' | 'stopped';
    stopped_reason: string | null;
    completed_at: Date | null;
    mentor_feedback: string | null;
    achievements_json: unknown;
  }[]>`
    SELECT id, title, summary, current_phase, status, stopped_reason, completed_at, mentor_feedback, achievements_json
    FROM business_initiatives
    WHERE student_id = ${studentId}
    ORDER BY (status = 'active') DESC, updated_at DESC, created_at DESC
    LIMIT 25;
  `;

  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const taskRows = await sql<{
    id: string;
    initiative_id: string;
    phase: string;
    title: string;
    status: string;
    due_label: string | null;
  }[]>`
    SELECT id, initiative_id, phase, title, status, due_label
    FROM initiative_tasks
    WHERE initiative_id IN ${sql(ids)}
    ORDER BY created_at ASC;
  `;

  const commentRows = await sql<{
    id: string;
    initiative_id: string;
    author_name: string;
    author_role: string;
    body: string;
    created_at: Date;
  }[]>`
    SELECT id, initiative_id, author_name, author_role, body, created_at
    FROM initiative_comments
    WHERE initiative_id IN ${sql(ids)}
    ORDER BY created_at ASC;
  `;

  const tasksByInit = new Map<string, VentureTaskDto[]>();
  for (const t of taskRows) {
    const arr = tasksByInit.get(t.initiative_id) ?? [];
    arr.push({
      id: t.id,
      phase: t.phase,
      title: t.title,
      status: t.status,
      dueLabel: t.due_label,
    });
    tasksByInit.set(t.initiative_id, arr);
  }

  const commentsByInit = new Map<string, VentureCommentDto[]>();
  for (const c of commentRows) {
    const arr = commentsByInit.get(c.initiative_id) ?? [];
    arr.push({
      id: c.id,
      authorName: c.author_name,
      authorRole: c.author_role,
      body: c.body,
      createdAt: c.created_at instanceof Date ? c.created_at.toISOString() : String(c.created_at),
    });
    commentsByInit.set(c.initiative_id, arr);
  }

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    currentPhase: r.current_phase,
    status: r.status ?? 'active',
    stoppedReason: r.stopped_reason ?? null,
    completedAt: r.completed_at instanceof Date ? r.completed_at.toISOString() : null,
    mentorFeedback: r.mentor_feedback ?? null,
    achievements: Array.isArray(r.achievements_json) ? (r.achievements_json as string[]) : [],
    tasks: tasksByInit.get(r.id) ?? [],
    comments: commentsByInit.get(r.id) ?? [],
  }));
}

export type VentureMutationInput =
  | {
      mode: 'create_initiative';
      title: string;
      summary: string;
      currentPhase: 'discovery' | 'prototype' | 'launch' | 'growth';
    }
  | {
      mode: 'update_initiative';
      initiativeId?: string;
      title: string;
      summary: string;
      currentPhase: 'discovery' | 'prototype' | 'launch' | 'growth';
      achievement?: string;
      mentorFeedback?: string;
    }
  | {
      mode: 'set_status';
      initiativeId: string;
      status: 'active' | 'completed' | 'stopped';
      stoppedReason?: string;
    }
  | {
      mode: 'add_task';
      initiativeId?: string;
      phase: 'discovery' | 'prototype' | 'launch' | 'growth';
      title: string;
      dueLabel?: string;
    }
  | {
      mode: 'toggle_task';
      initiativeId?: string;
      taskId: string;
      status: 'todo' | 'in_progress' | 'done';
    }
  | {
      mode: 'add_comment';
      initiativeId: string;
      body: string;
    };

export async function mutateStudentInitiative(
  sql: Sql,
  claims: SessionClaims,
  targetStudentId: string,
  input: VentureMutationInput,
  now: Date
) {
  const configRow = await getActiveConfig(sql);
  const config = configRow.config;
  let shouldDrainOutbox = false;

  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`venture:${targetStudentId}`}));`;

    const [studentRow] = await tx<{
      id: string;
      student_name: string;
      current_stage: string;
      parent_timezone: string;
      quiet_hours_override: Record<string, unknown> | null;
      assigned_cro_id: string;
    }[]>`
      SELECT s.id, s.student_name, s.current_stage, p.timezone AS parent_timezone,
             p.quiet_hours_override, s.assigned_cro_id
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      WHERE s.id = ${targetStudentId} AND s.archived_at IS NULL
      FOR UPDATE OF s;
    `;
    if (!studentRow) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (claims.role === 'CRO' && claims.croId !== studentRow.assigned_cro_id) {
      const err = new Error('Forbidden: student outside CRO portfolio');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }

    const resolveTargetInitId = async (explicitId?: string): Promise<{ id: string; title: string; status: string; achievements_json: unknown } | null> => {
      if (explicitId) {
        const [found] = await tx<{ id: string; title: string; status: string; achievements_json: unknown }[]>`
          SELECT id, title, status, achievements_json
          FROM business_initiatives
          WHERE id = ${explicitId} AND student_id = ${targetStudentId}
          FOR UPDATE;
        `;
        if (!found) {
          const err = new Error('Venture project not found');
          (err as Error & { statusCode?: number }).statusCode = 404;
          throw err;
        }
        return found;
      }
      const [first] = await tx<{ id: string; title: string; status: string; achievements_json: unknown }[]>`
        SELECT id, title, status, achievements_json
        FROM business_initiatives
        WHERE student_id = ${targetStudentId}
        ORDER BY (status = 'active') DESC, updated_at DESC
        LIMIT 1
        FOR UPDATE;
      `;
      return first ?? null;
    };

    const assertUnderLiveCap = async () => {
      const [cnt] = await tx<{ count: string }[]>`
        SELECT COUNT(*)::text AS count
        FROM business_initiatives
        WHERE student_id = ${targetStudentId} AND status = 'active';
      `;
      if (Number(cnt?.count ?? '0') >= MAX_LIVE_VENTURES) {
        const err = new Error(
          `You can have at most ${MAX_LIVE_VENTURES} live active projects. Complete or stop an existing project before adding another.`
        );
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }
    };

    if (input.mode === 'create_initiative') {
      if (!SAFE_PROSE_WHITELIST.test(input.title) || !SAFE_PROSE_WHITELIST.test(input.summary)) {
        const err = new Error("Only letters, numbers, and standard punctuation (. , () ' ! ? / -) allowed");
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }
      await assertUnderLiveCap();
      await tx`
        INSERT INTO business_initiatives (
          student_id, title, summary, current_phase, status, achievements_json, created_at, updated_at
        )
        VALUES (
          ${targetStudentId}, ${input.title}, ${input.summary}, ${input.currentPhase}, 'active',
          '[]'::jsonb, ${now}, ${now}
        );
      `;
    } else if (input.mode === 'update_initiative') {
      const existing = await resolveTargetInitId(input.initiativeId);
      const currentAch = Array.isArray(existing?.achievements_json)
        ? (existing.achievements_json as string[])
        : [];
      const nextAch = input.achievement
        ? [...currentAch.slice(-11), input.achievement]
        : currentAch;
      const canEditFeedback = claims.role === 'CRO' || claims.role === 'ADMIN';

      if (!existing) {
        await assertUnderLiveCap();
        await tx`
          INSERT INTO business_initiatives (
            student_id, title, summary, current_phase, status, mentor_feedback, achievements_json, created_at, updated_at
          )
          VALUES (
            ${targetStudentId}, ${input.title}, ${input.summary}, ${input.currentPhase}, 'active',
            ${canEditFeedback ? (input.mentorFeedback ?? null) : null},
            ${tx.json(nextAch as never)}, ${now}, ${now}
          );
        `;
      } else {
        await tx`
          UPDATE business_initiatives
          SET title = ${input.title},
              summary = ${input.summary},
              current_phase = ${input.currentPhase},
              achievements_json = ${tx.json(nextAch as never)},
              mentor_feedback = ${canEditFeedback && input.mentorFeedback !== undefined ? input.mentorFeedback : sql`mentor_feedback`},
              updated_at = ${now}
          WHERE id = ${existing.id};
        `;
      }
    } else if (input.mode === 'set_status') {
      const existing = await resolveTargetInitId(input.initiativeId);
      if (!existing) throw new Error('Project not found');
      if (input.status === 'active' && existing.status !== 'active') {
        await assertUnderLiveCap();
      }
      if (input.stoppedReason && !SAFE_PROSE_WHITELIST.test(input.stoppedReason)) {
        const err = new Error('Stopped reason contains unsupported characters');
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }

      const completedAt = input.status === 'active' ? null : now;
      await tx`
        UPDATE business_initiatives
        SET status = ${input.status},
            stopped_reason = ${input.status === 'stopped' ? (input.stoppedReason ?? 'Paused or wrapped up by builder') : null},
            completed_at = ${completedAt},
            updated_at = ${now}
        WHERE id = ${existing.id};
      `;

      // Notify Parent + CRO whenever a student marks a project completed or stopped
      if (input.status === 'completed' || input.status === 'stopped') {
        const effectivePolicy = resolveQuietHours(
          (studentRow.quiet_hours_override as { startHour?: number; endHour?: number } | null) ?? null,
          config.quietHours,
          studentRow.parent_timezone
        );
        const scheduledAt = computeResumeRunAt(now, now, effectivePolicy);
        const verb = input.status === 'completed' ? 'marked completed' : 'stopped';
        const reasonSuffix =
          input.status === 'stopped' && input.stoppedReason ? ` Reason: ${input.stoppedReason}.` : '';
        const summaryMsg = `${studentRow.student_name} ${verb} their venture "${existing.title}".${reasonSuffix}`;

        for (const recipient of ['PARENT', 'CRO'] as const) {
          const chain = recipient === 'CRO' ? ['cro_inbox'] : config.channelFallbackChain;
          await tx`
            INSERT INTO outbox_jobs (
              student_id, job_type, expected_stage, channel_fallback_chain,
              channel_attempt_index, recipient_role, payload, status, attempts,
              max_attempts, run_at, created_at, dedup_key
            )
            VALUES (
              ${targetStudentId}, 'STAGE6_VENTURE_UPDATE', ${studentRow.current_stage},
              ${tx.json(chain as never)}, 0, ${recipient},
              ${tx.json({ nudgeText: summaryMsg, initiativeId: existing.id, status: input.status, ...(recipient === 'CRO' ? { bypassQuietHours: true } : {}) } as never)},
              'queued', 0, 3, ${recipient === 'CRO' ? now : scheduledAt}, ${now},
              ${`venture_${input.status}_${existing.id}_${recipient}_${now.getTime()}`}
            );
          `;
        }
        shouldDrainOutbox = true;
      }
    } else if (input.mode === 'add_task') {
      let existing = await resolveTargetInitId(input.initiativeId);
      if (!existing) {
        await assertUnderLiveCap();
        const [created] = await tx<{ id: string; title: string; status: string; achievements_json: unknown }[]>`
          INSERT INTO business_initiatives (student_id, title, summary, current_phase, status, created_at, updated_at)
          VALUES (${targetStudentId}, 'My Student Venture', 'Testing an original real-world idea.', 'discovery', 'active', ${now}, ${now})
          RETURNING id, title, status, achievements_json;
        `;
        existing = created!;
      }
      await tx`
        INSERT INTO initiative_tasks (initiative_id, phase, title, status, due_label, created_at)
        VALUES (${existing.id}, ${input.phase}, ${input.title}, 'todo', ${input.dueLabel ?? null}, ${now});
      `;
    } else if (input.mode === 'toggle_task') {
      const existing = await resolveTargetInitId(input.initiativeId);
      if (!existing) throw new Error('Venture project not found');
      await tx`
        UPDATE initiative_tasks
        SET status = ${input.status}
        WHERE id = ${input.taskId} AND initiative_id = ${existing.id};
      `;
    } else if (input.mode === 'add_comment') {
      const existing = await resolveTargetInitId(input.initiativeId);
      if (!existing) throw new Error('Venture project not found');
      await tx`
        INSERT INTO initiative_comments (initiative_id, author_user_id, author_name, author_role, body, created_at)
        VALUES (${existing.id}, ${claims.sub}, ${claims.name}, ${claims.role}, ${input.body}, ${now});
      `;
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: `BUSINESS_${input.mode.toUpperCase()}`,
      targetType: 'student',
      targetId: targetStudentId,
      reason: `Updated student venture tracker (${input.mode})`,
      diffJson: { mode: input.mode },
      createdAt: now,
    });
  });

  if (shouldDrainOutbox) {
    await drainOutboxBatch(sql, now, 'venture_status_inline');
  }

  const initiatives = await listStudentInitiatives(sql, targetStudentId);
  return {
    initiatives,
    businessInitiative: initiatives.find((i) => i.status === 'active') ?? initiatives[0] ?? null,
  };
}
