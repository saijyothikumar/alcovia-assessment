import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { E164PhoneSchema, EmailSchema, SafeShortTextSchema, TimezoneSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import {
  addStudentGuardian,
  getParentPortalOverview,
  removeStudentGuardian,
  updateParentFamilySettings,
  updateStudentGuardian,
} from '@/features/parent-portal/service';
import { parseStrictBody, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const UpdateProfileSchema = z
  .object({
    studentId: z.string().uuid(),
    name: SafeShortTextSchema(2, 80),
    phone: E164PhoneSchema,
    timezone: TimezoneSchema,
    preferredChannel: z.enum(['whatsapp', 'sms', 'email']).optional(),
    quietHoursOverride: z
      .object({ startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(0).max(23) })
      .strict()
      .nullable(),
  })
  .strict();

const AddGuardianSchema = z
  .object({
    studentId: z.string().uuid(),
    name: SafeShortTextSchema(2, 80),
    phone: E164PhoneSchema,
    email: EmailSchema,
    relationship: z.enum(['parent', 'guardian']),
  })
  .strict();

const EditGuardianSchema = z
  .object({
    studentId: z.string().uuid(),
    guardianLinkId: z.string().uuid(),
    name: SafeShortTextSchema(2, 80),
    phone: E164PhoneSchema,
    relationship: z.enum(['parent', 'guardian']),
  })
  .strict();

const RemoveGuardianSchema = z
  .object({ studentId: z.string().uuid(), guardianLinkId: z.string().uuid() })
  .strict();

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  if (slug.join('/') !== 'overview') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const studentId = req.nextUrl.searchParams.get('studentId');
  if (studentId && !z.string().uuid().safeParse(studentId).success) {
    return NextResponse.json({ error: 'Invalid studentId' }, { status: 400 });
  }
  return withAuthRoute(['PARENT', 'ADMIN'], async (ctx) => ({
    data: await getParentPortalOverview(getDb(), ctx.claims, studentId),
  }));
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const path = (await context.params).slug.join('/');
  return withAuthRoute(['PARENT', 'ADMIN'], async (ctx) => {
    if (path === 'profile') {
      const parsed = await parseStrictBody(req, UpdateProfileSchema);
      if (!parsed.ok) return parsed.response;
      return { data: await updateParentFamilySettings(getDb(), ctx.claims, parsed.data) };
    }
    if (path === 'guardians') {
      const parsed = await parseStrictBody(req, AddGuardianSchema);
      if (!parsed.ok) return parsed.response;
      return { data: await addStudentGuardian(getDb(), ctx.claims, parsed.data) };
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  if ((await context.params).slug.join('/') !== 'guardians') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['PARENT', 'ADMIN'], async (ctx) => {
    const parsed = await parseStrictBody(req, EditGuardianSchema);
    if (!parsed.ok) return parsed.response;
    return { data: await updateStudentGuardian(getDb(), ctx.claims, parsed.data) };
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  if ((await context.params).slug.join('/') !== 'guardians') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['PARENT', 'ADMIN'], async (ctx) => {
    const parsed = await parseStrictBody(req, RemoveGuardianSchema);
    if (!parsed.ok) return parsed.response;
    return { data: await removeStudentGuardian(getDb(), ctx.claims, parsed.data.studentId, parsed.data.guardianLinkId) };
  });
}
