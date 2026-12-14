import type { Sql, TransactionSql } from 'postgres';
import { canonicalJson, computeAuditEntryHash } from '../core/security';

export interface AppendAuditInput {
  actorId: string;
  actorRole: 'ADMIN' | 'CRO' | 'STUDENT' | 'SYSTEM' | 'PARENT';
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  diffJson?: unknown;
  createdAt: Date;
}

const AUDIT_LOCK_KEY = 42081002;

function getAuditSecret(): string {
  const s = process.env.AUDIT_HMAC_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUDIT_HMAC_SECRET (16+ chars) must be set in production');
  }
  return 'dev-seed-audit-hmac-secret-change-me';
}

async function insertAuditRow(
  tx: TransactionSql,
  input: AppendAuditInput
): Promise<{ id: string; entryHash: string }> {
  await tx`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_KEY});`;

  const [lastRow] = await tx<{ entry_hash: string }[]>`
    SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  `;
  const prevHash = lastRow?.entry_hash ?? 'GENESIS';
  const createdAtIso = input.createdAt.toISOString();
  const diffNormalized =
    input.diffJson === undefined ? null : JSON.parse(canonicalJson(input.diffJson));

  const entryHash = computeAuditEntryHash(
    {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      diffJson: diffNormalized,
      createdAtIso,
    },
    prevHash,
    getAuditSecret()
  );

  const realNow = new Date();
  const [inserted] = await tx<{ id: string }[]>`
    INSERT INTO audit_logs (
      actor_id, actor_role, action, target_type, target_id, reason, diff_json,
      prev_hash, entry_hash, created_at, real_created_at
    )
    VALUES (
      ${input.actorId},
      ${input.actorRole},
      ${input.action},
      ${input.targetType},
      ${input.targetId},
      ${input.reason},
      ${tx.json(diffNormalized as never)},
      ${prevHash},
      ${entryHash},
      ${input.createdAt},
      ${realNow}
    )
    RETURNING id::text AS id;
  `;

  return { id: inserted?.id ?? '0', entryHash };
}

/**
 * Appends a tamper-evident hash-chained row to audit_logs.
 * Automatically starts a transaction if passed the root Sql pool so pg_advisory_xact_lock
 * never releases prematurely under autocommit.
 */
export async function appendAuditLog(
  sqlOrTx: TransactionSql | Sql,
  input: AppendAuditInput
): Promise<{ id: string; entryHash: string }> {
  if ('begin' in sqlOrTx && typeof sqlOrTx.begin === 'function') {
    return sqlOrTx.begin((tx) => insertAuditRow(tx, input));
  }
  return insertAuditRow(sqlOrTx as TransactionSql, input);
}
