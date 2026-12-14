import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { ok: true, db: 'unconfigured', mode: 'spine-ready' },
      { status: 200 }
    );
  }

  try {
    const sql = getDb();
    const [row] = await sql<{ ok: number; offset_ms: string }[]>`
      SELECT 1 AS ok, COALESCE((SELECT offset_ms::text FROM sim_clock WHERE id = 1), '0') AS offset_ms;
    `;
    return NextResponse.json({
      ok: true,
      db: 'connected',
      simClockOffsetMs: Number(row?.offset_ms ?? '0'),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: 'error',
        message: err instanceof Error ? err.message : 'Database connection error',
      },
      { status: 503 }
    );
  }
}
