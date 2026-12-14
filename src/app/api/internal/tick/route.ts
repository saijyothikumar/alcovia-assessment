import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { getDbVirtualClock } from '@/db/clock-repo';
import { drainOutboxBatch } from '@/features/outbox/service';
import { errorToResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET || process.env.INTERNAL_TICK_SECRET;
  if (!expected || expected.length < 16) return false;

  const xSecret = req.headers.get('x-cron-secret') || req.headers.get('x-internal-tick-secret');
  const authHdr = req.headers.get('authorization');
  let provided = xSecret ?? '';
  if (!provided && authHdr) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHdr.trim());
    if (match?.[1]) provided = match[1];
  }
  if (!provided) return false;

  // Hash both sides to fixed 32-byte digests so timingSafeEqual never leaks CRON_SECRET length
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const sql = getDb();
    const clock = await getDbVirtualClock(sql);
    const now = clock.now();

    let batches = 0;
    let totalClaimed = 0;
    let totalSent = 0;
    let lastSummary = null;

    for (let i = 0; i < 10; i++) {
      const summary = await drainOutboxBatch(sql, now, `cron_tick_${i}`);
      lastSummary = summary;
      batches++;
      totalClaimed += summary.claimed;
      totalSent += summary.sent;
      if (summary.claimed < 25) break;
    }

    return NextResponse.json({
      ok: true,
      virtualNowIso: now.toISOString(),
      batches,
      totalClaimed,
      totalSent,
      summary: lastSummary,
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
