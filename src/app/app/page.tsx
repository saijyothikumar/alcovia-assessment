import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { getStudentOnboardingState } from '@/features/adaptive-onboarding/service';
import { StudentAppClient } from '@/features/adaptive-onboarding/StudentAppClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function StudentAppPage({
  searchParams,
}: {
  searchParams: Promise<{ studentId?: string }>;
}) {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) redirect('/login');
  if (ctx.claims.role === 'CRO') redirect('/');
  if (ctx.claims.role === 'PARENT') redirect('/parent');

  const sql = getDb();
  const params = await searchParams;
  const requestedId =
    ctx.claims.role === 'ADMIN' &&
    params.studentId &&
    z.string().uuid().safeParse(params.studentId).success
      ? params.studentId
      : null;

  let adminStudentList:
    | Array<{ id: string; student_name: string; current_stage: string }>
    | undefined;

  if (ctx.claims.role === 'ADMIN') {
    adminStudentList = await sql<{
      id: string;
      student_name: string;
      current_stage: string;
    }[]>`
      SELECT id, student_name, current_stage
      FROM students
      WHERE archived_at IS NULL
      ORDER BY created_at DESC
      LIMIT 25;
    `;
  }

  const targetStudentId =
    ctx.claims.role === 'STUDENT'
      ? ctx.claims.studentId ?? null
      : requestedId ?? ctx.claims.studentId ?? adminStudentList?.[0]?.id ?? null;

  if (!targetStudentId) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f7f3] p-6">
        <div className="max-w-md rounded-2xl border border-black/10 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-[#0c0c0c]">
            No Student Profile Provisioned Yet
          </h1>
          <p className="mt-2 text-sm text-[#555854]">
            Start an enrollment from the Console or complete the Parent Form first.
          </p>
        </div>
      </main>
    );
  }

  const state = await getStudentOnboardingState(sql, targetStudentId);

  return (
    <StudentAppClient
      key={state.student.id}
      user={{
        id: ctx.claims.sub,
        role: ctx.claims.role as 'STUDENT' | 'ADMIN',
        name: ctx.claims.name,
        email: ctx.claims.email,
      }}
      initialState={state}
      adminStudentList={adminStudentList}
    />
  );
}
