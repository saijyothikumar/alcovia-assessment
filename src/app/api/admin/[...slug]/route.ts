import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getLocalClockParts, localWallTimeToUtc } from '@/core/quiet-hours';
import { formatFieldErrors, GrantTrialSchema } from '@/core/validators';
import { appendAuditLog } from '@/db/audit';
import { getDb } from '@/db/client';
import { getDbVirtualClock, resetDbClock } from '@/db/clock-repo';
import { resetDemoSnapshot } from '@/db/reset-snapshot';
import {
  ConfigMutationSchema,
  listConfigVersions,
  listQuestionTreeVersions,
  mutateConfigVersion,
  mutateQuestionTreeVersion,
  TreeMutationSchema,
} from '@/features/admin-ops/config-service';
import { drainOutboxBatch, stepFastForwardClock } from '@/features/outbox/service';
import { enterOnboardingPipeline } from '@/features/triggers/service';
import { parseStrictBody, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const MAX_TRIALS_PER_ADMIN_HOUR = 20;

const ClockActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('advance'), hours: z.number().min(0.25).max(168) }).strict(),
  z.object({ action: z.literal('jump_ist'), hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59).default(0) }).strict(),
  z.object({ action: z.literal('reset') }).strict(),
]);

export async function GET(_req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  const path = (await context.params).slug.join('/');
  return withAuthRoute(['ADMIN'], async () => {
    const sql = getDb();
    if (path === 'config') return { data: await listConfigVersions(sql) };
    if (path === 'question-tree') return { data: await listQuestionTreeVersions(sql) };
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  });
}

export async function POST(req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  const path = (await context.params).slug.join('/');
  const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || req.nextUrl.origin;

  return withAuthRoute(['ADMIN'], async (ctx) => {
    const sql = getDb();

    if (path === 'config') {
      const parsed = await parseStrictBody(req, ConfigMutationSchema);
      if (!parsed.ok) return parsed.response;
      return { data: { ok: true, version: await mutateConfigVersion(sql, ctx.claims, parsed.data) } };
    }

    if (path === 'question-tree') {
      const parsed = await parseStrictBody(req, TreeMutationSchema);
      if (!parsed.ok) return parsed.response;
      return { data: { ok: true, version: await mutateQuestionTreeVersion(sql, ctx.claims, parsed.data) } };
    }

    if (path === 'students/trial') {
      const raw = await req.json().catch(() => null);
      if (!raw) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
      const parsed = GrantTrialSchema.safeParse(raw);
      if (!parsed.success) {
        const fieldErrors = parsed.error.flatten().fieldErrors;
        return NextResponse.json({ error: formatFieldErrors(fieldErrors), details: fieldErrors }, { status: 400 });
      }
      const result = await enterOnboardingPipeline(
        sql,
        {
          scope: 'admin_trial',
          ...parsed.data,
          actorId: ctx.claims.sub,
          actorRole: 'ADMIN',
          hourlyAdminRateLimit: MAX_TRIALS_PER_ADMIN_HOUR,
        },
        baseUrl
      );
      const clock = await getDbVirtualClock(sql);
      const drain = await drainOutboxBatch(sql, clock.now(), 'trial_inline');
      return { data: { ok: true, ...result, drain } };
    }

    if (path === 'clock/fast-forward') {
      const parsed = await parseStrictBody(req, ClockActionSchema);
      if (!parsed.ok) return parsed.response;

      if (parsed.data.action === 'reset') {
        const realNow = await resetDbClock(sql);
        await appendAuditLog(sql, {
          actorId: ctx.claims.sub,
          actorRole: 'ADMIN',
          action: 'VIRTUAL_CLOCK_RESET',
          targetType: 'sim_clock',
          targetId: '1',
          reason: 'Reset demo VirtualClock back to real time',
          diffJson: { virtualNowIso: realNow.toISOString() },
          createdAt: realNow,
        });
        return { data: { ok: true, virtualNowIso: realNow.toISOString(), stepsExecuted: 0 } };
      }

      const currentNow = (await getDbVirtualClock(sql)).now();
      let targetDate: Date;
      if (parsed.data.action === 'advance') {
        targetDate = new Date(currentNow.getTime() + parsed.data.hours * 3_600_000);
      } else {
        const istParts = getLocalClockParts(currentNow, 'Asia/Kolkata');
        const dayOffset = parsed.data.hour * 60 + parsed.data.minute <= istParts.hour * 60 + istParts.minute ? 1 : 0;
        const d = new Date(Date.UTC(istParts.year, istParts.month - 1, istParts.day + dayOffset));
        targetDate = localWallTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), parsed.data.hour, parsed.data.minute, 'Asia/Kolkata');
      }

      const res = await stepFastForwardClock(sql, targetDate);
      await appendAuditLog(sql, {
        actorId: ctx.claims.sub,
        actorRole: 'ADMIN',
        action: 'VIRTUAL_CLOCK_FAST_FORWARD',
        targetType: 'sim_clock',
        targetId: '1',
        reason: `Fast-forward VirtualClock (${parsed.data.action})`,
        diffJson: res,
        createdAt: new Date(res.virtualNowIso),
      });
      return { data: { ok: true, ...res } };
    }

    if (path === 'demo-reset') {
      let reason = 'Admin reset demo snapshot to clean baseline';
      const body = (await req.json().catch(() => null)) as { reason?: unknown } | null;
      if (typeof body?.reason === 'string' && body.reason.trim().length >= 4) {
        reason = body.reason.trim().slice(0, 160);
      }
      return { data: await resetDemoSnapshot(sql, ctx.claims.sub, reason) };
    }

    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  });
}
