import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { type QuestionTree, type VisibilityRule, validateQuestionTree } from '@/core/dag-rules';
import { parsePublicStudentCodes } from '@/core/public-code';
import type { SessionClaims } from '@/core/security';
import {
  AuditReasonSchema,
  isSafeResourceUrl,
  SafeShortTextSchema,
  TemplateBodySchema,
  TimezoneSchema,
} from '@/core/validators';
import { appendAuditLog } from '@/db/audit';
import { getDbVirtualClock } from '@/db/clock-repo';
import {
  type EngineConfigJson,
  publishConfigVersion,
  publishTargetedConfigVersion,
  publishQuestionTreeVersion,
  publishTargetedQuestionTreeVersion,
} from '@/db/config-repo';
import { parseJsonColumn } from '@/db/json';
import { getOpsShellMeta, getQuestionAnalytics } from './service';

const EngineConfigSchema = z
  .object({
    reminderIntervalHours: z.number().min(0.25).max(72),
    quietHours: z
      .object({
        startHour: z.number().int().min(0).max(23),
        startMinute: z.number().int().min(0).max(59),
        endHour: z.number().int().min(0).max(23),
        endMinute: z.number().int().min(0).max(59),
        timezone: TimezoneSchema,
      })
      .strict(),
    maxReminders: z.number().int().min(0).max(20),
    escalationAction: SafeShortTextSchema(4, 80),
    channelFallbackChain: z
      .array(z.enum(['whatsapp', 'sms', 'email', 'ivr_call']))
      .min(1)
      .max(4)
      .refine((arr) => new Set(arr).size === arr.length, 'Channel fallback chain must not contain duplicate channels'),
    tokenTtlHours: z.number().int().min(1).max(336),
    ivrTriggerAfterAttempt: z.number().int().min(1).max(10).optional(),
    plaqueNotice: z
      .object({
        enabled: z.boolean(),
        tone: z.enum(['info', 'caution']),
        audience: z.enum(['student', 'parent', 'both']).optional(),
        displayMode: z.enum(['banner', 'popup']).optional(),
        title: z.string().trim().max(80).regex(/^[^\x00-\x1F\x7F]*$/, 'Control characters are not allowed'),
        message: z.string().trim().max(240).regex(/^[^\x00-\x1F\x7F]*$/, 'Control characters are not allowed'),
        ctaLabel: SafeShortTextSchema(2, 40).optional(),
        ctaHref: SafeShortTextSchema(1, 80)
          .refine((val) => val.startsWith('/') && !val.startsWith('//'), 'CTA link must be a relative in-app route starting with /')
          .optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        if (val.enabled && val.title.length < 2) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['title'], message: 'Notice title must be at least 2 characters when enabled' });
        }
        if (val.enabled && val.message.length < 5) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['message'], message: 'Notice message must be at least 5 characters when enabled' });
        }
      })
      .optional(),
    resources: z
      .array(
        z
          .object({
            id: SafeShortTextSchema(1, 48),
            title: SafeShortTextSchema(2, 90),
            description: SafeShortTextSchema(4, 220),
            category: z.enum(['github', 'blog', 'guide', 'project']),
            audience: z.enum(['student', 'parent', 'both']),
            href: SafeShortTextSchema(1, 300).refine(isSafeResourceUrl, 'Resource URL must be / or https://'),
            imageUrl: SafeShortTextSchema(1, 300).refine(isSafeResourceUrl, 'Image URL must be / or https://').optional(),
            ctaLabel: SafeShortTextSchema(2, 40).optional(),
          })
          .strict()
      )
      .max(12)
      .optional(),
    templates: z
      .object({
        parent_onboarding_link: TemplateBodySchema,
        parent_reminder: TemplateBodySchema,
        apk_install_link: TemplateBodySchema,
        cro_escalation: TemplateBodySchema,
      })
      .strict(),
  })
  .strict();

export const ConfigMutationSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('publish'),
      expectedVersion: z.number().int().positive(),
      config: EngineConfigSchema,
      reason: AuditReasonSchema,
      targetMode: z.enum(['all', 'selected']).default('all'),
      targetStudentIds: z.array(z.string().uuid()).max(200).optional(),
      targetPublicCodes: z.string().max(1500).optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('rollback'),
      expectedVersion: z.number().int().positive(),
      targetVersion: z.number().int().positive(),
      reason: AuditReasonSchema,
    })
    .strict(),
]);

const VisibilityRuleSchema: z.ZodType<VisibilityRule> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(VisibilityRuleSchema).min(1).max(12) }).strict(),
    z.object({ any: z.array(VisibilityRuleSchema).min(1).max(12) }).strict(),
    z.object({ not: VisibilityRuleSchema }).strict(),
    z
      .object({
        field: SafeShortTextSchema(1, 64),
        op: z.enum(['eq', 'neq', 'in', 'contains', 'gt', 'lt']),
        value: z.union([
          z.string().max(140),
          z.boolean(),
          z.number().finite(),
          z.array(z.union([z.string().max(140), z.number().finite(), z.boolean()])).max(20),
        ]),
      })
      .strict(),
  ])
);

const QuestionNodeSchema = z
  .object({
    id: SafeShortTextSchema(1, 64),
    prompt: SafeShortTextSchema(2, 300),
    type: z.enum(['single_select', 'boolean', 'short_text']),
    options: z
      .array(
        z
          .object({
            value: z.union([SafeShortTextSchema(1, 80), z.boolean(), z.number().finite()]),
            label: SafeShortTextSchema(1, 140),
            nextNodeId: SafeShortTextSchema(1, 64).nullable().optional(),
          })
          .strict()
      )
      .min(1)
      .max(15)
      .optional(),
    maxLength: z.number().int().min(10).max(500).optional(),
    minLength: z.number().int().min(0).max(200).optional(),
    allowSkip: z.boolean().optional(),
    allowOther: z.boolean().optional(),
    visibilityRule: VisibilityRuleSchema.nullable(),
    nextNodeId: SafeShortTextSchema(1, 64).nullable(),
  })
  .strict();

export const TreeMutationSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('publish'),
      expectedVersion: z.number().int().positive(),
      tree: z.object({ startNodeId: SafeShortTextSchema(1, 64), nodes: z.array(QuestionNodeSchema).min(1).max(50) }).strict(),
      reason: AuditReasonSchema,
      targetMode: z.enum(['all', 'selected']).default('all'),
      targetStudentIds: z.array(z.string().uuid()).max(200).optional(),
      targetPublicCodes: z.string().max(1500).optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('rollback'),
      expectedVersion: z.number().int().positive(),
      targetVersion: z.number().int().positive(),
      reason: AuditReasonSchema,
    })
    .strict(),
]);

function toIsoSafe(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
  if (typeof v === 'string' && v.trim()) {
    const p = new Date(v);
    if (!Number.isNaN(p.getTime())) return p.toISOString();
  }
  return new Date().toISOString();
}

async function resolveTargetedStudents(
  tx: TransactionSql,
  explicitIds: string[],
  pastedCodesRaw?: string
): Promise<string[]> {
  const pastedCodes = pastedCodesRaw ? parsePublicStudentCodes(pastedCodesRaw) : [];
  const matchedRows = await tx<{ id: string }[]>`
    SELECT id FROM students
    WHERE archived_at IS NULL
      AND (
        (array_length(${explicitIds}::uuid[], 1) > 0 AND id = ANY(${explicitIds}::uuid[]))
        OR (array_length(${pastedCodes}::text[], 1) > 0 AND public_code = ANY(${pastedCodes}::text[]))
      );
  `;
  const finalIds = matchedRows.map((r) => r.id);
  if (finalIds.length === 0) {
    const err = new Error('Select at least one active student or enter valid 6-digit student IDs');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  return finalIds;
}

export async function listConfigVersions(sql: Sql) {
  const rows = await sql<{
    id: string;
    version: number;
    is_active: boolean;
    config_json: EngineConfigJson | string;
    created_by: string;
    reason: string;
    created_at: Date;
  }[]>`
    SELECT id, version, is_active, config_json, created_by, reason, created_at
    FROM config_versions ORDER BY version DESC LIMIT 30;
  `;
  const versions = rows.map((r) => ({
    id: r.id,
    version: r.version,
    isActive: r.is_active,
    config: parseJsonColumn<EngineConfigJson>(r.config_json),
    createdBy: r.created_by,
    reason: r.reason,
    createdAt: toIsoSafe(r.created_at),
  }));
  return { active: versions.find((v) => v.isActive) ?? versions[0], versions };
}

export async function listQuestionTreeVersions(sql: Sql) {
  const rows = await sql<{
    id: string;
    version: number;
    is_active: boolean;
    tree_json: QuestionTree | string;
    created_by: string;
    reason: string;
    created_at: Date;
    pinned_count: string;
  }[]>`
    SELECT qtv.id, qtv.version, qtv.is_active, qtv.tree_json, qtv.created_by, qtv.reason, qtv.created_at,
           (SELECT COUNT(*)::text FROM students s WHERE s.tree_version_pinned = qtv.version AND s.archived_at IS NULL) AS pinned_count
    FROM question_tree_versions qtv
    ORDER BY qtv.version DESC LIMIT 30;
  `;
  const versions = rows.map((r) => ({
    id: r.id,
    version: r.version,
    isActive: r.is_active,
    tree: parseJsonColumn<QuestionTree>(r.tree_json),
    createdBy: r.created_by,
    reason: r.reason,
    createdAt: toIsoSafe(r.created_at),
    pinnedCount: Number(r.pinned_count),
  }));
  return { active: versions.find((v) => v.isActive) ?? versions[0], versions };
}

/**
 * Slim SSR data loader for `/config` (replaces heavy full `getOpsOverview()` call).
 */
export async function getConfigWorkspaceData(sql: Sql, claims: SessionClaims) {
  const meta = await getOpsShellMeta(sql, claims);
  const { versions: configVersions } = await listConfigVersions(sql);
  const { active: activeTree, versions: treeVersions } = await listQuestionTreeVersions(sql);
  const targetableStudents = await sql<{
    id: string;
    public_code: string;
    student_name: string;
    current_stage: string;
  }[]>`
    SELECT id, public_code, student_name, current_stage
    FROM students
    WHERE archived_at IS NULL
    ORDER BY stage_entered_at DESC
    LIMIT 200;
  `;
  const questionMetrics = activeTree ? await getQuestionAnalytics(sql, activeTree.version) : [];

  return {
    meta,
    configVersions,
    treeVersions,
    questionMetrics,
    targetableStudents: targetableStudents.map((s) => ({
      id: s.id,
      publicCode: s.public_code ?? '',
      studentName: s.student_name,
      currentStage: s.current_stage,
    })),
  };
}

export async function mutateConfigVersion(
  sql: Sql,
  claims: SessionClaims,
  input:
    | {
        mode: 'publish';
        expectedVersion: number;
        config: EngineConfigJson;
        reason: string;
        targetMode: 'all' | 'selected';
        targetStudentIds?: string[];
        targetPublicCodes?: string;
      }
    | { mode: 'rollback'; expectedVersion: number; targetVersion: number; reason: string }
) {
  const now = (await getDbVirtualClock(sql)).now();
  return sql.begin(async (tx) => {
    let targetConfig: EngineConfigJson;
    if (input.mode === 'rollback') {
      const [row] = await tx<{ config_json: EngineConfigJson | string }[]>`
        SELECT config_json FROM config_versions WHERE version = ${input.targetVersion} LIMIT 1;
      `;
      if (!row) {
        const err = new Error(`Target config version v${input.targetVersion} not found`);
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }
      targetConfig = parseJsonColumn<EngineConfigJson>(row.config_json);
    } else {
      targetConfig = input.config;
    }

    let published;
    let targetedCount: number | null = null;
    if (input.mode === 'publish' && input.targetMode === 'selected') {
      const finalIds = await resolveTargetedStudents(tx, input.targetStudentIds ?? [], input.targetPublicCodes);
      targetedCount = finalIds.length;
      published = await publishTargetedConfigVersion(
        tx,
        targetConfig,
        finalIds,
        claims.email,
        `${input.reason} [Targeted: ${finalIds.length} students]`,
        now
      );
    } else {
      published = await publishConfigVersion(tx, input.expectedVersion, targetConfig, claims.email, input.reason, now);
      await tx`
        UPDATE students SET config_version_pinned = NULL
        WHERE archived_at IS NULL AND config_version_pinned IS NOT NULL;
      `;
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: 'ADMIN',
      action: input.mode === 'rollback' ? 'CONFIG_ROLLBACK_VERSION' : 'CONFIG_PUBLISH_VERSION',
      targetType: 'config_version',
      targetId: String(published.version),
      reason: input.reason,
      diffJson: { fromVersion: input.expectedVersion, toVersion: published.version, mode: input.mode, targetedCount },
      createdAt: now,
    });
    return published;
  });
}

export async function mutateQuestionTreeVersion(
  sql: Sql,
  claims: SessionClaims,
  input:
    | {
        mode: 'publish';
        expectedVersion: number;
        tree: QuestionTree;
        reason: string;
        targetMode: 'all' | 'selected';
        targetStudentIds?: string[];
        targetPublicCodes?: string;
      }
    | { mode: 'rollback'; expectedVersion: number; targetVersion: number; reason: string }
) {
  const now = (await getDbVirtualClock(sql)).now();
  return sql.begin(async (tx) => {
    let targetTree: QuestionTree;
    if (input.mode === 'rollback') {
      const [row] = await tx<{ tree_json: QuestionTree | string }[]>`
        SELECT tree_json FROM question_tree_versions WHERE version = ${input.targetVersion} LIMIT 1;
      `;
      if (!row) {
        const err = new Error(`Target question tree version v${input.targetVersion} not found`);
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }
      targetTree = parseJsonColumn<QuestionTree>(row.tree_json);
    } else {
      targetTree = input.tree;
    }

    const check = validateQuestionTree(targetTree);
    if (!check.valid) {
      const err = new Error(`Invalid question tree: ${check.errors.join('; ')}`);
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    let published;
    let targetedCount: number | null = null;
    if (input.mode === 'publish' && input.targetMode === 'selected') {
      const finalIds = await resolveTargetedStudents(tx, input.targetStudentIds ?? [], input.targetPublicCodes);
      targetedCount = finalIds.length;
      published = await publishTargetedQuestionTreeVersion(
        tx,
        targetTree,
        finalIds,
        claims.email,
        `${input.reason} [Targeted: ${finalIds.length} students]`,
        now
      );
    } else {
      published = await publishQuestionTreeVersion(tx, input.expectedVersion, targetTree, claims.email, input.reason, now);
    }

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: 'ADMIN',
      action: input.mode === 'rollback' ? 'TREE_ROLLBACK_VERSION' : 'TREE_PUBLISH_VERSION',
      targetType: 'question_tree_version',
      targetId: String(published.version),
      reason: input.reason,
      diffJson: {
        fromVersion: input.expectedVersion,
        toVersion: published.version,
        mode: input.mode,
        nodeCount: published.tree.nodes.length,
        targetedCount,
      },
      createdAt: now,
    });
    return published;
  });
}

export async function getSandboxFeed(sql: Sql, requestedStudentId?: string | null) {
  const clock = await getDbVirtualClock(sql);
  const students = await sql<{
    id: string;
    student_name: string;
    current_stage: string;
    parent_name: string;
    parent_phone: string;
    parent_email: string;
    student_phone: string | null;
    cro_name: string;
  }[]>`
    SELECT s.id, s.student_name, s.current_stage, p.name AS parent_name,
           p.phone AS parent_phone, p.email AS parent_email, s.student_phone, c.name AS cro_name
    FROM students s
    JOIN parents p ON p.id = s.parent_id
    JOIN cros c ON c.id = s.assigned_cro_id
    WHERE s.archived_at IS NULL
    ORDER BY s.created_at DESC
    LIMIT 30;
  `;

  const activeStudentId =
    requestedStudentId && students.some((s) => s.id === requestedStudentId)
      ? requestedStudentId
      : students[0]?.id ?? null;

  const messages = activeStudentId
    ? await sql<{
        id: string;
        recipient_role: string;
        channel: string;
        recipient_address: string;
        status: string;
        subject_or_preview: string;
        body: string;
        error_code: string | null;
        created_at: Date;
      }[]>`
        SELECT id, recipient_role, channel, recipient_address, status,
               subject_or_preview, body, error_code, created_at
        FROM notification_attempts
        WHERE student_id = ${activeStudentId}
        ORDER BY created_at DESC
        LIMIT 50;
      `
    : [];

  const serialized = messages.map((m) => ({ ...m, created_at: m.created_at.toISOString() }));
  return {
    virtualNowIso: clock.now().toISOString(),
    students,
    activeStudentId,
    parentInbox: serialized.filter((m) => m.recipient_role === 'PARENT'),
    studentInbox: serialized.filter((m) => m.recipient_role === 'STUDENT'),
    croFeed: serialized.filter((m) => m.recipient_role === 'CRO'),
  };
}
