import crypto from 'node:crypto';

export * from './session-jwt';

/**
 * Deterministic canonical JSON serialization immune to Postgres JSONB key reordering.
 * Handles toJSON(), drops undefined/function/symbol properties like JSON/JSONB, and normalizes -0.
 */
export function canonicalJson(value: unknown): string {
  const normalized = normalizeForCanonicalJson(value);
  return serializeCanonical(normalized);
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') {
    const maybeToJson = value as { toJSON?: () => unknown };
    if (typeof maybeToJson.toJSON === 'function') {
      return normalizeForCanonicalJson(maybeToJson.toJSON());
    }
    if (Array.isArray(value)) {
      return value.map((item) => {
        const res = normalizeForCanonicalJson(item);
        return res === undefined ? null : res;
      });
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      const res = normalizeForCanonicalJson(v);
      if (res !== undefined) out[k] = res;
    }
    return out;
  }
  return String(value);
}

function serializeCanonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => serializeCanonical(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${serializeCanonical(obj[k])}`).join(',')}}`;
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function hashPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

export function hashRawText(rawText: string): string {
  return crypto.createHash('sha256').update(rawText, 'utf8').digest('hex');
}

export function verifyHmacSignature(
  rawBody: string,
  receivedHex: string,
  secret: string
): boolean {
  if (!secret || !receivedHex || !/^[0-9a-f]{64}$/i.test(receivedHex.trim())) {
    return false;
  }
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');

  const receivedBuf = Buffer.from(receivedHex.trim().toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

/**
 * Pure Node scrypt password hashing (no native C++ bcrypt dependency).
 * Format: scrypt$N$r$p$<saltHex>$<derivedHex>
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 16384;
  const r = 8;
  const p = 1;
  const keyLen = 64;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, keyLen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${N}$${r}$${p}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];

  if (
    !Number.isInteger(N) ||
    N < 16384 ||
    N > 65536 ||
    r !== 8 ||
    p !== 1 ||
    !salt ||
    !/^[0-9a-f]{32,}$/i.test(salt) ||
    !expectedHex ||
    !/^[0-9a-f]{128}$/i.test(expectedHex)
  ) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== 64) return false;

  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export interface AuditHashPayload {
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  diffJson: unknown;
  createdAtIso: string;
}

export function computeAuditEntryHash(
  payload: AuditHashPayload,
  prevHash: string,
  secret: string
): string {
  const canonical = canonicalJson({
    actorId: payload.actorId,
    actorRole: payload.actorRole,
    action: payload.action,
    targetType: payload.targetType,
    targetId: payload.targetId,
    reason: payload.reason,
    diffJson: payload.diffJson ?? null,
    createdAtIso: payload.createdAtIso,
    prevHash,
  });
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

export function verifyAuditChain(
  entries: Array<AuditHashPayload & { prevHash: string; entryHash: string }>,
  secret: string
): { valid: boolean; brokenAtIndex: number | null } {
  let expectedPrev = 'GENESIS';
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i]!;
    if (row.prevHash !== expectedPrev) {
      return { valid: false, brokenAtIndex: i };
    }
    if (!/^[0-9a-f]{64}$/i.test(row.entryHash)) {
      return { valid: false, brokenAtIndex: i };
    }
    const computed = computeAuditEntryHash(row, row.prevHash, secret);
    const a = Buffer.from(computed, 'utf8');
    const b = Buffer.from(row.entryHash.toLowerCase(), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, brokenAtIndex: i };
    }
    expectedPrev = row.entryHash.toLowerCase();
  }
  return { valid: true, brokenAtIndex: null };
}

/**
 * Verifies a contiguous ascending slice of audit_logs rows without loading unbounded history.
 */
export function verifyAuditChainSlice(
  entries: Array<AuditHashPayload & { prevHash: string; entryHash: string }>,
  secret: string,
  startsAtGenesis: boolean
): { valid: boolean; brokenAtIndex: number | null } {
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i]!;
    if (i === 0) {
      if (startsAtGenesis && row.prevHash !== 'GENESIS') {
        return { valid: false, brokenAtIndex: 0 };
      }
    } else if (row.prevHash.toLowerCase() !== entries[i - 1]!.entryHash.toLowerCase()) {
      return { valid: false, brokenAtIndex: i };
    }
    if (!/^[0-9a-f]{64}$/i.test(row.entryHash)) {
      return { valid: false, brokenAtIndex: i };
    }
    const computed = computeAuditEntryHash(row, row.prevHash, secret);
    const a = Buffer.from(computed, 'utf8');
    const b = Buffer.from(row.entryHash.toLowerCase(), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, brokenAtIndex: i };
    }
  }
  return { valid: true, brokenAtIndex: null };
}
