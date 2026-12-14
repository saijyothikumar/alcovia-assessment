import type { Sql, TransactionSql } from 'postgres';
import type { QuestionTree } from '../core/dag-rules';
import type { NotificationChannel } from '../core/escalation';
import type { QuietHoursPolicy } from '../core/quiet-hours';
import { parseJsonColumn } from './json';

export interface PlaqueNoticeConfig {
  enabled: boolean;
  tone: 'info' | 'caution';
  audience?: 'student' | 'parent' | 'both';
  displayMode?: 'banner' | 'popup';
  title: string;
  message: string;
  ctaLabel?: string;
  ctaHref?: string;
}

export interface ResourceCardConfig {
  id: string;
  title: string;
  description: string;
  category: 'github' | 'blog' | 'guide' | 'project';
  audience: 'student' | 'parent' | 'both';
  href: string;
  imageUrl?: string;
  ctaLabel?: string;
}

export interface EngineConfigJson {
  reminderIntervalHours: number;
  quietHours: QuietHoursPolicy;
  maxReminders: number;
  escalationAction: string;
  channelFallbackChain: NotificationChannel[];
  tokenTtlHours: number;
  ivrTriggerAfterAttempt?: number;
  plaqueNotice?: PlaqueNoticeConfig;
  resources?: ResourceCardConfig[];
  templates: {
    parent_onboarding_link: string;
    parent_reminder: string;
    apk_install_link: string;
    cro_escalation: string;
  };
}

export interface ConfigVersionRow {
  id: string;
  version: number;
  isActive: boolean;
  config: EngineConfigJson;
  createdBy: string;
  reason: string;
  createdAt: string;
}

export interface QuestionTreeVersionRow {
  id: string;
  version: number;
  isActive: boolean;
  tree: QuestionTree;
  createdBy: string;
  reason: string;
  createdAt: string;
}

const CACHE_TTL_MS = 15_000;

declare global {
  var __orgConfigCache: { value: ConfigVersionRow; expiresAt: number } | undefined;
  var __orgTreeCache: Map<string, { value: QuestionTreeVersionRow; expiresAt: number }> | undefined;
}

function toIsoDateSafe(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

export function invalidateConfigAndTreeCaches(): void {
  globalThis.__orgConfigCache = undefined;
  globalThis.__orgTreeCache?.clear();
}

export async function getActiveConfig(
  sql: Sql | TransactionSql,
  specificVersion?: number | null
): Promise<ConfigVersionRow> {
  const cacheKey = specificVersion ? `cfg:${specificVersion}` : 'cfg:active';
  if (!specificVersion) {
    const cached = globalThis.__orgConfigCache;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  const [row] = specificVersion
    ? await sql<{
        id: string;
        version: number;
        is_active: boolean;
        config_json: EngineConfigJson;
        created_by: string;
        reason: string;
        created_at: Date | string | null;
      }[]>`
        SELECT id, version, is_active, config_json, created_by, reason, created_at
        FROM config_versions
        WHERE version = ${specificVersion}
        LIMIT 1;
      `
    : await sql<{
        id: string;
        version: number;
        is_active: boolean;
        config_json: EngineConfigJson;
        created_by: string;
        reason: string;
        created_at: Date | string | null;
      }[]>`
        SELECT id, version, is_active, config_json, created_by, reason, created_at
        FROM config_versions
        WHERE is_active = true
        ORDER BY version DESC
        LIMIT 1;
      `;
  if (!row) {
    if (specificVersion) {
      return getActiveConfig(sql, null);
    }
    throw new Error('No active config_versions row found; run db:seed');
  }
  const result: ConfigVersionRow = {
    id: row.id,
    version: row.version,
    isActive: row.is_active,
    config: parseJsonColumn<EngineConfigJson>(row.config_json),
    createdBy: row.created_by ?? 'system',
    reason: row.reason ?? '',
    createdAt: toIsoDateSafe(row.created_at),
  };
  if (cacheKey === 'cfg:active') {
    globalThis.__orgConfigCache = { value: result, expiresAt: Date.now() + CACHE_TTL_MS };
  }
  return result;
}

export async function getActiveQuestionTree(
  sql: Sql | TransactionSql,
  specificVersion?: number
): Promise<QuestionTreeVersionRow> {
  const cacheKey = specificVersion ? `v:${specificVersion}` : 'active';
  if (!globalThis.__orgTreeCache) {
    globalThis.__orgTreeCache = new Map();
  }
  const cached = globalThis.__orgTreeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const rows = specificVersion
    ? await sql<{
        id: string;
        version: number;
        is_active: boolean;
        tree_json: QuestionTree;
        created_by: string;
        reason: string;
        created_at: Date | string | null;
      }[]>`
        SELECT id, version, is_active, tree_json, created_by, reason, created_at
        FROM question_tree_versions
        WHERE version = ${specificVersion}
        LIMIT 1;
      `
    : await sql<{
        id: string;
        version: number;
        is_active: boolean;
        tree_json: QuestionTree;
        created_by: string;
        reason: string;
        created_at: Date | string | null;
      }[]>`
        SELECT id, version, is_active, tree_json, created_by, reason, created_at
        FROM question_tree_versions
        WHERE is_active = true
        ORDER BY version DESC
        LIMIT 1;
      `;

  const row = rows[0];
  if (!row) {
    throw new Error('Question tree version not found');
  }
  const result: QuestionTreeVersionRow = {
    id: row.id,
    version: row.version,
    isActive: row.is_active,
    tree: parseJsonColumn<QuestionTree>(row.tree_json),
    createdBy: row.created_by ?? 'system',
    reason: row.reason ?? '',
    createdAt: toIsoDateSafe(row.created_at),
  };
  globalThis.__orgTreeCache.set(cacheKey, { value: result, expiresAt: Date.now() + CACHE_TTL_MS });
  return result;
}

export async function publishConfigVersion(
  tx: TransactionSql,
  expectedCurrentVersion: number,
  nextConfig: EngineConfigJson,
  createdBy: string,
  reason: string,
  now: Date
): Promise<ConfigVersionRow> {
  const [current] = await tx<{ version: number }[]>`
    SELECT version FROM config_versions WHERE is_active = true FOR UPDATE;
  `;
  if (!current || current.version !== expectedCurrentVersion) {
    const err = new Error('Config version conflict: reload latest configuration before saving');
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  await tx`UPDATE config_versions SET is_active = false WHERE is_active = true;`;
  const nextVer = current.version + 1;
  const [inserted] = await tx<{
    id: string;
    version: number;
    is_active: boolean;
    config_json: EngineConfigJson;
    created_by: string;
    reason: string;
    created_at: Date | string | null;
  }[]>`
    INSERT INTO config_versions (version, is_active, config_json, created_by, reason, created_at)
    VALUES (${nextVer}, true, ${tx.json(nextConfig as never)}, ${createdBy}, ${reason}, ${now})
    RETURNING id, version, is_active, config_json, created_by, reason, created_at;
  `;

  invalidateConfigAndTreeCaches();

  return {
    id: inserted!.id,
    version: inserted!.version,
    isActive: inserted!.is_active,
    config: parseJsonColumn<EngineConfigJson>(inserted!.config_json),
    createdBy: inserted!.created_by,
    reason: inserted!.reason,
    createdAt: toIsoDateSafe(inserted!.created_at),
  };
}

export async function publishQuestionTreeVersion(
  tx: TransactionSql,
  expectedCurrentVersion: number,
  nextTree: QuestionTree,
  createdBy: string,
  reason: string,
  now: Date
): Promise<QuestionTreeVersionRow> {
  const [current] = await tx<{ version: number }[]>`
    SELECT version FROM question_tree_versions WHERE is_active = true FOR UPDATE;
  `;
  if (!current || current.version !== expectedCurrentVersion) {
    const err = new Error('Question tree version conflict: reload latest version before publishing');
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  await tx`UPDATE question_tree_versions SET is_active = false WHERE is_active = true;`;
  const nextVer = current.version + 1;
  const [inserted] = await tx<{
    id: string;
    version: number;
    is_active: boolean;
    tree_json: QuestionTree;
    created_by: string;
    reason: string;
    created_at: Date | string | null;
  }[]>`
    INSERT INTO question_tree_versions (version, is_active, tree_json, created_by, reason, created_at)
    VALUES (${nextVer}, true, ${tx.json(nextTree as never)}, ${createdBy}, ${reason}, ${now})
    RETURNING id, version, is_active, tree_json, created_by, reason, created_at;
  `;

  invalidateConfigAndTreeCaches();

  return {
    id: inserted!.id,
    version: inserted!.version,
    isActive: inserted!.is_active,
    tree: parseJsonColumn<QuestionTree>(inserted!.tree_json),
    createdBy: inserted!.created_by,
    reason: inserted!.reason,
    createdAt: toIsoDateSafe(inserted!.created_at),
  };
}

/**
 * Publishes a targeted config snapshot (is_active stays false globally)
 * and pins ONLY the selected students to this version.
 */
export async function publishTargetedConfigVersion(
  tx: TransactionSql,
  nextConfig: EngineConfigJson,
  targetStudentIds: string[],
  createdBy: string,
  reason: string,
  now: Date
): Promise<ConfigVersionRow> {
  const [maxRow] = await tx<{ max_ver: number }[]>`
    SELECT COALESCE(MAX(version), 0) AS max_ver FROM config_versions;
  `;
  const nextVer = (maxRow?.max_ver ?? 0) + 1;
  const [inserted] = await tx<{
    id: string;
    version: number;
    is_active: boolean;
    config_json: EngineConfigJson;
    created_by: string;
    reason: string;
    created_at: Date | string | null;
  }[]>`
    INSERT INTO config_versions (version, is_active, config_json, created_by, reason, created_at)
    VALUES (${nextVer}, false, ${tx.json(nextConfig as never)}, ${createdBy}, ${reason}, ${now})
    RETURNING id, version, is_active, config_json, created_by, reason, created_at;
  `;

  if (targetStudentIds.length > 0) {
    await tx`
      UPDATE students
      SET config_version_pinned = ${nextVer}
      WHERE id = ANY(${targetStudentIds}::uuid[]) AND archived_at IS NULL;
    `;
  }
  invalidateConfigAndTreeCaches();

  return {
    id: inserted!.id,
    version: inserted!.version,
    isActive: inserted!.is_active,
    config: parseJsonColumn<EngineConfigJson>(inserted!.config_json),
    createdBy: inserted!.created_by,
    reason: inserted!.reason,
    createdAt: toIsoDateSafe(inserted!.created_at),
  };
}

/**
 * Publishes a targeted question tree snapshot (is_active stays false globally)
 * and pins ONLY the selected students to this version.
 */
export async function publishTargetedQuestionTreeVersion(
  tx: TransactionSql,
  nextTree: QuestionTree,
  targetStudentIds: string[],
  createdBy: string,
  reason: string,
  now: Date
): Promise<QuestionTreeVersionRow> {
  const [maxRow] = await tx<{ max_ver: number }[]>`
    SELECT COALESCE(MAX(version), 0) AS max_ver FROM question_tree_versions;
  `;
  const nextVer = (maxRow?.max_ver ?? 0) + 1;
  const [inserted] = await tx<{
    id: string;
    version: number;
    is_active: boolean;
    tree_json: QuestionTree;
    created_by: string;
    reason: string;
    created_at: Date | string | null;
  }[]>`
    INSERT INTO question_tree_versions (version, is_active, tree_json, created_by, reason, created_at)
    VALUES (${nextVer}, false, ${tx.json(nextTree as never)}, ${createdBy}, ${reason}, ${now})
    RETURNING id, version, is_active, tree_json, created_by, reason, created_at;
  `;

  if (targetStudentIds.length > 0) {
    await tx`
      UPDATE students
      SET tree_version_pinned = ${nextVer}
      WHERE id = ANY(${targetStudentIds}::uuid[]) AND archived_at IS NULL;
    `;
  }
  invalidateConfigAndTreeCaches();

  return {
    id: inserted!.id,
    version: inserted!.version,
    isActive: inserted!.is_active,
    tree: parseJsonColumn<QuestionTree>(inserted!.tree_json),
    createdBy: inserted!.created_by,
    reason: inserted!.reason,
    createdAt: toIsoDateSafe(inserted!.created_at),
  };
}
