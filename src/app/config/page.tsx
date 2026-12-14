import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { getConfigWorkspaceData } from '@/features/admin-ops/config-service';
import { ConfigClient } from '@/features/admin-ops/ConfigClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function ConfigPage() {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) redirect('/login');
  if (ctx.claims.role === 'STUDENT') redirect('/app');
  if (ctx.claims.role !== 'ADMIN') redirect('/');

  const sql = getDb();
  const data = await getConfigWorkspaceData(sql, ctx.claims);

  return (
    <ConfigClient
      user={{
        id: ctx.claims.sub,
        role: 'ADMIN',
        email: ctx.claims.email,
        name: ctx.claims.name,
      }}
      demoMode={true}
      virtualNowIso={data.meta.virtualNowIso}
      isQuietHoursNow={data.meta.isQuietHoursNow}
      needsAttentionCount={data.meta.needsAttentionCount}
      questionMetrics={data.questionMetrics}
      targetableStudents={data.targetableStudents}
      initialConfigVersions={data.configVersions}
      initialTreeVersions={data.treeVersions}
    />
  );
}
