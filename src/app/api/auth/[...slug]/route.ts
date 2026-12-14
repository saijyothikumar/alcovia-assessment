import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { signSessionJwt } from '@/core/security';
import { EmailSchema, LoginSchema, SafeShortTextSchema } from '@/core/validators';
import { getDb } from '@/db/client';
import {
  changeUserPassword,
  completeUserPasswordReset,
  requestUserPasswordReset,
  revokeUserSessionTokenVersion,
} from '@/features/auth/service';
import {
  authenticateWithPassword,
  checkAndIncrementLoginIpLimit,
  clearSessionCookieOnResponse,
  getAuthSecret,
  getVerifiedSession,
  setSessionCookieOnResponse,
} from '@/lib/auth';
import { errorToResponse, jsonWithSessionRefresh, parseStrictBody, requireRouteSession } from '@/lib/http';

export const dynamic = 'force-dynamic';

const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(6).max(128),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
  })
  .strict();

const ResetSchema = z
  .object({
    token: SafeShortTextSchema(20, 128),
    newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
  })
  .strict();

const ForgotSchema = z.object({ email: EmailSchema }).strict();

function getTrustedIp(req: NextRequest): string | null {
  return (
    req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip')?.trim() ||
    null
  );
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  if (slug.join('/') !== 'session') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const ctx = await getVerifiedSession();
  if (!ctx) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 200 });
  }
  return jsonWithSessionRefresh(
    {
      authenticated: true,
      user: {
        id: ctx.claims.sub,
        role: ctx.claims.role,
        email: ctx.claims.email,
        name: ctx.claims.name,
        croId: ctx.claims.croId ?? null,
        studentId: ctx.claims.studentId ?? null,
      },
    },
    ctx.refreshedJwt,
    ctx.remainingMaxAgeSec
  );
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  const action = slug.join('/');

  try {
    if (action === 'logout') {
      try {
        const ctx = await getVerifiedSession();
        if (ctx) await revokeUserSessionTokenVersion(getDb(), ctx.claims.sub, ctx.claims.role);
      } catch {
        // Always clear cookie even if DB revocation fails transiently
      }
      const res = NextResponse.json({ ok: true });
      clearSessionCookieOnResponse(res);
      return res;
    }

    if (action === 'login') {
      const trustedIp = getTrustedIp(req);
      if (trustedIp && !(await checkAndIncrementLoginIpLimit(trustedIp))) {
        return NextResponse.json({ error: 'Too many login attempts from this IP. Please wait 10 minutes.' }, { status: 429 });
      }
      const parsed = await parseStrictBody(req, LoginSchema);
      if (!parsed.ok) return parsed.response;

      if (!trustedIp) {
        const localBucket = `local:${crypto.createHash('sha256').update(parsed.data.email.toLowerCase()).digest('hex').slice(0, 16)}`;
        if (!(await checkAndIncrementLoginIpLimit(localBucket))) {
          return NextResponse.json({ error: 'Too many login attempts for this account bucket. Please wait 10 minutes.' }, { status: 429 });
        }
      }

      const auth = await authenticateWithPassword(parsed.data.email, parsed.data.password);
      if (!auth.ok) {
        return NextResponse.json(
          { error: auth.message, code: auth.code },
          { status: auth.code === 'ACCOUNT_LOCKED' ? 423 : 401 }
        );
      }
      const jwt = await signSessionJwt(auth.claims, getAuthSecret(), new Date());
      const res = NextResponse.json({
        ok: true,
        user: {
          id: auth.claims.sub,
          role: auth.claims.role,
          email: auth.claims.email,
          name: auth.claims.name,
          croId: auth.claims.croId ?? null,
          studentId: auth.claims.studentId ?? null,
          parentId: auth.claims.parentId ?? null,
          mustChangePassword: auth.mustChangePassword,
        },
      });
      setSessionCookieOnResponse(res, jwt);
      return res;
    }

    if (action === 'forgot-password') {
      const trustedIp = getTrustedIp(req);
      if (trustedIp && !(await checkAndIncrementLoginIpLimit(`reset:${trustedIp}`))) {
        return NextResponse.json({ error: 'Too many reset requests. Please try again later.' }, { status: 429 });
      }
      const parsed = await parseStrictBody(req, ForgotSchema);
      if (!parsed.ok) return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 });

      if (!trustedIp && !(await checkAndIncrementLoginIpLimit(`reset_email:${parsed.data.email}`))) {
        return NextResponse.json({ error: 'Too many reset requests for this account. Please wait 10 minutes.' }, { status: 429 });
      }
      const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || req.nextUrl.origin;
      await requestUserPasswordReset(getDb(), parsed.data.email, baseUrl);
      return NextResponse.json({
        ok: true,
        message: 'If an active account matches that email, a password reset link has been sent.',
      });
    }

    if (action === 'reset-password') {
      const parsed = await parseStrictBody(req, ResetSchema);
      if (!parsed.ok) return parsed.response;
      await completeUserPasswordReset(getDb(), parsed.data.token, parsed.data.newPassword);
      return NextResponse.json({ ok: true });
    }

    if (action === 'change-password') {
      const auth = await requireRouteSession();
      if (!auth.ok) return auth.response;
      const parsed = await parseStrictBody(req, ChangePasswordSchema);
      if (!parsed.ok) return parsed.response;
      if (parsed.data.currentPassword === parsed.data.newPassword) {
        return NextResponse.json(
          { error: 'New password must differ from current temporary password' },
          { status: 400 }
        );
      }
      const refreshedJwt = await changeUserPassword(
        getDb(),
        auth.ctx.claims,
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      const res = NextResponse.json({ ok: true, role: auth.ctx.claims.role });
      setSessionCookieOnResponse(res, refreshedJwt);
      return res;
    }

    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return errorToResponse(err);
  }
}
