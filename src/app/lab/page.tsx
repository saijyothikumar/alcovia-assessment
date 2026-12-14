import { redirect } from 'next/navigation';
import type { QuestionTree } from '@/core/dag-rules';
import { getDb } from '@/db/client';
import { getActiveQuestionTree } from '@/db/config-repo';
import { getOpsShellMeta } from '@/features/admin-ops/service';
import { LabClient, type LabTelemetryProps } from '@/features/lab/LabClient';
import { getCachedVerifiedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function LabPage() {
  const ctx = await getCachedVerifiedSession();
  if (!ctx) redirect('/login');
  if (ctx.claims.role === 'STUDENT') redirect('/app');
  if (ctx.claims.role !== 'ADMIN') redirect('/');

  const sql = getDb();
  const meta = await getOpsShellMeta(sql, ctx.claims);
  const activeTreeRow = await getActiveQuestionTree(sql);
  const stageRows = await sql<{ current_stage: string; count: string }[]>`
    SELECT current_stage, COUNT(*)::text AS count
    FROM students
    WHERE archived_at IS NULL
    GROUP BY current_stage
    ORDER BY COUNT(*) DESC;
  `;
  const channelRows = await sql<{ channel: string; status: string; count: string }[]>`
    SELECT channel, status, COUNT(*)::text AS count
    FROM notification_attempts
    GROUP BY channel, status
    ORDER BY COUNT(*) DESC
    LIMIT 12;
  `;
  const studentBriefRows = await sql<{
    id: string;
    student_name: string;
    current_stage: string;
    reminder_count: number;
    parent_name: string;
    parent_phone: string;
    parent_timezone: string;
    cro_name: string;
  }[]>`
    SELECT s.id, s.student_name, s.current_stage, s.reminder_count,
           p.name AS parent_name, p.phone AS parent_phone, p.timezone AS parent_timezone,
           c.name AS cro_name
    FROM students s
    JOIN parents p ON p.id = s.parent_id
    JOIN cros c ON c.id = s.assigned_cro_id
    WHERE s.archived_at IS NULL
    ORDER BY CASE WHEN s.current_stage = 'ESCALATED_TO_CRO' THEN 0 ELSE 1 END, s.stage_entered_at DESC
    LIMIT 20;
  `;

  const telemetry: LabTelemetryProps = {
    stageBreakdown: stageRows.map((r) => ({
      stage: r.current_stage,
      count: Number(r.count),
    })),
    channelStats: channelRows.map((r) => ({
      channel: r.channel,
      status: r.status,
      count: Number(r.count),
    })),
    studentsForBrief: studentBriefRows.map((s) => ({
      id: s.id,
      studentName: s.student_name,
      currentStage: s.current_stage,
      reminderCount: s.reminder_count,
      parentName: s.parent_name,
      parentPhone: s.parent_phone,
      parentTimezone: s.parent_timezone,
      croName: s.cro_name,
    })),
    activeTreeVersion: activeTreeRow.version,
    activeTree: activeTreeRow.tree as QuestionTree,
  };

  return (
    <LabClient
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
      telemetry={telemetry}
    />
  );
}
