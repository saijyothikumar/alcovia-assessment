import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { signSessionJwt } from '@/core/security';
import { isSafeResourceUrl, NO_CONTROL_CHARS, SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import { getDbVirtualClock } from '@/db/clock-repo';
import { resetStudentDemoAccount } from '@/db/reset-snapshot';
import { getStudentOnboardingState, submitStudentAnswer } from '@/features/adaptive-onboarding/service';
import { confirmFirstLoginHandshake, recordApkInstallBoot } from '@/features/app-handshake/service';
import { mutateStudentInitiative } from '@/features/engagement/initiatives';
import { bookOrUpdateMentorSession, consumeStreakFreeze, submitDailyStudyHealthLog } from '@/features/engagement/service';
import { getAuthSecret, setSessionCookieOnResponse } from '@/lib/auth';
import { errorToResponse, parseStrictBody, requireUuidParam, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const AnswerSchema = z
  .object({
    studentId: z.string().uuid().optional(),
    nodeId: SafeShortTextSchema(1, 64),
    value: z.union([
      z.string().trim().min(1, 'Answer cannot be empty').max(300).regex(NO_CONTROL_CHARS, 'Control characters are not allowed'),
      z.boolean(),
      z.number().finite(),
    ]),
  })
  .strict();

const EngagementMutationSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('daily_log'),
      studentId: z.string().uuid().optional(),
      studyMinutes: z.number().int().min(5).max(720),
      healthActivity: SafeShortTextSchema(2, 80),
      subjects: z.string().max(120).regex(NO_CONTROL_CHARS, 'Control characters are not allowed').optional(),
      targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD').optional(),
      reflectionNote: z.string().max(240).regex(NO_CONTROL_CHARS, 'Control characters are not allowed').optional(),
    })
    .strict(),
  z.object({ action: z.literal('use_freeze'), studentId: z.string().uuid().optional() }).strict(),
]);

const BusinessPatchSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('create_initiative'), studentId: z.string().uuid().optional(), title: SafeShortTextSchema(2, 120), summary: z.string().trim().max(400).regex(NO_CONTROL_CHARS).default(''), currentPhase: z.enum(['discovery', 'prototype', 'launch', 'growth']).default('discovery') }).strict(),
  z.object({ mode: z.literal('update_initiative'), studentId: z.string().uuid().optional(), initiativeId: z.string().uuid().optional(), title: SafeShortTextSchema(2, 120), summary: z.string().trim().max(400).regex(NO_CONTROL_CHARS).default(''), currentPhase: z.enum(['discovery', 'prototype', 'launch', 'growth']), achievement: SafeShortTextSchema(2, 140).optional(), mentorFeedback: z.string().trim().max(400).regex(NO_CONTROL_CHARS).optional() }).strict(),
  z.object({ mode: z.literal('set_status'), studentId: z.string().uuid().optional(), initiativeId: z.string().uuid(), status: z.enum(['active', 'completed', 'stopped']), stoppedReason: SafeShortTextSchema(3, 240).optional() }).strict(),
  z.object({ mode: z.literal('add_task'), studentId: z.string().uuid().optional(), initiativeId: z.string().uuid().optional(), phase: z.enum(['discovery', 'prototype', 'launch', 'growth']), title: SafeShortTextSchema(2, 140), dueLabel: SafeShortTextSchema(1, 40).optional() }).strict(),
  z.object({ mode: z.literal('toggle_task'), studentId: z.string().uuid().optional(), initiativeId: z.string().uuid().optional(), taskId: z.string().uuid(), status: z.enum(['todo', 'in_progress', 'done']) }).strict(),
  z.object({ mode: z.literal('add_comment'), studentId: z.string().uuid().optional(), initiativeId: z.string().uuid(), body: SafeShortTextSchema(2, 300) }).strict(),
]);

const MentorSessionSchema = z
  .object({
    studentId: z.string().uuid().optional(),
    sessionId: z.string().uuid().optional(),
    topic: SafeShortTextSchema(3, 120).optional(),
    scheduledAtIso: z.string().trim().min(10).max(40).regex(NO_CONTROL_CHARS).optional(),
    mentorName: SafeShortTextSchema(2, 80).optional(),
    action: z.enum(['schedule', 'book_first', 'reschedule', 'complete', 'cancel', 'report_issue', 'report_broken_link']).optional(),
    notes: z.string().max(240).regex(NO_CONTROL_CHARS).optional(),
    rescheduleReason: z.string().max(200).regex(NO_CONTROL_CHARS).optional(),
    feedbackIssue: z.string().max(300).regex(NO_CONTROL_CHARS).optional(),
    brokenLinkNote: z.string().max(200).regex(NO_CONTROL_CHARS).optional(),
    meetUrl: SafeShortTextSchema(8, 250).refine(isSafeResourceUrl, 'Meet URL must be https:// or relative').optional(),
  })
  .strict();

const HandshakeSchema = z
  .object({
    token: SafeShortTextSchema(20, 128),
    mode: z.enum(['install_boot', 'first_login']),
    deviceId: SafeShortTextSchema(3, 80).default('android-device-sim-01'),
    devicePrecheck: z.object({ os: SafeShortTextSchema(2, 40), storageMb: z.number().int().min(50).max(1024000), compatible: z.boolean() }).strict().optional(),
  })
  .strict();

function resolveStudentId(role: string, sessionStudentId: string | null | undefined, requested?: string | null) {
  return requireUuidParam(role === 'STUDENT' ? sessionStudentId ?? undefined : requested || sessionStudentId || undefined, 'Student ID');
}

export async function GET(req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  if ((await context.params).slug.join('/') !== 'onboarding') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['STUDENT', 'ADMIN'], async (ctx) => ({
    data: await getStudentOnboardingState(
      getDb(),
      resolveStudentId(ctx.claims.role, ctx.claims.studentId, req.nextUrl.searchParams.get('studentId'))
    ),
  }));
}

export async function POST(req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  const path = (await context.params).slug.join('/');

  if (path === 'handshake') {
    const parsed = await parseStrictBody(req, HandshakeSchema);
    if (!parsed.ok) return parsed.response;
    try {
      const sql = getDb();
      if (parsed.data.mode === 'install_boot') {
        return NextResponse.json(await recordApkInstallBoot(sql, parsed.data.token, parsed.data.deviceId, parsed.data.devicePrecheck));
      }
      const res = await confirmFirstLoginHandshake(sql, parsed.data.token, parsed.data.deviceId);
      const response = NextResponse.json({ ok: res.ok, studentId: res.studentId, studentName: res.studentName });
      if (res.studentUserClaims) {
        const jwt = await signSessionJwt(
          { sub: res.studentUserClaims.id, role: 'STUDENT', email: res.studentUserClaims.email, name: res.studentUserClaims.name, studentId: res.studentId, tokenVersion: res.studentUserClaims.tokenVersion },
          getAuthSecret(),
          new Date()
        );
        setSessionCookieOnResponse(response, jwt);
      }
      return response;
    } catch (err) {
      return errorToResponse(err);
    }
  }

  const allowed = path === 'business' || path === 'mentor-sessions' ? (['STUDENT', 'CRO', 'ADMIN'] as const) : (['STUDENT', 'ADMIN'] as const);
  return withAuthRoute(allowed, async (ctx) => {
    const sql = getDb();
    const actorRole = ctx.claims.role === 'ADMIN' ? 'ADMIN' : ctx.claims.role === 'CRO' ? 'CRO' : 'STUDENT';

    if (path === 'onboarding') {
      const parsed = await parseStrictBody(req, AnswerSchema);
      if (!parsed.ok) return parsed.response;
      const targetId = resolveStudentId(ctx.claims.role, ctx.claims.studentId, parsed.data.studentId);
      return { data: await submitStudentAnswer(sql, targetId, parsed.data.nodeId, parsed.data.value, ctx.claims.sub, actorRole === 'ADMIN' ? 'ADMIN' : 'STUDENT') };
    }
    if (path === 'engagement') {
      const parsed = await parseStrictBody(req, EngagementMutationSchema);
      if (!parsed.ok) return parsed.response;
      const targetId = resolveStudentId(ctx.claims.role, ctx.claims.studentId, parsed.data.studentId);
      const roleStrict = actorRole === 'ADMIN' ? 'ADMIN' : 'STUDENT';
      const data =
        parsed.data.action === 'daily_log'
          ? await submitDailyStudyHealthLog(sql, targetId, parsed.data, ctx.claims.sub, roleStrict)
          : await consumeStreakFreeze(sql, targetId, ctx.claims.sub, roleStrict);
      return { data };
    }
    if (path === 'business') {
      const parsed = await parseStrictBody(req, BusinessPatchSchema);
      if (!parsed.ok) return parsed.response;
      const targetId = resolveStudentId(ctx.claims.role, ctx.claims.studentId, parsed.data.studentId);
      const now = (await getDbVirtualClock(sql)).now();
      return { data: await mutateStudentInitiative(sql, ctx.claims, targetId, parsed.data, now) };
    }
    if (path === 'mentor-sessions') {
      const parsed = await parseStrictBody(req, MentorSessionSchema);
      if (!parsed.ok) return parsed.response;
      const targetId = resolveStudentId(ctx.claims.role, ctx.claims.studentId, parsed.data.studentId);
      return { data: await bookOrUpdateMentorSession(sql, targetId, parsed.data, ctx.claims.sub, actorRole) };
    }
    if (path === 'demo-reset') {
      const body = (await req.json().catch(() => ({}))) as { studentId?: unknown };
      const targetId = resolveStudentId(
        ctx.claims.role,
        ctx.claims.studentId,
        typeof body.studentId === 'string' ? body.studentId : undefined
      );
      await resetStudentDemoAccount(sql, targetId, ctx.claims.sub, actorRole === 'ADMIN' ? 'ADMIN' : 'STUDENT');
      return { data: await getStudentOnboardingState(sql, targetId) };
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  });
}
