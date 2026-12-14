import type { Sql } from 'postgres';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  signSessionJwt,
  type UserRole,
  verifyPassword,
} from '@/core/security';
import { appendAuditLog } from '@/db/audit';
import { getDbVirtualClock } from '@/db/clock-repo';
import { dispatchNotification } from '@/features/outbox/channel-dispatcher';
import { drainOutboxBatch } from '@/features/outbox/service';
import { getAuthSecret } from '@/lib/auth';

export async function revokeUserSessionTokenVersion(
  sql: Sql,
  userId: string,
  role: UserRole
): Promise<void> {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET token_version = token_version + 1 WHERE id = ${userId};`;
    await appendAuditLog(tx, {
      actorId: userId,
      actorRole: role,
      action: 'USER_LOGOUT',
      targetType: 'user',
      targetId: userId,
      reason: 'Explicit session logout and token_version revocation',
      diffJson: { role },
      createdAt: now,
    });
  });
}

export async function changeUserPassword(
  sql: Sql,
  claims: { sub: string; role: UserRole; email: string; name: string; croId?: string | null; studentId?: string | null; parentId?: string | null },
  currentPassword: string,
  newPassword: string
): Promise<string> {
  const realNow = new Date();
  const nextHash = await hashPassword(newPassword);

  const updatedTokenVersion = await sql.begin(async (tx) => {
    const [user] = await tx<{ id: string; password_hash: string; token_version: number }[]>`
      SELECT id, password_hash, token_version FROM users WHERE id = ${claims.sub} LIMIT 1 FOR UPDATE;
    `;
    if (!user) {
      const err = new Error('User not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const validCurrent = await verifyPassword(currentPassword, user.password_hash);
    if (!validCurrent) {
      const err = new Error('Current password is incorrect');
      (err as Error & { statusCode?: number }).statusCode = 401;
      throw err;
    }

    const nextVer = user.token_version + 1;
    await tx`
      UPDATE users
      SET password_hash = ${nextHash},
          must_change_password = false,
          token_version = ${nextVer}
      WHERE id = ${user.id};
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'USER_PASSWORD_UPDATED',
      targetType: 'user',
      targetId: user.id,
      reason: 'Updated temporary/active password from portal prompt',
      diffJson: { mustChangePassword: false },
      createdAt: realNow,
    });

    return nextVer;
  });

  return signSessionJwt(
    {
      ...claims,
      tokenVersion: updatedTokenVersion,
    },
    getAuthSecret(),
    realNow
  );
}

export async function requestUserPasswordReset(
  sql: Sql,
  email: string,
  baseUrl: string
): Promise<void> {
  const realNow = new Date();
  const virtualNow = (await getDbVirtualClock(sql)).now();

  let drainedStudent = false;
  let directDispatch: { recipientAddress: string; resetLink: string; idempotencyKey: string } | null = null;

  await sql.begin(async (tx) => {
    const [user] = await tx<{ id: string; email: string; role: string; archived_at: Date | null }[]>`
      SELECT id, email, role, archived_at
      FROM users WHERE lower(email) = lower(${email}) LIMIT 1 FOR UPDATE;
    `;
    if (!user || user.archived_at !== null) return;

    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(realNow.getTime() + 30 * 60 * 1000);
    const resetLink = `${baseUrl}/reset-password/${rawToken}`;

    let studentId: string | null = null;
    let recipientRole: 'PARENT' | 'STUDENT' | 'CRO' = 'PARENT';
    if (user.role === 'STUDENT') {
      const [stu] = await tx<{ id: string }[]>`
        SELECT id FROM students WHERE user_id = ${user.id} AND archived_at IS NULL LIMIT 1;
      `;
      studentId = stu?.id ?? null;
      recipientRole = 'STUDENT';
    } else if (user.role === 'PARENT') {
      const [stu] = await tx<{ id: string }[]>`
        SELECT s.id
        FROM parents p JOIN students s ON s.parent_id = p.id
        WHERE p.user_id = ${user.id} AND s.archived_at IS NULL
        ORDER BY s.created_at DESC LIMIT 1;
      `;
      studentId = stu?.id ?? null;
      recipientRole = 'PARENT';
    }

    await tx`
      UPDATE onboarding_tokens
      SET expires_at = created_at
      WHERE user_id = ${user.id}
        AND purpose = 'password_reset'
        AND used_at IS NULL
        AND expires_at > ${realNow};
    `;

    await tx`
      INSERT INTO onboarding_tokens (student_id, user_id, purpose, token_hash, expires_at, created_at)
      VALUES (${studentId}, ${user.id}, 'password_reset', ${tokenHash}, ${expiresAt}, ${realNow});
    `;

    if (studentId) {
      drainedStudent = true;
      await tx`
        INSERT INTO outbox_jobs (
          student_id, job_type, expected_stage, channel_fallback_chain,
          channel_attempt_index, recipient_role, payload, status, attempts,
          max_attempts, run_at, created_at, dedup_key
        )
        VALUES (
          ${studentId}, 'PASSWORD_RESET_LINK', 'ANY', '["email"]'::jsonb, 0, ${recipientRole},
          ${tx.json({ link: resetLink, bypassQuietHours: true } as never)},
          'queued', 0, 3, ${virtualNow}, ${virtualNow},
          ${`pw_reset:${user.id}:${realNow.getTime()}`}
        );
      `;
    } else {
      directDispatch = {
        recipientAddress: user.email,
        resetLink,
        idempotencyKey: `pw_reset_${user.id}_${realNow.getTime()}`,
      };
    }

    await appendAuditLog(tx, {
      actorId: user.id,
      actorRole: user.role as UserRole,
      action: 'PASSWORD_RESET_REQUESTED',
      targetType: 'user',
      targetId: user.id,
      reason: 'User requested password reset link',
      diffJson: { hasOutboxStudentContext: Boolean(studentId) },
      createdAt: realNow,
    });
  });

  if (drainedStudent) {
    await drainOutboxBatch(sql, virtualNow, 'pw_reset_inline');
  } else if (directDispatch) {
    const d = directDispatch as { recipientAddress: string; resetLink: string; idempotencyKey: string };
    await dispatchNotification({
      channel: 'email',
      recipientAddress: d.recipientAddress,
      subject: 'Reset Your Portal Password',
      body: `Use this single-use password reset link (expires in 30 minutes): ${d.resetLink}`,
      idempotencyKey: d.idempotencyKey,
      useRealResend:
        process.env.ENABLE_REAL_RESEND === 'true' && Boolean(process.env.RESEND_API_KEY?.trim()),
    });
  }
}

export async function completeUserPasswordReset(
  sql: Sql,
  token: string,
  newPassword: string
): Promise<void> {
  const realNow = new Date();
  const tokenHash = hashToken(token);
  const newHash = await hashPassword(newPassword);

  await sql.begin(async (tx) => {
    const [tok] = await tx<{ id: string; user_id: string | null; expires_at: Date; used_at: Date | null }[]>`
      SELECT id, user_id, expires_at, used_at
      FROM onboarding_tokens
      WHERE token_hash = ${tokenHash} AND purpose = 'password_reset'
      LIMIT 1 FOR UPDATE;
    `;

    if (!tok || !tok.user_id) {
      const err = new Error('Invalid or unknown password reset link');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (tok.used_at !== null) {
      const err = new Error('This password reset link has already been used');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    if (tok.expires_at.getTime() <= realNow.getTime()) {
      const err = new Error('This password reset link has expired. Request a new one.');
      (err as Error & { statusCode?: number }).statusCode = 410;
      throw err;
    }

    await tx`UPDATE onboarding_tokens SET used_at = ${realNow} WHERE id = ${tok.id};`;

    const [updated] = await tx<{ id: string; role: UserRole }[]>`
      UPDATE users
      SET password_hash = ${newHash},
          must_change_password = false,
          failed_login_count = 0,
          locked_until = NULL,
          token_version = token_version + 1
      WHERE id = ${tok.user_id} AND archived_at IS NULL
      RETURNING id, role;
    `;

    if (!updated) {
      const err = new Error('Account is inactive or archived');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    await appendAuditLog(tx, {
      actorId: updated.id,
      actorRole: updated.role,
      action: 'PASSWORD_RESET_COMPLETED',
      targetType: 'user',
      targetId: updated.id,
      reason: 'Completed single-use password reset',
      diffJson: { mustChangePassword: false },
      createdAt: realNow,
    });
  });
}
