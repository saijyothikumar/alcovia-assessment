import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { EmailSchema, NO_CONTROL_CHARS, SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import { createSupportTicket, listSupportTickets, resolveSupportTicket } from '@/features/profile/service';
import { getVerifiedSession } from '@/lib/auth';
import { errorToResponse, parseStrictBody, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const CreateTicketSchema = z
  .object({
    name: SafeShortTextSchema(2, 80),
    email: EmailSchema,
    subject: SafeShortTextSchema(3, 120),
    message: z.string().trim().min(5).max(500).regex(NO_CONTROL_CHARS, 'Control characters are not allowed'),
  })
  .strict();

const ResolveTicketSchema = z
  .object({
    ticketId: z.string().uuid(),
    status: z.enum(['in_progress', 'resolved']),
    resolutionNote: z.string().trim().min(3).max(240).regex(NO_CONTROL_CHARS),
  })
  .strict();

export async function GET() {
  return withAuthRoute(['ADMIN', 'CRO'], async () => ({
    data: { tickets: await listSupportTickets(getDb()) },
  }));
}

export async function POST(req: NextRequest) {
  const parsed = await parseStrictBody(req, CreateTicketSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const ctx = await getVerifiedSession().catch(() => null);
    const ticketId = await createSupportTicket(getDb(), ctx?.claims ?? null, parsed.data);
    return NextResponse.json({
      ok: true,
      ticketId,
      message: 'Support request sent to our team. We will reply shortly.',
    });
  } catch (err) {
    return errorToResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  return withAuthRoute(['ADMIN', 'CRO'], async (ctx) => {
    const parsed = await parseStrictBody(req, ResolveTicketSchema);
    if (!parsed.ok) return parsed.response;
    await resolveSupportTicket(getDb(), ctx.claims, parsed.data);
    return { data: { ok: true } };
  });
}
