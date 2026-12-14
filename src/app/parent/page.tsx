import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { getParentPortalOverview } from '@/features/parent-portal/service';
import { ParentPortalClient } from '@/features/parent-portal/ParentPortalClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function ParentPortalPage({
  searchParams,
}: {
  searchParams: Promise<{ studentId?: string }>;
}) {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) redirect('/login');
  if (ctx.claims.role === 'STUDENT') redirect('/app');
  if (ctx.claims.role === 'CRO') redirect('/');

  const params = await searchParams;
  const requestedId =
    params.studentId && z.string().uuid().safeParse(params.studentId).success
      ? params.studentId
      : null;

  const sql = getDb();
  const initialData = await getParentPortalOverview(sql, ctx.claims, requestedId);

  return (
    <ParentPortalClient
      user={{
        id: ctx.claims.sub,
        role: ctx.claims.role as 'PARENT' | 'ADMIN',
        name: ctx.claims.name,
        email: ctx.claims.email,
      }}
      initialData={initialData}
    />
  );
}
