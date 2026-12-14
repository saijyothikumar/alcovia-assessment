import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  E164PhoneSchema,
  EmailSchema,
  OptionalE164PhoneSchema,
  OptionalEmailSchema,
  SafeShortTextSchema,
  TimezoneSchema,
} from '@/core/validators';
import { getDb } from '@/db/client';
import { getDbVirtualClock } from '@/db/clock-repo';
import { getSandboxFeed } from '@/features/admin-ops/config-service';
import { drainOutboxBatch } from '@/features/outbox/service';
import { enterOnboardingPipeline } from '@/features/triggers/service';
import { parseStrictBody, requireUuidParam, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const SandboxWebhookSchema = z
  .object({
    eventId: SafeShortTextSchema(4, 100),
    paymentId: SafeShortTextSchema(4, 80),
    studentName: SafeShortTextSchema(2, 80),
    parentName: SafeShortTextSchema(2, 80),
    parentPhone: E164PhoneSchema,
    parentEmail: EmailSchema,
    studentPhone: OptionalE164PhoneSchema.default(''),
    studentEmail: OptionalEmailSchema.default(''),
    timezone: TimezoneSchema.default('Asia/Kolkata'),
    faultFlags: z
      .object({
        forceFailChannels: z.array(z.enum(['whatsapp', 'sms', 'email'])).optional(),
        forceBounceEmail: z.boolean().optional(),
        forceInvalidPhone: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function GET(req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  if ((await context.params).slug.join('/') !== 'feed') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['ADMIN'], async () => {
    const rawId = req.nextUrl.searchParams.get('studentId');
    const studentId = rawId ? requireUuidParam(rawId, 'studentId') : null;
    return { data: await getSandboxFeed(getDb(), studentId) };
  });
}

export async function POST(req: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  if ((await context.params).slug.join('/') !== 'trigger-webhook') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['ADMIN'], async (ctx) => {
    const parsed = await parseStrictBody(req, SandboxWebhookSchema);
    if (!parsed.ok) return parsed.response;

    const sql = getDb();
    const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || req.nextUrl.origin;
    const result = await enterOnboardingPipeline(
      sql,
      {
        scope: 'razorpay',
        paymentId: parsed.data.paymentId,
        idempotencyKey: parsed.data.eventId,
        studentName: parsed.data.studentName,
        parentName: parsed.data.parentName,
        parentPhone: parsed.data.parentPhone,
        parentEmail: parsed.data.parentEmail,
        studentPhone: parsed.data.studentPhone,
        studentEmail: parsed.data.studentEmail,
        timezone: parsed.data.timezone,
        actorId: ctx.claims.sub,
        actorRole: 'ADMIN',
        reason: `Sandbox webhook (${parsed.data.paymentId})`,
        faultFlags: parsed.data.faultFlags,
      },
      baseUrl
    );
    const clock = await getDbVirtualClock(sql);
    const drain = await drainOutboxBatch(sql, clock.now(), 'sandbox_inline');
    return { data: { ok: true, ...result, drain } };
  });
}
