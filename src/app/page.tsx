import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { getOpsOverview } from '@/features/admin-ops/service';
import { OpsCockpitClient } from '@/features/admin-ops/OpsCockpitClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) {
    redirect('/login');
  }
  if (ctx.claims.role === 'STUDENT') {
    redirect('/app');
  }
  if (ctx.claims.role === 'PARENT') {
    redirect('/parent');
  }

  const sql = getDb();
  const overview = await getOpsOverview(sql, ctx.claims);

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f7f7f3]" />}>
      <OpsCockpitClient
        user={{
          id: ctx.claims.sub,
          role: ctx.claims.role as 'ADMIN' | 'CRO',
          email: ctx.claims.email,
          name: ctx.claims.name,
          croId: ctx.claims.croId,
        }}
        initialOverview={overview}
      />
    </Suspense>
  );
}
