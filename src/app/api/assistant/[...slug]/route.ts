import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { projectOntologyForRole } from '@/core/ontology-guard';
import { SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import { runRoleScopedCopilotTurn } from '@/features/assistant/service';
import { parseStrictBody, withAuthRoute } from '@/lib/http';

export const dynamic = 'force-dynamic';

const ChatRequestSchema = z.object({ prompt: SafeShortTextSchema(2, 600) }).strict();

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  if (slug.join('/') !== 'manifest') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['ADMIN', 'CRO', 'STUDENT', 'PARENT'], async (ctx) => ({
    data: projectOntologyForRole(ctx.claims.role),
  }));
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  if (slug.join('/') !== 'chat') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return withAuthRoute(['ADMIN', 'CRO', 'STUDENT', 'PARENT'], async (ctx) => {
    const parsed = await parseStrictBody(req, ChatRequestSchema);
    if (!parsed.ok) return parsed.response;
    return { data: await runRoleScopedCopilotTurn(getDb(), ctx.claims, parsed.data.prompt) };
  });
}
