import { NextRequest, NextResponse } from 'next/server';
import { z, type ZodTypeAny } from 'zod';
import { logServerEvent } from '../core/logger';
import type { UserRole } from '../core/security';
import { getVerifiedSession, setSessionCookieOnResponse, type VerifiedOperatorContext } from './auth';

export async function requireRouteSession(allowedRoles?: readonly UserRole[]) {
  const ctx = await getVerifiedSession(allowedRoles);
  if (!ctx) {
    return { ok: false as const, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  return { ok: true as const, ctx };
}

export function jsonWithSessionRefresh(
  data: unknown,
  refreshedJwt: string | null,
  remainingMaxAgeSec?: number,
  status = 200
): NextResponse {
  const res = NextResponse.json(data, { status });
  if (refreshedJwt) {
    setSessionCookieOnResponse(res, refreshedJwt, remainingMaxAgeSec);
  }
  return res;
}

export function errorToResponse(err: unknown): NextResponse {
  const e = err as Error & { statusCode?: number };
  const status = e?.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
  if (status >= 500) {
    logServerEvent('error', 'api_unhandled_error', { err });
  }
  const message = status < 500 ? e.message : 'Internal server error';
  return NextResponse.json({ error: message }, { status });
}

export async function parseStrictBody<S extends ZodTypeAny>(
  req: NextRequest,
  schema: S
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 }),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

export function requireUuidParam(id: string | undefined, label = 'id'): string {
  if (!id || !z.string().uuid().safeParse(id).success) {
    const err = new Error(`Invalid ${label}`);
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  return id;
}

export async function withAuthRoute(
  allowedRoles: readonly UserRole[],
  fn: (ctx: VerifiedOperatorContext) => Promise<{ data: unknown; status?: number } | NextResponse>
): Promise<NextResponse> {
  const auth = await requireRouteSession(allowedRoles);
  if (!auth.ok) return auth.response;
  try {
    const result = await fn(auth.ctx);
    if (result instanceof NextResponse) return result;
    return jsonWithSessionRefresh(
      result.data,
      auth.ctx.refreshedJwt,
      auth.ctx.remainingMaxAgeSec,
      result.status ?? 200
    );
  } catch (err) {
    return errorToResponse(err);
  }
}
