import { NextRequest, NextResponse } from 'next/server';
import { logServerEvent } from '@/core/logger';
import { verifyHmacSignature } from '@/core/security';
import { RazorpayWebhookSchema, SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import { getDbVirtualClock } from '@/db/clock-repo';
import { drainOutboxBatch } from '@/features/outbox/service';
import { enterOnboardingPipeline } from '@/features/triggers/service';
import { errorToResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';

function getWebhookSecret(): string {
  const s = process.env.WEBHOOK_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('WEBHOOK_SECRET (16+ chars) must be configured in production');
  }
  return 'dev-local-webhook-secret';
}

function resolveAppBaseUrl(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return req.nextUrl.origin;
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature') ?? '';

    if (!verifyHmacSignature(rawBody, signature, getWebhookSecret())) {
      logServerEvent('warn', 'razorpay_webhook_invalid_signature', {});
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const parsed = RazorpayWebhookSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Webhook validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const rawHeaderEventId = req.headers.get('x-razorpay-event-id');
    let validatedHeaderEventId: string | undefined;
    if (rawHeaderEventId !== null) {
      const hdrCheck = SafeShortTextSchema(4, 100).safeParse(rawHeaderEventId);
      if (!hdrCheck.success) {
        return NextResponse.json({ error: 'Invalid x-razorpay-event-id header' }, { status: 400 });
      }
      validatedHeaderEventId = hdrCheck.data;
    }

    const entity = parsed.data.payload.payment.entity;
    const idempotencyKey = parsed.data.event_id || validatedHeaderEventId || entity.id;

    const sql = getDb();
    const result = await enterOnboardingPipeline(
      sql,
      {
        scope: 'razorpay',
        idempotencyKey,
        studentName: entity.notes.student_name,
        parentName: entity.notes.parent_name,
        parentPhone: entity.notes.parent_phone,
        parentEmail: entity.notes.parent_email,
        studentPhone: entity.notes.student_phone ?? '',
        timezone: entity.notes.timezone,
        buyerRole: entity.notes.buyer_role,
        paymentId: entity.id,
        actorId: 'razorpay-webhook',
        actorRole: 'SYSTEM',
        reason: `Razorpay payment.captured (${entity.id})`,
      },
      resolveAppBaseUrl(req)
    );

    const clock = await getDbVirtualClock(sql);
    const drain = await drainOutboxBatch(sql, clock.now(), 'webhook_inline');
    // Never return ephemeralOnboardingLink in webhook responses
    return NextResponse.json(
      {
        ok: true,
        studentId: result.studentId,
        stage: result.stage,
        deduplicated: result.deduplicated,
        upgradedTrialToPaid: result.upgradedTrialToPaid,
        drain,
      },
      { status: 200 }
    );
  } catch (err) {
    return errorToResponse(err);
  }
}
