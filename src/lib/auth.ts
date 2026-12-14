import { cache } from 'react';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { logServerEvent } from '../core/logger';
import {
  refreshSessionJwtIfNeeded,
  SESSION_MAX_LIFETIME_MS,
  type SessionClaims,
  type UserRole,
  verifyPassword,
  verifySessionJwt,
} from '../core/security';
import { appendAuditLog } from '../db/audit';
import { getDb } from '../db/client';
import { getDbVirtualClock } from '../db/clock-repo';
import { consumeSlidingRateLimit } from '../db/rate-limit';

export const SESSION_COOKIE_NAME = 'org_session';
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_ATTEMPTS = 30;
// Precomputed scrypt dummy hash for constant-time user-not-found resistance
const DUMMY_SCRYPT_HASH =
  'scrypt$16384$8$1$00112233445566778899aabbccddeeff$' + '0'.repeat(128);

export function getAuthSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET (32+ chars) must be set in production');
  }
  return 'dev-local-auth-secret-minimum-32-chars-ok';
}

const USE_SECURE_COOKIES =
  process.env.VERCEL === '1' ||
  process.env.HTTPS === 'true' ||
  (process.env.NEXT_PUBLIC_APP_URL ?? '').startsWith('https://');

export function setSessionCookieOnResponse(
  res: NextResponse,
  jwt: string,
  remainingMaxAgeSec = Math.floor(SESSION_MAX_LIFETIME_MS / 1000)
): void {
  res.cookies.set(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: USE_SECURE_COOKIES,
    path: '/',
    maxAge: Math.max(1, remainingMaxAgeSec),
  });
}

export function clearSessionCookieOnResponse(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: USE_SECURE_COOKIES,
    path: '/',
    maxAge: 0,
  });
}

export interface VerifiedOperatorContext {
  claims: SessionClaims;
  refreshedJwt: string | null;
  remainingMaxAgeSec: number;
}

/**
 * Verifies interactive session cookie against REAL wall-clock time AND live DB state
 * (archived_at, locked_until, token_version, active CRO/Student profile).
 */
export async function getVerifiedSession(
  allowedRoles?: readonly UserRole[]
): Promise<VerifiedOperatorContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const realNow = new Date();
  const secret = getAuthSecret();
  const claims = await verifySessionJwt(rawToken, secret, realNow);
  if (!claims) return null;

  if (allowedRoles && !allowedRoles.includes(claims.role)) {
    return null;
  }

  const sql = getDb();
  const [user] = await sql<{
    id: string;
    role: UserRole;
    token_version: number;
    archived_at: Date | null;
    locked_until: Date | null;
    cro_active: boolean | null;
    student_active: boolean | null;
    parent_active: boolean | null;
  }[]>`
    SELECT
      u.id, u.role, u.token_version, u.archived_at, u.locked_until,
      c.active AS cro_active,
      (s.id IS NOT NULL AND s.archived_at IS NULL) AS student_active,
      (p.id IS NOT NULL) AS parent_active
    FROM users u
    LEFT JOIN cros c ON c.user_id = u.id
    LEFT JOIN students s ON s.user_id = u.id AND s.archived_at IS NULL
    LEFT JOIN parents p ON p.user_id = u.id
    WHERE u.id = ${claims.sub}
    LIMIT 1;
  `;

  if (!user || user.archived_at !== null) return null;
  if (user.role !== claims.role || user.token_version !== claims.tokenVersion) return null;
  if (user.locked_until && user.locked_until.getTime() > realNow.getTime()) return null;
  if (user.role === 'CRO' && user.cro_active !== true) return null;
  if (user.role === 'STUDENT' && user.student_active !== true) return null;
  if (user.role === 'PARENT' && user.parent_active !== true) return null;

  const refreshedJwt = await refreshSessionJwtIfNeeded(claims, secret, realNow);
  const remainingMaxAgeSec = Math.max(
    1,
    Math.floor((claims.issuedAtMs + SESSION_MAX_LIFETIME_MS - realNow.getTime()) / 1000)
  );
  return { claims, refreshedJwt, remainingMaxAgeSec };
}

export async function checkAndIncrementLoginIpLimit(clientIp: string): Promise<boolean> {
  const res = await consumeSlidingRateLimit(getDb(), `login_ip:${clientIp}`, IP_WINDOW_MS, IP_MAX_ATTEMPTS);
  return res.allowed;
}

export const getCachedVerifiedSession = cache(() => getVerifiedSession());

export async function authenticateWithPassword(
  email: string,
  password: string
): Promise<
  | {
      ok: true;
      claims: Omit<SessionClaims, 'issuedAtMs' | 'lastActivityAtMs'>;
      mustChangePassword: boolean;
    }
  | {
      ok: false;
      code: 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED';
      message: string;
    }
> {
  const sql = getDb();
  const realNow = new Date();

  return sql.begin(async (tx) => {
    const [user] = await tx<{
      id: string;
      email: string;
      name: string;
      role: UserRole;
      password_hash: string;
      must_change_password: boolean;
      token_version: number;
      failed_login_count: number;
      locked_until: Date | null;
      archived_at: Date | null;
    }[]>`
      SELECT id, email, name, role, password_hash, must_change_password, token_version, failed_login_count, locked_until, archived_at
      FROM users
      WHERE lower(email) = lower(${email})
      LIMIT 1
      FOR UPDATE;
    `;

    if (!user || user.archived_at !== null) {
      await verifyPassword(password, DUMMY_SCRYPT_HASH);
      return { ok: false as const, code: 'INVALID_CREDENTIALS' as const, message: 'Invalid email or password.' };
    }

    if (user.locked_until && user.locked_until.getTime() > realNow.getTime()) {
      return {
        ok: false as const,
        code: 'ACCOUNT_LOCKED' as const,
        message: 'Account temporarily locked due to repeated failed logins. Contact ops.',
      };
    }

    const passwordOk = await verifyPassword(password, user.password_hash);
    if (!passwordOk) {
      const nextCount = user.failed_login_count + 1;
      const shouldLock = nextCount >= MAX_FAILED_LOGINS;
      const lockedUntil = shouldLock
        ? new Date(realNow.getTime() + LOCKOUT_MINUTES * 60 * 1000)
        : null;

      await tx`
        UPDATE users
        SET failed_login_count = ${nextCount},
            locked_until = ${lockedUntil}
        WHERE id = ${user.id};
      `;

      if (shouldLock && user.role === 'STUDENT') {
        const [studentRow] = await tx<{ id: string }[]>`
          SELECT id FROM students WHERE user_id = ${user.id} AND archived_at IS NULL LIMIT 1;
        `;
        if (studentRow) {
          await tx`
            INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
            VALUES (
              ${studentRow.id},
              'STUDENT_AUTH_LOCKOUT',
              'HIGH',
              ${`Student account locked after ${nextCount} failed login attempts`},
              ${tx.json({ email: user.email, failedCount: nextCount } as never)},
              'open',
              ${realNow}
            )
            ON CONFLICT (student_id, category) WHERE status IN ('open', 'snoozed')
            DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details, status = 'open';
          `;
        }
      }

      logServerEvent('warn', 'auth_failed_login', {
        email: user.email,
        role: user.role,
        failedCount: nextCount,
        locked: shouldLock,
      });

      return {
        ok: false as const,
        code: shouldLock ? ('ACCOUNT_LOCKED' as const) : ('INVALID_CREDENTIALS' as const),
        message: shouldLock
          ? 'Too many failed logins. Account locked for 15 minutes.'
          : 'Invalid email or password.',
      };
    }

    await tx`
      UPDATE users
      SET failed_login_count = 0,
          locked_until = NULL
      WHERE id = ${user.id};
    `;

    let croId: string | null = null;
    let studentId: string | null = null;
    let parentId: string | null = null;

    if (user.role === 'CRO') {
      const [cro] = await tx<{ id: string }[]>`
        SELECT id FROM cros WHERE user_id = ${user.id} AND active = true LIMIT 1;
      `;
      if (!cro) {
        return { ok: false as const, code: 'INVALID_CREDENTIALS' as const, message: 'CRO profile inactive.' };
      }
      croId = cro.id;
    } else if (user.role === 'STUDENT') {
      const [stu] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE user_id = ${user.id} AND archived_at IS NULL LIMIT 1;
      `;
      if (!stu) {
        return { ok: false as const, code: 'INVALID_CREDENTIALS' as const, message: 'Student profile not found.' };
      }
      studentId = stu.id;
    } else if (user.role === 'PARENT') {
      const [par] = await tx<{ id: string }[]>`
        SELECT id FROM parents WHERE user_id = ${user.id} LIMIT 1;
      `;
      if (!par) {
        return { ok: false as const, code: 'INVALID_CREDENTIALS' as const, message: 'Parent profile not linked.' };
      }
      parentId = par.id;
    }

    const clock = await getDbVirtualClock(tx);
    await appendAuditLog(tx, {
      actorId: user.id,
      actorRole: user.role,
      action: 'USER_LOGIN_SUCCESS',
      targetType: 'user',
      targetId: user.id,
      reason: 'Interactive session authenticated',
      diffJson: { role: user.role },
      createdAt: clock.now(),
    });

    return {
      ok: true as const,
      mustChangePassword: user.must_change_password,
      claims: {
        sub: user.id,
        role: user.role,
        email: user.email,
        name: user.name,
        croId,
        studentId,
        parentId,
        tokenVersion: user.token_version,
      },
    };
  });
}
