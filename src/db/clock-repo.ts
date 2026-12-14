import type { Sql, TransactionSql } from 'postgres';
import { VirtualClock } from '../core/clock';

export async function getDbVirtualClock(sql: Sql | TransactionSql): Promise<VirtualClock> {
  const [row] = await sql<{ offset_ms: string }[]>`
    SELECT offset_ms::text AS offset_ms FROM sim_clock WHERE id = 1 LIMIT 1;
  `;
  return new VirtualClock(row?.offset_ms ?? '0');
}

export async function setDbClockOffsetMs(
  sql: Sql | TransactionSql,
  offsetMs: number
): Promise<Date> {
  const safeOffset = Math.trunc(offsetMs);
  if (!Number.isSafeInteger(safeOffset)) {
    throw new Error('Clock offset must be a safe integer');
  }
  const nowReal = new Date();
  await sql`
    INSERT INTO sim_clock (id, offset_ms, updated_at)
    VALUES (1, ${safeOffset}, ${nowReal})
    ON CONFLICT (id) DO UPDATE
      SET offset_ms = EXCLUDED.offset_ms,
          updated_at = EXCLUDED.updated_at;
  `;
  return new VirtualClock(safeOffset).now();
}

export async function resetDbClock(sql: Sql | TransactionSql): Promise<Date> {
  return setDbClockOffsetMs(sql, 0);
}
