import crypto from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { isValidPublicStudentCode } from '../../core/public-code';
import { type SessionClaims } from '../../core/security';
import { formatDateTime12h, getStageMeta, ORG_NAME } from '../../lib/brand';
import { runGeneralAssistantFallback, tryExternalLlm, type AssistantRole } from './llm-client';

export interface CopilotTurnContext {
  sql: Sql;
  claims: SessionClaims;
  prompt: string;
  lower: string;
  now: Date;
  allowLlmPolish: boolean;
  ontology: { refusalPolicy?: Record<string, string> };
  isNav: boolean;
  isAbout: boolean;
  containsForbidden: (textLower: string, role: AssistantRole) => boolean;
}

const ParentNavArgsSchema = z.object({ path: z.enum(['/parent', '/parent#consistency', '/parent#guardians']) }).strict();
const AdminNavArgsSchema = z.object({ path: z.enum(['/', '/config', '/app', '/parent', '/sandbox', '/lab']) }).strict();
const CroNavArgsSchema = z.object({ path: z.enum(['/']) }).strict();
const StageFilterArgsSchema = z.object({ stage: z.string().min(2).max(40).optional() }).strict();
const GrantTrialDraftSchema = z
  .object({
    studentName: z.string().trim().min(2).max(80),
    parentPhone: z.string().trim().regex(/^\+[1-9]\d{9,14}$/),
    parentEmail: z.string().trim().email().max(120),
    idempotencyKey: z.string().min(8).max(80),
  })
  .strict();

const ADMIN_ROUTE_MATCHERS: Array<{ re: RegExp; path: z.infer<typeof AdminNavArgsSchema>['path']; reply: string; label: string }> = [
  { re: /\b(config|rule|tree|flowchart|template|notice|resource|preview|analytics)\b/i, path: '/config', reply: 'Opening Rules, Notices & Live Preview, Question Flowchart, and Templates.', label: 'Open Rules & Tree' },
  { re: /\bsandbox\b/i, path: '/sandbox', reply: 'Opening Demo Sandboxes for outbox messages, fault injection, and webhooks.', label: 'Open Demo Sandboxes' },
  { re: /\blab\b/i, path: '/lab', reply: 'Opening the Experimental Features Lab.', label: 'Open Experimental Lab' },
  { re: /\bparent\b/i, path: '/parent', reply: 'Opening the Parent Family Portal preview.', label: 'Open Parent Portal' },
  { re: /\bstudent\b.*\b(app|portal)\b|\b1:1\b/i, path: '/app', reply: 'Opening the Student Portal preview.', label: 'Open Student Portal' },
];

export async function handleParentCopilotTurn(ctx: CopilotTurnContext) {
  const { sql, claims, prompt, lower, allowLlmPolish, ontology, isNav, isAbout, containsForbidden } = ctx;

  if (isNav) {
    if (/\b(guardian|parent|family|contact|phone|add)\b/i.test(lower)) {
      const nav = ParentNavArgsSchema.parse({ path: '/parent#guardians' });
      return { reply: 'Opening the Parents & Guardians section so you can manage linked contacts (up to 5 per student).', toolExecuted: 'navigate_parent_section', navigationPath: nav.path, navigationLabel: 'Go to Guardians', provider: 'system1' as const };
    }
    if (/\b(graph|chart|consistency|progress|streak|session|mentor)\b/i.test(lower)) {
      const nav = ParentNavArgsSchema.parse({ path: '/parent#consistency' });
      return { reply: 'Jumping to your child’s consistency graph and upcoming mentor sessions.', toolExecuted: 'navigate_parent_section', navigationPath: nav.path, navigationLabel: 'Go to Consistency Graph', provider: 'system1' as const };
    }
    const nav = ParentNavArgsSchema.parse({ path: '/parent' });
    return { reply: 'Returning to your Family Portal overview.', toolExecuted: 'navigate_parent_section', navigationPath: nav.path, navigationLabel: 'Open Family Overview', provider: 'system1' as const };
  }

  if (isAbout) {
    return {
      reply: `Welcome to the ${ORG_NAME} Family Portal. Switch seamlessly between linked children, review daily check-in consistency charts and upcoming 1:1 mentor sessions, adjust quiet hours, and add authorized parents or guardians.`,
      navigationPath: '/parent',
      navigationLabel: 'Open Family Overview',
      provider: 'system1' as const,
    };
  }

  if (/\b(child|children|son|daughter|streak|progress|status|session|guardian|freeze|report)\b/i.test(lower) && claims.parentId) {
    const rows = await sql<{ public_code: string; student_name: string; current_stage: string; streak_days: number; streak_freezes: number }[]>`
      SELECT s.public_code, s.student_name, s.current_stage, s.streak_days, s.streak_freezes
      FROM student_guardians sg JOIN students s ON s.id = sg.student_id
      WHERE sg.parent_id = ${claims.parentId} AND s.archived_at IS NULL
      ORDER BY s.created_at DESC;
    `;
    const children = rows.map((r) => ({
      studentName: r.student_name,
      publicCode: r.public_code,
      stageLabel: getStageMeta(r.current_stage).label,
      streakDays: r.streak_days,
      streakFreezes: r.streak_freezes,
    }));
    const summary =
      children.length === 0
        ? 'No active students are linked to your parent account yet.'
        : children.map((c) => `${c.studentName} (#${c.publicCode}): ${c.stageLabel}, ${c.streakDays}-day streak, ${c.streakFreezes} freezes`).join('; ');
    const llm = allowLlmPolish ? await tryExternalLlm('PARENT', prompt, ontology, summary, containsForbidden) : null;
    return {
      reply: llm?.text ?? summary,
      toolExecuted: 'get_family_progress',
      uiCard: { kind: 'parent_family' as const, children },
      provider: llm?.provider ?? ('system1' as const),
    };
  }

  return runGeneralAssistantFallback(
    'PARENT',
    prompt,
    ontology,
    'I can help you review your child’s streak consistency, jump directly to Guardians or Quiet Hours settings, or explain upcoming milestones.',
    allowLlmPolish,
    containsForbidden
  );
}

export async function handleOpsCopilotTurn(
  ctx: CopilotTurnContext & { matchedUuid: string | null; validPublicCode: string | null }
) {
  const { sql, claims, prompt, lower, now, allowLlmPolish, ontology, isNav, isAbout, matchedUuid, validPublicCode, containsForbidden } = ctx;
  const croFilter = claims.role === 'CRO' ? claims.croId! : null;

  if (isNav) {
    if (claims.role === 'CRO') {
      const nav = CroNavArgsSchema.parse({ path: '/' });
      return { reply: 'Returning to your Assigned Cohort Queue.', toolExecuted: 'navigate_ops_route', navigationPath: nav.path, navigationLabel: 'Open My Cohort Queue', provider: 'system1' as const };
    }
    const matched = ADMIN_ROUTE_MATCHERS.find((m) => m.re.test(lower));
    const nav = AdminNavArgsSchema.parse({ path: matched?.path ?? '/' });
    return {
      reply: matched?.reply ?? 'Opening the Ops Cockpit dashboard.',
      toolExecuted: 'navigate_ops_route',
      navigationPath: nav.path,
      navigationLabel: matched?.label ?? 'Open Ops Cockpit',
      provider: 'system1' as const,
    };
  }

  if (isAbout) {
    return {
      reply: claims.role === 'CRO'
        ? `Welcome to the ${ORG_NAME} CRO Queue. You can monitor your assigned student cohort, fix bounced contacts, resolve attention flags, and review notification delivery logs.`
        : `Welcome to the ${ORG_NAME} Operations Console. Manage zero-touch student onboarding stages, configure versioned quiet hours and notices with live previews, inspect flowchart analytics, and triage exceptions cleanly.`,
      navigationPath: '/',
      navigationLabel: 'View Cockpit',
      provider: 'system1' as const,
    };
  }

  if (claims.role === 'ADMIN' && /\bgrant\s+trial\b/i.test(lower) && !lower.includes('?')) {
    const phoneMatch = /\+[1-9]\d{9,14}/.exec(prompt);
    const emailMatch = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(prompt);
    const nameMatch = /(?:for|student)\s+([A-Za-z][A-Za-z\s]{1,50}?)(?:\s+\+|\s+[A-Za-z0-9._%+-]+@|$)/i.exec(prompt);
    const trialArgs = GrantTrialDraftSchema.safeParse({
      studentName: nameMatch?.[1]?.trim() ?? 'Trial Student',
      parentPhone: phoneMatch?.[0] ?? '',
      parentEmail: emailMatch?.[0] ?? '',
      idempotencyKey: `copilot_trial_${crypto.randomUUID()}`,
    });
    if (!trialArgs.success) {
      return {
        reply: 'To prepare a trial onboarding, include both the parent mobile (+91...) and email (for example: "Grant trial for Kabir Rao +919811112233 kabir@example.com").',
        provider: 'system1' as const,
      };
    }
    return {
      reply: `Prepared trial onboarding for ${trialArgs.data.studentName}. Review and confirm with an audit reason.`,
      toolExecuted: 'propose_grant_trial',
      proposal: {
        tool: 'propose_grant_trial' as const,
        title: `Grant Trial Onboarding for ${trialArgs.data.studentName}?`,
        blastRadiusSummary: `Creates trial student (${trialArgs.data.parentPhone}, ${trialArgs.data.parentEmail}), assigns CRO & dispatches onboarding credentials.`,
        endpoint: '/api/admin/students/trial',
        method: 'POST' as const,
        payload: { ...trialArgs.data, parentName: `${trialArgs.data.studentName.slice(0, 72).trim()} Parent` },
        confirmationTier: 2 as const,
      },
      provider: 'system1' as const,
    };
  }

  const isQuestion = prompt.endsWith('?') || /^(is|was|why|how|what|can|does)\b/i.test(lower);
  if (matchedUuid || validPublicCode) {
    const [target] = matchedUuid
      ? await sql<{ id: string; public_code: string; student_name: string; current_stage: string; reminder_count: number; automation_paused: boolean; assigned_cro_id: string; user_id: string | null }[]>`
          SELECT id, public_code, student_name, current_stage, reminder_count, automation_paused, assigned_cro_id, user_id
          FROM students WHERE id = ${matchedUuid} AND archived_at IS NULL LIMIT 1;
        `
      : await sql<{ id: string; public_code: string; student_name: string; current_stage: string; reminder_count: number; automation_paused: boolean; assigned_cro_id: string; user_id: string | null }[]>`
          SELECT id, public_code, student_name, current_stage, reminder_count, automation_paused, assigned_cro_id, user_id
          FROM students WHERE public_code = ${validPublicCode!} AND archived_at IS NULL LIMIT 1;
        `;

    if (!target) {
      return { reply: `No active student matched ${matchedUuid ? `ID ${matchedUuid}` : `student code #${validPublicCode}`}.`, provider: 'system1' as const };
    }
    if (claims.role === 'CRO' && target.assigned_cro_id !== claims.croId) {
      return { reply: ontology.refusalPolicy?.unassignedStudent ?? 'Access denied: you can only inspect or act on students assigned to you.', refused: true, provider: 'system1' as const };
    }

    if (claims.role === 'ADMIN' && !isQuestion && /\b(pause|resume|unpause|hold)\b/i.test(lower)) {
      const targetPaused = !/\b(resume|unpause)\b/i.test(lower);
      return {
        reply: `Prepared ${targetPaused ? 'Pause' : 'Resume'} automation for ${target.student_name} (#${target.public_code}).`,
        toolExecuted: 'propose_pause_or_resume',
        proposal: {
          tool: 'propose_pause_or_resume' as const,
          title: `${targetPaused ? 'Pause' : 'Resume'} Automation for ${target.student_name}?`,
          blastRadiusSummary: `${targetPaused ? 'Holds' : 'Reschedules'} queued notifications for ${target.student_name} (${getStageMeta(target.current_stage).label}) without dropping history.`,
          endpoint: `/api/ops/students/${target.id}/pause`,
          method: 'POST' as const,
          payload: { paused: targetPaused },
          confirmationTier: 2 as const,
        },
        provider: 'system1' as const,
      };
    }

    if (!isQuestion && /\b(resend|re-send|manual resend)\b/i.test(lower)) {
      if (target.automation_paused) {
        return { reply: `Cannot propose manual resend while automation is paused for ${target.student_name}. Resume automation first.`, refused: true, provider: 'system1' as const };
      }
      if (['FIRST_LOGIN_DONE', 'ADAPTIVE_ONBOARDED', 'ACTIVE_ENGAGED', 'TRIGGERED', 'ARCHIVED'].includes(target.current_stage)) {
        return { reply: `${target.student_name} is already in ${getStageMeta(target.current_stage).label}; a manual resend is not needed.`, refused: true, provider: 'system1' as const };
      }
      return {
        reply: `Prepared manual resend for ${target.student_name} (#${target.public_code}). Confirm with an audit reason to proceed.`,
        toolExecuted: 'propose_manual_resend',
        proposal: {
          tool: 'propose_manual_resend' as const,
          title: `Manual Resend for ${target.student_name}?`,
          blastRadiusSummary: `Mints a fresh onboarding or app link and respects quiet hours for ${target.student_name}.`,
          endpoint: `/api/ops/students/${target.id}/resend`,
          method: 'POST' as const,
          payload: {},
          confirmationTier: 2 as const,
        },
        provider: 'system1' as const,
      };
    }

    const transitions = await sql<{ from_stage: string | null; to_stage: string; reason: string; occurred_at: Date }[]>`
      SELECT from_stage, to_stage, reason, occurred_at FROM stage_transitions WHERE student_id = ${target.id} ORDER BY occurred_at DESC LIMIT 5;
    `;
    const recentAttempts = await sql<{ channel: string; status: string; error_code: string | null }[]>`
      SELECT channel, status, error_code FROM notification_attempts WHERE student_id = ${target.id} ORDER BY created_at DESC LIMIT 5;
    `;
    const stageLabel = getStageMeta(target.current_stage).label;
    const lastAttempt = recentAttempts[0];
    const factual = `${target.student_name} (#${target.public_code}) is currently in ${stageLabel} with ${target.reminder_count} reminder(s) sent${target.automation_paused ? ' (automation paused)' : ''}.${lastAttempt ? ` Latest delivery via ${lastAttempt.channel}: ${lastAttempt.status}${lastAttempt.error_code ? ` (${lastAttempt.error_code})` : ''}.` : ''}`;
    const llm = allowLlmPolish ? await tryExternalLlm(claims.role as 'ADMIN' | 'CRO', prompt, ontology, factual, containsForbidden) : null;

    return {
      reply: llm?.text ?? factual,
      toolExecuted: claims.role === 'CRO' ? 'inspect_assigned_student_history' : 'inspect_student_diagnostics',
      toolOutput: { student: target, stageTransitions: transitions, recentAttempts },
      provider: llm?.provider ?? ('system1' as const),
    };
  }

  const stageMatch = /\b(TRIGGERED|PARENT_LINK_SENT|PARENT_FORM_COMPLETED|APK_LINK_SENT|APP_INSTALLED|FIRST_LOGIN_DONE|ADAPTIVE_ONBOARDED|ACTIVE_ENGAGED|ESCALATED_TO_CRO)\b/.exec(prompt);
  if (stageMatch || /\b(pipeline|queue|summary|summarize|count|counts|list|students|assigned|cohort|alert|alerts|attention|stuck|status|overview)\b/i.test(lower)) {
    const parsedStageArg = StageFilterArgsSchema.parse(stageMatch?.[1] ? { stage: stageMatch[1] } : {});
    const [summaryRow] = await sql<{
      stage_counts: Array<{ current_stage: string; count: number }>;
      assigned_list: Array<{ id: string; public_code: string; student_name: string; current_stage: string }>;
      open_alerts: number;
    }[]>`
      SELECT
        COALESCE((
          SELECT json_agg(row_to_json(sc))
          FROM (
            SELECT current_stage, COUNT(*)::int AS count
            FROM students WHERE archived_at IS NULL
              ${croFilter ? sql`AND assigned_cro_id = ${croFilter}` : sql``}
              ${parsedStageArg.stage ? sql`AND current_stage = ${parsedStageArg.stage}` : sql``}
            GROUP BY current_stage ORDER BY COUNT(*) DESC
          ) sc
        ), '[]'::json) AS stage_counts,
        COALESCE((
          SELECT json_agg(row_to_json(al))
          FROM (
            SELECT id, public_code, student_name, current_stage
            FROM students WHERE archived_at IS NULL
              ${croFilter ? sql`AND assigned_cro_id = ${croFilter}` : sql``}
              ${parsedStageArg.stage ? sql`AND current_stage = ${parsedStageArg.stage}` : sql``}
            ORDER BY stage_entered_at DESC LIMIT 10
          ) al
        ), '[]'::json) AS assigned_list,
        (
          SELECT COUNT(*)::int
          FROM needs_attention na JOIN students s ON s.id = na.student_id
          WHERE s.archived_at IS NULL
            AND (na.status = 'open' OR (na.status = 'snoozed' AND (na.snoozed_until IS NULL OR na.snoozed_until <= ${now})))
            ${croFilter ? sql`AND s.assigned_cro_id = ${croFilter}` : sql``}
        ) AS open_alerts;
    `;
    const stageCounts = summaryRow?.stage_counts ?? [];
    const assignedList = summaryRow?.assigned_list ?? [];
    const totalStudents = stageCounts.reduce((acc, r) => acc + Number(r.count), 0);
    const openAlerts = Number(summaryRow?.open_alerts ?? 0);
    const breakdown = stageCounts.map((r) => ({ stageLabel: getStageMeta(r.current_stage).label, count: Number(r.count) }));
    const readableSummary = `Your scoped portfolio currently has ${totalStudents} active student${totalStudents === 1 ? '' : 's'} and ${openAlerts} open Needs Attention item${openAlerts === 1 ? '' : 's'}. Recent students: ${assignedList.slice(0, 4).map((s) => `${s.student_name} (#${s.public_code}, ${getStageMeta(s.current_stage).label})`).join('; ') || 'none'}.`;
    const llm = allowLlmPolish ? await tryExternalLlm(claims.role as 'ADMIN' | 'CRO', prompt, ontology, readableSummary, containsForbidden) : null;

    return {
      reply: llm?.text ?? `${readableSummary} You can paste any 6-digit student code (e.g. #${assignedList[0]?.public_code ?? '482913'}) to view full timeline diagnostics.`,
      toolExecuted: claims.role === 'CRO' ? 'list_my_assigned_students' : 'query_pipeline_summary',
      uiCard: { kind: 'cohort_summary' as const, totalStudents, openAlerts, breakdown },
      provider: llm?.provider ?? ('system1' as const),
    };
  }

  return runGeneralAssistantFallback(
    claims.role as 'ADMIN' | 'CRO',
    prompt,
    ontology,
    claims.role === 'CRO'
      ? 'Please ask a relevant question about your assigned students, stage diagnostics, or manual overrides. For UI help, click Need Help in the top bar.'
      : 'Please ask a relevant question about the student pipeline, 6-digit student diagnostics, Workflow & Questions, or Sandbox workflows. For UI help, click Need Help in the top bar.',
    allowLlmPolish,
    containsForbidden
  );
}

export { formatDateTime12h };
