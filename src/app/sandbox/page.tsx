import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { getSandboxFeed } from '@/features/admin-ops/config-service';
import { getOpsShellMeta } from '@/features/admin-ops/service';
import { SandboxClient } from '@/features/sandboxes/SandboxClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function SandboxPage() {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) redirect('/login');
  if (ctx.claims.role === 'STUDENT') redirect('/app');
  if (ctx.claims.role !== 'ADMIN') redirect('/');

  const sql = getDb();
  const meta = await getOpsShellMeta(sql, ctx.claims);
  const initialFeed = await getSandboxFeed(sql);

  return (
    <SandboxClient
      user={{
        id: ctx.claims.sub,
        role: 'ADMIN',
        email: ctx.claims.email,
        name: ctx.claims.name,
        croId: ctx.claims.croId,
      }}
      initialVirtualNowIso={meta.virtualNowIso}
      initialIsQuietHoursNow={meta.isQuietHoursNow}
      initialNeedsAttentionCount={meta.needsAttentionCount}
      initialPlaqueNotice={meta.config.plaqueNotice}
      initialFeed={initialFeed}
    />
  );
}
