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
import { requestFreshParentFormLink, submitParentOnboardingForm } from '@/features/parent-onboarding/service';
import { errorToResponse, parseStrictBody } from '@/lib/http';

export const dynamic = 'force-dynamic';

const ParentFormSchema = z
  .object({
    studentName: SafeShortTextSchema(2, 80),
    studentPhone: OptionalE164PhoneSchema.default(''),
    studentEmail: OptionalEmailSchema.default(''),
    grade: SafeShortTextSchema(1, 20),
    timezone: TimezoneSchema.default('Asia/Kolkata'),
    preferredChannel: z.enum(['whatsapp', 'sms', 'email']).optional(),
    coGuardian: z
      .object({ name: SafeShortTextSchema(2, 80), phone: E164PhoneSchema, email: EmailSchema })
      .strict()
      .optional(),
    consentAccepted: z.literal(true),
  })
  .strict();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string; action?: string[] }> }
) {
  const { token, action } = await context.params;
  if (!token || token.length < 20 || token.length > 128) {
    return NextResponse.json({ error: 'Invalid onboarding token' }, { status: 400 });
  }

  const subAction = action?.join('/') ?? '';
  const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || req.nextUrl.origin;

  try {
    if (subAction === 'request-fresh') {
      return NextResponse.json(await requestFreshParentFormLink(getDb(), token, baseUrl));
    }
    if (subAction === '') {
      const parsed = await parseStrictBody(req, ParentFormSchema);
      if (!parsed.ok) return parsed.response;
      const res = await submitParentOnboardingForm(getDb(), token, parsed.data, baseUrl);
      return NextResponse.json({ ok: true, studentId: res.studentId, stage: res.stage, apkReady: Boolean(res.apkLink) });
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return errorToResponse(err);
  }
}
