import type { Metadata } from 'next';
import { getDb } from '@/db/client';
import { ParentFormClient } from '@/features/parent-onboarding/ParentFormClient';
import { inspectParentFormToken } from '@/features/parent-onboarding/service';

import { ORG_NAME } from '@/lib/brand';

export const dynamic = 'force-dynamic';

// Zero-PII static metadata so preview crawlers never leak student details
export const metadata: Metadata = {
  title: `${ORG_NAME} Family Onboarding`,
  description: `Complete your ${ORG_NAME} parent onboarding and student profile securely.`,
  openGraph: {
    title: `${ORG_NAME} Family Onboarding`,
    description: `Secure ${ORG_NAME} parent onboarding link.`,
    type: 'website',
  },
};

export default async function OnboardTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const sql = getDb();
  const state = await inspectParentFormToken(sql, token);

  return <ParentFormClient token={token} initialState={state} />;
}
