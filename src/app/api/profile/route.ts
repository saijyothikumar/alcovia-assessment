import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { E164PhoneSchema, EmailSchema, NO_CONTROL_CHARS, SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import { getUserProfile, requestStudentParentChange, updateUserProfile } from '@/features/profile/service';
import { parseStrictBody, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const ProfilePatchSchema = z
  .object({
    name: SafeShortTextSchema(2, 80).optional(),
    phone: z.union([E164PhoneSchema, z.literal('')]).optional(),
    accessibility: z
      .object({
        highContrast: z.boolean(),
        largeText: z.boolean(),
        reducedMotion: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

const ParentChangeRequestSchema = z
  .object({
    proposedParentName: SafeShortTextSchema(2, 80),
    proposedParentPhone: E164PhoneSchema,
    proposedParentEmail: EmailSchema,
    relationship: z.enum(['parent', 'guardian']).default('parent'),
    reason: z.string().trim().min(5).max(240).regex(NO_CONTROL_CHARS, 'Control characters are not allowed'),
  })
  .strict();

export async function GET() {
  return withAuthRoute(['ADMIN', 'CRO', 'PARENT', 'STUDENT'], async (ctx) => ({
    data: { profile: await getUserProfile(getDb(), ctx.claims) },
  }));
}

export async function PATCH(req: NextRequest) {
  return withAuthRoute(['ADMIN', 'CRO', 'PARENT', 'STUDENT'], async (ctx) => {
    const parsed = await parseStrictBody(req, ProfilePatchSchema);
    if (!parsed.ok) return parsed.response;
    await updateUserProfile(getDb(), ctx.claims, parsed.data);
    return { data: { ok: true } };
  });
}

export async function POST(req: NextRequest) {
  return withAuthRoute(['STUDENT'], async (ctx) => {
    if (!ctx.claims.studentId) {
      return NextResponse.json({ error: 'No student profile linked' }, { status: 400 });
    }
    const parsed = await parseStrictBody(req, ParentChangeRequestSchema);
    if (!parsed.ok) return parsed.response;
    const requestId = await requestStudentParentChange(getDb(), ctx.claims, ctx.claims.studentId, parsed.data);
    return { data: { ok: true, requestId } };
  });
}
