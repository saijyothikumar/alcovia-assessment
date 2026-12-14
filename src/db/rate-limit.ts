import type { Sql, TransactionSql } from 'postgres';
import { hashToken } from '../core/security';

/**
 * Shared sliding-window rate limiter backed by PostgreSQL `auth_rate_limits`.
 * Returns the updated attempt count and whether the caller exceeded `maxAttempts`.
 */
export async function consumeSlidingRateLimit(
  db: Sql | TransactionSql,
  rawKey: string,
  windowMs: number,
  maxAttempts: number,
  now = new Date()
): Promise<{ attemptCount: number; allowed: boolean }> {
  const keyHash = hashToken(rawKey);
  const windowCutoff = new Date(now.getTime() - windowMs);

  const [row] = await db<{ attempt_count: number }[]>`
    INSERT INTO auth_rate_limits (ip_hash, attempt_count, window_start)
    VALUES (${keyHash}, 1, ${now})
    ON CONFLICT (ip_hash) DO UPDATE
      SET attempt_count = CASE
            WHEN auth_rate_limits.window_start < ${windowCutoff} THEN 1
            ELSE auth_rate_limits.attempt_count + 1
          END,
          window_start = CASE
            WHEN auth_rate_limits.window_start < ${windowCutoff} THEN ${now}
            ELSE auth_rate_limits.window_start
          END
    RETURNING attempt_count;
  `;

  const attemptCount = row?.attempt_count ?? 1;
  return { attemptCount, allowed: attemptCount <= maxAttempts };
}
