import type { Metadata } from 'next';
import { getDb } from '@/db/client';
import { ApkHandshakeClient } from '@/features/app-handshake/ApkHandshakeClient';
import { inspectApkToken } from '@/features/app-handshake/service';

import { ORG_NAME } from '@/lib/brand';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `${ORG_NAME} App Install & Verification`,
  description: `Install the ${ORG_NAME} Android app and complete first-login verification.`,
  openGraph: {
    title: `${ORG_NAME} App Install & Verification`,
    description: `Secure ${ORG_NAME} mobile onboarding link.`,
    type: 'website',
  },
};

export default async function ApkTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const sql = getDb();
  const state = await inspectApkToken(sql, token);

  return <ApkHandshakeClient token={token} initialState={state} />;
}
