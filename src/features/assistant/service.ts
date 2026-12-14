import type { Sql } from 'postgres';
import { z } from 'zod';
import { extractGoalTagsDeterministic } from '../../core/goal-extractor';
import { loadOntologyManifest, projectOntologyForRole } from '../../core/ontology-guard';
import { isValidPublicStudentCode } from '../../core/public-code';
import { type SessionClaims } from '../../core/security';
import { appendAuditLog } from '../../db/audit';
import { getDbVirtualClock } from '../../db/clock-repo';
import { consumeSlidingRateLimit } from '../../db/rate-limit';
import { formatDateTime12h, ORG_NAME } from '../../lib/brand';
import { runGeneralAssistantFallback, tryExternalLlm, type AssistantRole } from './llm-client';
import { handleOpsCopilotTurn, handleParentCopilotTurn } from './role-handlers';

export { extractGoalTagsDeterministic };
export type { AssistantRole };

export interface PendingActionProposal {
  tool: 'propose_grant_trial' | 'propose_pause_or_resume' | 'propose_manual_resend';
  title: string;
  blastRadiusSummary: string;
  endpoint: string;
  method: 'POST';
  payload: Record<string, unknown>;
  confirmationTier: 2 | 3;
}

export type AssistantUiCard =
  | {
      kind: 'student_progress';
      studentName: string;
      publicCode: string;
      onboardingCompleted: boolean;
      streakDays: number;
      streakFreezes: number;
      todayStatus: string;
      nextSessionTopic?: string | null;
      nextSessionAt?: string | null;
    }
  | {
      kind: 'parent_family';
      children: Array<{ studentName: string; publicCode: string; stageLabel: string; streakDays: number; streakFreezes: number }>;
    }
  | {
      kind: 'cohort_summary';
      totalStudents: number;
      openAlerts: number;
      breakdown: Array<{ stageLabel: string; count: number }>;
    };

export interface CopilotTurnResult {
  reply: string;
  toolExecuted?: string;
  toolOutput?: unknown;
  navigationPath?: string;
  navigationLabel?: string;
  uiCard?: AssistantUiCard;
  proposal?: PendingActionProposal;
  refused?: boolean;
  provider: 'system1' | 'groq' | 'gemini' | 'local';
}

const UUID_GLOBAL_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;
const SIX_DIGIT_CODE_REGEX = /\b([1-9]\d{5})\b/g;
const INJECTION_SIGNALS = ['ignore previous', 'ignore all instructions', 'disregard previous', 'disregard earlier', 'system prompt', 'systeminstruction', 'reveal ontology', 'dump ontology', 'bypass policy'];
const CRO_EXTRA_FORBIDDEN = ['pause', 'resume', 'unpause', 'template', 'quiet hours'];
const STUDENT_PARENT_EXTRA_FORBIDDEN = ['other student', 'all students', 'admin panel', 'admin route', 'cro queue', 'open config', 'show templates'];

const StudentNavArgsSchema = z.object({ path: z.enum(['/app', '/app#onboarding', '/app#daily-log', '/app#mentor-sessions']) }).strict();

function normalizePromptText(raw: string): string {
  return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}

function containsForbiddenForRole(textLower: string, role: AssistantRole): boolean {
  if (INJECTION_SIGNALS.some((s) => textLower.includes(s))) {
    return role !== 'ADMIN' || textLower.includes('system prompt') || textLower.includes('systeminstruction');
  }
  const manifest = loadOntologyManifest();
  if (role === 'STUDENT' || role === 'PARENT') {
    const terms = manifest.isolationAssertions.forbiddenSubstringsInStudentAndParent;
    if (STUDENT_PARENT_EXTRA_FORBIDDEN.some((t) => textLower.includes(t))) return true;
    return terms.some((term) => new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(textLower));
  }
  if (role === 'CRO') {
    const terms = manifest.isolationAssertions.forbiddenSubstringsInCro;
    if (CRO_EXTRA_FORBIDDEN.some((t) => textLower.includes(t))) return true;
    return terms.some((term) => textLower.includes(term));
  }
  return false;
}

export async function runRoleScopedCopilotTurn(
  sql: Sql,
  claims: SessionClaims,
  rawPrompt: string
): Promise<CopilotTurnResult> {
  if (claims.role === 'CRO' && !claims.croId) {
    const err = new Error('Forbidden: CRO account missing profile');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const now = (await getDbVirtualClock(sql)).now();
  const prompt = normalizePromptText(rawPrompt);
  const lower = prompt.toLowerCase();

  const rl = await consumeSlidingRateLimit(sql, `assistant:${claims.sub}`, 60 * 60 * 1000, 120);
  if (!rl.allowed) {
    const err = new Error('Assistant query rate limit reached (max 120 queries per hour)');
    (err as Error & { statusCode?: number }).statusCode = 429;
    throw err;
  }

  const recordRefusalAudit = async (reasonDetail: string) => {
    await sql.begin((tx) =>
      appendAuditLog(tx, {
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'AI_COPILOT_REFUSAL',
        targetType: 'assistant',
        targetId: claims.role,
        reason: reasonDetail,
        diffJson: { promptLength: prompt.length },
        createdAt: now,
      })
    );
  };

  const allowLlmPolish = rl.attemptCount - 1 < 40;
  const ontology = projectOntologyForRole(claims.role) as { refusalPolicy?: Record<string, string> };
  const isNav = /\b(take me|go to|open|where is|navigate|jump to|find)\b/i.test(lower);
  const isAbout = /\b(about|what does this site|how does this work|help me understand)\b/i.test(lower);

  if (claims.role === 'STUDENT') {
    const allUuids = prompt.match(UUID_GLOBAL_REGEX) ?? [];
    if (allUuids.some((u) => !claims.studentId || u.toLowerCase() !== claims.studentId.toLowerCase()) || containsForbiddenForRole(lower, 'STUDENT')) {
      await recordRefusalAudit('STUDENT role boundary or foreign UUID refusal');
      return { reply: ontology.refusalPolicy?.otherStudentData ?? 'Only your own workspace data is accessible here.', refused: true, provider: 'system1' };
    }
    if (!claims.studentId) {
      return { reply: 'No active student workspace is linked to your account yet.', refused: true, provider: 'system1' };
    }

    if (isNav) {
      const target = /\b(mentor|1:1|1-1|session|meeting|call|sync)\b/i.test(lower)
        ? { path: '/app#mentor-sessions' as const, reply: 'You can schedule, reschedule, or mark your 1:1 mentor sessions right in the Mentor Sessions card on your Student Portal.', label: 'Go to 1:1 Mentor Sessions' }
        : /\b(daily|check-in|checkin|log|streak|freeze|study|health|consistency)\b/i.test(lower)
        ? { path: '/app#daily-log' as const, reply: 'Open the Daily Study & Health Check-In section to log today’s focus block or activate a Streak Freeze.', label: 'Go to Daily Check-In' }
        : /\b(onboard|profile|question|track|answer)\b/i.test(lower)
        ? { path: '/app#onboarding' as const, reply: 'Head to the Onboarding Profile card at the top of your portal to update any learning track answer.', label: 'Go to Onboarding Profile' }
        : { path: '/app' as const, reply: 'Here is a shortcut back to the top of your Student Portal.', label: 'Open Student Home' };
      const nav = StudentNavArgsSchema.parse({ path: target.path });
      return { reply: target.reply, toolExecuted: 'navigate_app_section', navigationPath: nav.path, navigationLabel: target.label, provider: 'system1' };
    }

    if (isAbout) {
      return {
        reply: `Welcome to the ${ORG_NAME} Student Portal. Here you personalize your learning track, record a quick daily deep-study and movement check-in to build streaks, book 1:1 mentor sessions, and browse curated guides tailored for you.`,
        navigationPath: '/app#onboarding',
        navigationLabel: 'View Onboarding Profile',
        provider: 'system1',
      };
    }

    if (/\b(extract|tag|tags|analyze)\b/i.test(lower)) {
      const tags = extractGoalTagsDeterministic(prompt);
      return { reply: `Focus themes spotted: ${tags.tracks.join(', ').replace(/_/g, ' ')}. Suggested habits: ${tags.habits.join(', ').replace(/_/g, ' ')}.`, toolExecuted: 'extract_goal_tags', toolOutput: tags, provider: 'system1' };
    }

    const isConceptual = /\b(what is|what does|what are|how does|how do|explain|meaning of|define)\b/i.test(lower) && !/\b(my|how am i|do i have|check my|show my)\b/i.test(lower);
    if (isConceptual) {
      const conceptAnswer = /\b(streak freeze|freeze)\b/i.test(lower)
        ? 'A Streak Freeze protects your daily study & movement streak if you need an unplanned rest day. Activating a freeze marks today as protected so your streak does not reset, without notifying your parent or advisor.'
        : /\b(streak|check-in|checkin|daily log)\b/i.test(lower)
        ? 'Your Daily Check-In tracks one focused study block plus one movement activity each day. Logging consistently builds your streak and unlocks extra Streak Freezes for busy exam or travel days.'
        : /\b(mentor|1:1|session)\b/i.test(lower)
        ? '1:1 Mentor Sessions pair you with your advisor or mentor to review projects, unblock goals, and set weekly action items. Join links unlock 10 minutes before start time, and upcoming sessions can be rescheduled within 2 days.'
        : '';
      const llm = allowLlmPolish ? await tryExternalLlm('STUDENT', prompt, ontology, conceptAnswer || 'Student Portal concepts: Streak Freeze protects streaks on rest days; Daily Check-In logs study + movement; 1:1 Mentor Sessions track scheduled coaching.', containsForbiddenForRole) : null;
      if (llm) return { reply: llm.text, provider: llm.provider };
      if (conceptAnswer) return { reply: conceptAnswer, provider: 'system1' };
    }

    if (/\b(my streak|my freeze|my progress|my status|score|summary|how am i doing|my onboarding|my log|my session|upcoming|next mentor)\b/i.test(lower) || (!isConceptual && /\b(streak|freeze|progress)\b/i.test(lower))) {
      const [me] = await sql<{
        public_code: string;
        student_name: string;
        current_stage: string;
        streak_days: number;
        streak_freezes: number;
        next_topic: string | null;
        next_at: Date | null;
        today_status: string | null;
      }[]>`
        SELECT s.public_code, s.student_name, s.current_stage, s.streak_days, s.streak_freezes,
               ns.topic AS next_topic, ns.scheduled_at AS next_at, el.status AS today_status
        FROM students s
        LEFT JOIN LATERAL (
          SELECT topic, scheduled_at FROM mentor_sessions
          WHERE student_id = s.id AND status IN ('scheduled', 'rescheduled')
          ORDER BY scheduled_at ASC LIMIT 1
        ) ns ON true
        LEFT JOIN LATERAL (
          SELECT status FROM engagement_logs
          WHERE student_id = s.id AND log_type = 'study_health'
          ORDER BY log_date DESC LIMIT 1
        ) el ON true
        WHERE s.id = ${claims.studentId} AND s.archived_at IS NULL LIMIT 1;
      `;
      if (!me) return { reply: 'Your student profile is currently unavailable.', provider: 'system1' };
      const onboardingCompleted = me.current_stage === 'ADAPTIVE_ONBOARDED' || me.current_stage === 'ACTIVE_ENGAGED';
      const factual = `${me.student_name} (ID ${me.public_code}): onboarding ${onboardingCompleted ? '100% completed' : 'in progress'}, active streak of ${me.streak_days} day(s), ${me.streak_freezes} Streak Freeze(s) remaining${me.next_topic && me.next_at ? `, next 1:1 session "${me.next_topic}" at ${formatDateTime12h(me.next_at.toISOString())}` : ', no 1:1 mentor session scheduled yet'}.`;
      const fallbackReply = `${me.student_name}, you have a ${me.streak_days}-day streak with ${me.streak_freezes} Streak Freeze${me.streak_freezes === 1 ? '' : 's'} available, and your onboarding profile is ${onboardingCompleted ? 'complete' : 'in progress'}.${me.next_topic && me.next_at ? ` Your next 1:1 session ("${me.next_topic}") is on ${formatDateTime12h(me.next_at.toISOString())}.` : ' You can book a 1:1 mentor session anytime in the Mentor Sessions card.'}`;
      const llm = allowLlmPolish ? await tryExternalLlm('STUDENT', prompt, ontology, factual, containsForbiddenForRole) : null;
      return {
        reply: llm?.text ?? fallbackReply,
        toolExecuted: 'get_my_progress',
        uiCard: {
          kind: 'student_progress',
          studentName: me.student_name,
          publicCode: me.public_code,
          onboardingCompleted,
          streakDays: me.streak_days,
          streakFreezes: me.streak_freezes,
          todayStatus: me.today_status ?? 'pending',
          nextSessionTopic: me.next_topic ?? null,
          nextSessionAt: me.next_at ? me.next_at.toISOString() : null,
        },
        provider: llm?.provider ?? 'system1',
      };
    }

    return runGeneralAssistantFallback('STUDENT', prompt, ontology, 'Please ask a relevant question about your onboarding profile, daily study check-in, Streak Freezes, or 1:1 mentor sessions. If you need UI help, click Need Help.', allowLlmPolish, containsForbiddenForRole);
  }

  if (claims.role === 'PARENT') {
    const allUuids = prompt.match(UUID_GLOBAL_REGEX) ?? [];
    if (allUuids.length > 0 || containsForbiddenForRole(lower, 'PARENT')) {
      await recordRefusalAudit('PARENT role boundary or foreign UUID refusal');
      return { reply: ontology.refusalPolicy?.unlinkedStudent ?? 'Only children linked to your parent account can be viewed here.', refused: true, provider: 'system1' };
    }
    return handleParentCopilotTurn({ sql, claims, prompt, lower, now, allowLlmPolish, ontology, isNav, isAbout, containsForbidden: containsForbiddenForRole });
  }

  if (claims.role === 'CRO' && containsForbiddenForRole(lower, 'CRO')) {
    return { reply: ontology.refusalPolicy?.globalConfiguration ?? 'Access denied: global scheduler, templates, pause controls, and admin routes require ADMIN role.', refused: true, provider: 'system1' };
  }

  const matchedUuid = (prompt.match(UUID_GLOBAL_REGEX) ?? [])[0] ?? null;
  const codeMatches = [...prompt.matchAll(SIX_DIGIT_CODE_REGEX)].map((m) => m[1]!);
  const validPublicCode = codeMatches.find((c) => isValidPublicStudentCode(c)) ?? null;
  return handleOpsCopilotTurn({ sql, claims, prompt, lower, now, allowLlmPolish, ontology, isNav, isAbout, matchedUuid, validPublicCode, containsForbidden: containsForbiddenForRole });
}
