import { SignJWT, jwtVerify } from 'jose';

export type UserRole = 'ADMIN' | 'CRO' | 'PARENT' | 'STUDENT';

export interface SessionClaims {
  sub: string;
  role: UserRole;
  email: string;
  name: string;
  croId?: string | null;
  studentId?: string | null;
  parentId?: string | null;
  tokenVersion: number;
  lastActivityAtMs: number;
  issuedAtMs: number;
}

export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const SESSION_MAX_LIFETIME_MS = 8 * 60 * 60 * 1000; // 8 hours
export const SESSION_REFRESH_THRESHOLD_MS = 5 * 60 * 1000; // Refresh cookie if >5m since lastActivity
const ALLOWED_ROLES = new Set<UserRole>(['ADMIN', 'CRO', 'PARENT', 'STUDENT']);

function assertValidJwtSecret(secret: string): Uint8Array {
  if (!secret || secret.length < 32) {
    throw new Error('AUTH_SECRET must be at least 32 characters');
  }
  return new TextEncoder().encode(secret);
}

/**
 * Edge-safe JWT session signing. Always validated against REAL wall-clock time
 * so VirtualClock fast-forwarding never expires the operator's active session.
 */
export async function signSessionJwt(
  claims: Omit<SessionClaims, 'issuedAtMs' | 'lastActivityAtMs' | 'tokenVersion'> & {
    tokenVersion?: number;
    issuedAtMs?: number;
    lastActivityAtMs?: number;
  },
  secret: string,
  realNow: Date = new Date()
): Promise<string> {
  const key = assertValidJwtSecret(secret);
  const nowMs = realNow.getTime();
  const issuedAtMs = claims.issuedAtMs ?? nowMs;
  const lastActivityAtMs = claims.lastActivityAtMs ?? nowMs;
  const tokenVersion = claims.tokenVersion ?? 1;
  const expSeconds = Math.ceil((issuedAtMs + SESSION_MAX_LIFETIME_MS) / 1000);

  return new SignJWT({
    role: claims.role,
    email: claims.email,
    name: claims.name,
    croId: claims.croId ?? null,
    studentId: claims.studentId ?? null,
    parentId: claims.parentId ?? null,
    tokenVersion,
    lastActivityAtMs,
    issuedAtMs,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt(Math.floor(issuedAtMs / 1000))
    .setExpirationTime(expSeconds)
    .sign(key);
}

export function shouldRefreshSession(claims: SessionClaims, realNow: Date = new Date()): boolean {
  return realNow.getTime() - claims.lastActivityAtMs >= SESSION_REFRESH_THRESHOLD_MS;
}

/**
 * Slides idle timeout forward while enforcing BOTH idle expiry and 8h absolute ceiling.
 */
export async function refreshSessionJwtIfNeeded(
  claims: SessionClaims,
  secret: string,
  realNow: Date = new Date()
): Promise<string | null> {
  const nowMs = realNow.getTime();
  if (nowMs - claims.lastActivityAtMs > SESSION_IDLE_TIMEOUT_MS) {
    return null;
  }
  if (nowMs - claims.issuedAtMs >= SESSION_MAX_LIFETIME_MS) {
    return null;
  }
  if (!shouldRefreshSession(claims, realNow)) {
    return null;
  }
  return signSessionJwt(
    {
      sub: claims.sub,
      role: claims.role,
      email: claims.email,
      name: claims.name,
      croId: claims.croId ?? null,
      studentId: claims.studentId ?? null,
      parentId: claims.parentId ?? null,
      tokenVersion: claims.tokenVersion,
      issuedAtMs: claims.issuedAtMs,
      lastActivityAtMs: nowMs,
    },
    secret,
    realNow
  );
}

export async function verifySessionJwt(
  token: string,
  secret: string,
  realNow: Date = new Date()
): Promise<SessionClaims | null> {
  try {
    const key = assertValidJwtSecret(secret);
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      currentDate: realNow,
    });
    const sub = payload.sub;
    const role = payload.role;
    const email = payload.email;
    const name = payload.name;
    const tokenVersion = Number(payload.tokenVersion);
    const lastActivityAtMs = Number(payload.lastActivityAtMs);
    const issuedAtMs = Number(payload.issuedAtMs);

    if (
      typeof sub !== 'string' ||
      !sub ||
      typeof role !== 'string' ||
      !ALLOWED_ROLES.has(role as UserRole) ||
      typeof email !== 'string' ||
      !email ||
      typeof name !== 'string' ||
      !name ||
      !Number.isInteger(tokenVersion) ||
      tokenVersion < 1 ||
      !Number.isFinite(lastActivityAtMs) ||
      !Number.isFinite(issuedAtMs)
    ) {
      return null;
    }

    const croId = typeof payload.croId === 'string' ? payload.croId : null;
    const studentId = typeof payload.studentId === 'string' ? payload.studentId : null;
    const parentId = typeof payload.parentId === 'string' ? payload.parentId : null;

    if (role === 'CRO' && !croId) return null;
    if (role === 'STUDENT' && !studentId) return null;
    if (role === 'PARENT' && !parentId) return null;

    const nowMs = realNow.getTime();
    // Reject future clock skew > 60s
    if (issuedAtMs - nowMs > 60_000 || lastActivityAtMs - nowMs > 60_000) {
      return null;
    }
    if (nowMs - lastActivityAtMs > SESSION_IDLE_TIMEOUT_MS) {
      return null;
    }
    if (nowMs - issuedAtMs > SESSION_MAX_LIFETIME_MS) {
      return null;
    }

    return {
      sub,
      role: role as UserRole,
      email,
      name,
      croId,
      studentId,
      parentId,
      tokenVersion,
      lastActivityAtMs,
      issuedAtMs,
    };
  } catch {
    return null;
  }
}
