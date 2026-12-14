import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuditReasonSchema,
  E164PhoneSchema,
  EmailSchema,
  OptionalE164PhoneSchema,
  TimezoneSchema,
} from '@/core/validators';
import { getDb } from '@/db/client';
import {
  archiveOrRestoreStudent,
  assignStudentCroAndSendCredentials,
  fixStudentContact,
  resolveNeedsAttentionItem,
  resolveParentChangeRequest,
} from '@/features/admin-ops/ops-mutations';
import {
  getOpsOverview,
  getStudentDetail,
  manualResendStudentStep,
  toggleStudentAutomationPause,
} from '@/features/admin-ops/service';
import { triggerStage6EngagementMiss } from '@/features/engagement/service';
import { parseStrictBody, requireUuidParam, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const FixContactSchema = z
  .object({
    parentPhone: E164PhoneSchema.optional(),
    parentEmail: EmailSchema.optional(),
    studentPhone: OptionalE164PhoneSchema.optional(),
    timezone: TimezoneSchema.optional(),
    quietHoursOverride: z
      .object({ startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(0).max(23) })
      .strict()
      .nullable()
      .optional(),
    resendAfterFix: z.boolean().default(true),
    reason: AuditReasonSchema,
  })
  .strict();

const AssignCroSchema = z
  .object({
    croId: z.string().uuid(),
    sendWelcomeCredentials: z.boolean().optional(),
    targetRole: z.enum(['STUDENT', 'PARENT', 'BOTH']).optional(),
    reason: AuditReasonSchema,
  })
  .strict();

const ResendSchema = z.object({ reason: AuditReasonSchema }).strict();
const SimStage6Schema = z
  .object({
    mode: z.enum(['daily_log_miss', 'mentor_session_miss']),
    consecutiveMisses: z.number().int().min(1).max(7),
    reason: AuditReasonSchema,
  })
  .strict();
const ResolveAlertSchema = z
  .object({
    action: z.enum(['resolve', 'snooze', 'reopen']),
    snoozeHours: z.number().min(1).max(24).default(4),
    reason: AuditReasonSchema.default('Triaged by operations console'),
  })
  .strict();
const DecisionSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: AuditReasonSchema }).strict();

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  return withAuthRoute(['ADMIN', 'CRO'], async (ctx) => {
    const sql = getDb();
    if (slug.length === 1 && slug[0] === 'overview') {
      return { data: await getOpsOverview(sql, ctx.claims) };
    }
    if (slug.length === 2 && slug[0] === 'students') {
      return { data: await getStudentDetail(sql, ctx.claims, requireUuidParam(slug[1], 'student UUID')) };
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || req.nextUrl.origin;

  if (slug.length === 3 && slug[0] === 'needs-attention' && slug[2] === 'resolve') {
    return withAuthRoute(['ADMIN', 'CRO'], async (ctx) => {
      const id = requireUuidParam(slug[1], 'alert UUID');
      const parsed = await parseStrictBody(req, ResolveAlertSchema);
      if (!parsed.ok) return parsed.response;
      await resolveNeedsAttentionItem(getDb(), ctx.claims, id, parsed.data.action, parsed.data.snoozeHours, parsed.data.reason);
      return { data: { ok: true } };
    });
  }

  if (slug.length === 2 && slug[0] === 'parent-changes') {
    return withAuthRoute(['ADMIN', 'CRO'], async (ctx) => {
      const id = requireUuidParam(slug[1], 'request ID');
      const parsed = await parseStrictBody(req, DecisionSchema);
      if (!parsed.ok) return parsed.response;
      await resolveParentChangeRequest(getDb(), ctx.claims, id, parsed.data.decision, parsed.data.reason);
      return { data: { ok: true } };
    });
  }

  if (slug.length === 3 && slug[0] === 'students') {
    const studentId = slug[1];
    const sub = slug[2];
    const adminOnly = sub === 'archive' || sub === 'assign-cro' || sub === 'pause';

    return withAuthRoute(adminOnly ? ['ADMIN'] : ['ADMIN', 'CRO'], async (ctx) => {
      const id = requireUuidParam(studentId, 'student UUID');
      const sql = getDb();

      if (sub === 'pause') {
        const parsed = await parseStrictBody(req, z.object({ paused: z.boolean(), reason: AuditReasonSchema }).strict());
        if (!parsed.ok) return parsed.response;
        return { data: await toggleStudentAutomationPause(sql, ctx.claims, id, parsed.data.paused, parsed.data.reason) };
      }
      if (sub === 'archive') {
        const parsed = await parseStrictBody(req, z.object({ archived: z.boolean(), reason: AuditReasonSchema }).strict());
        if (!parsed.ok) return parsed.response;
        await archiveOrRestoreStudent(sql, ctx.claims, id, parsed.data.archived, parsed.data.reason);
        return { data: { ok: true } };
      }
      if (sub === 'assign-cro') {
        const parsed = await parseStrictBody(req, AssignCroSchema);
        if (!parsed.ok) return parsed.response;
        await assignStudentCroAndSendCredentials(sql, ctx.claims, id, parsed.data, baseUrl);
        return { data: { ok: true } };
      }
      if (sub === 'fix-contact') {
        const parsed = await parseStrictBody(req, FixContactSchema);
        if (!parsed.ok) return parsed.response;
        return { data: await fixStudentContact(sql, ctx.claims, id, parsed.data, baseUrl) };
      }
      if (sub === 'resend') {
        const parsed = await parseStrictBody(req, ResendSchema);
        if (!parsed.ok) return parsed.response;
        return { data: await manualResendStudentStep(sql, ctx.claims, id, parsed.data.reason, baseUrl) };
      }
      if (sub === 'simulate-stage6') {
        const parsed = await parseStrictBody(req, SimStage6Schema);
        if (!parsed.ok) return parsed.response;
        return {
          data: await triggerStage6EngagementMiss(sql, {
            studentId: id,
            mode: parsed.data.mode,
            consecutiveMisses: parsed.data.consecutiveMisses,
            actorId: ctx.claims.sub,
            actorRole: ctx.claims.role as 'ADMIN' | 'CRO',
            actorCroId: ctx.claims.croId,
            reason: parsed.data.reason,
          }),
        };
      }
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    });
  }

  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
