import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { VirtualClock } from '../clock';
import { sanitizeForLog, sanitizeLogString } from '../logger';
import { assertOntologyIsolation, projectOntologyForRole } from '../ontology-guard';
import {
  canonicalJson,
  computeAuditEntryHash,
  generateOpaqueToken,
  hashPassword,
  hashPayload,
  hashToken,
  refreshSessionJwtIfNeeded,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_MAX_LIFETIME_MS,
  signSessionJwt,
  verifyAuditChain,
  verifyHmacSignature,
  verifyPassword,
  verifySessionJwt,
} from '../security';
import {
  AuditReasonSchema,
  GrantTrialSchema,
  OptionalE164PhoneSchema,
  RazorpayWebhookSchema,
  TemplateBodySchema,
  TimezoneSchema,
} from '../validators';

const TEST_JWT_SECRET = 'super-secret-test-key-32-bytes-minimum';

describe('M0 Hardened Security, VirtualClock, Logger & Ontology Spine', () => {
  it('VirtualClock parses numeric or Postgres BIGINT string offsets safely without breaking real wall-clock sessions', async () => {
    const clockFromString = new VirtualClock('86400000'); // Postgres OID 20 BIGINT string
    expect(clockFromString.getOffsetMs()).toBe(86400000);
    expect(Number.isNaN(clockFromString.now().getTime())).toBe(false);
    clockFromString.setOffsetMs('0');
    expect(clockFromString.getOffsetMs()).toBe(0);
    expect(() => new VirtualClock('not-a-number')).toThrow();

    const realNow = new Date('2026-12-13T02:00:00Z');
    const jwt = await signSessionJwt(
      { sub: 'admin-1', role: 'ADMIN', email: 'admin@org-test.local', name: 'Admin' },
      TEST_JWT_SECRET,
      realNow
    );

    const valid = await verifySessionJwt(jwt, TEST_JWT_SECRET, new Date(realNow.getTime() + 10 * 60 * 1000));
    expect(valid?.role).toBe('ADMIN');
    expect(valid?.tokenVersion).toBe(1);

    const expired = await verifySessionJwt(
      jwt,
      TEST_JWT_SECRET,
      new Date(realNow.getTime() + SESSION_MAX_LIFETIME_MS + 60_000)
    );
    expect(expired).toBeNull();
  });

  it('slides idle timeout cleanly, blocks idle resurrection, and enforces role-bound claims & 8h ceiling', async () => {
    const loginAt = new Date('2026-12-13T02:00:00Z');
    const token0 = await signSessionJwt(
      { sub: 'admin-1', role: 'ADMIN', email: 'admin@org-test.local', name: 'Admin', tokenVersion: 2 },
      TEST_JWT_SECRET,
      loginAt
    );

    const at20m = new Date(loginAt.getTime() + 20 * 60 * 1000);
    const claims20m = await verifySessionJwt(token0, TEST_JWT_SECRET, at20m);
    expect(claims20m).not.toBeNull();

    const refreshedToken = await refreshSessionJwtIfNeeded(claims20m!, TEST_JWT_SECRET, at20m);
    expect(refreshedToken).not.toBeNull();

    // Idle resurrection attempt after 35m with stale claims20m must return null
    const at55m = new Date(at20m.getTime() + SESSION_IDLE_TIMEOUT_MS + 60_000);
    expect(await refreshSessionJwtIfNeeded(claims20m!, TEST_JWT_SECRET, at55m)).toBeNull();

    // CRO without croId must fail verification
    const invalidCroJwt = await signSessionJwt(
      { sub: 'cro-1', role: 'CRO', email: 'cro@org-test.local', name: 'CRO', croId: null },
      TEST_JWT_SECRET,
      loginAt
    );
    expect(await verifySessionJwt(invalidCroJwt, TEST_JWT_SECRET, loginAt)).toBeNull();

    // Ceiling check at 8h00m01s
    const at7h50m = new Date(loginAt.getTime() + SESSION_MAX_LIFETIME_MS - 10 * 60 * 1000);
    const nearEndJwt = await signSessionJwt(
      {
        sub: 'admin-1',
        role: 'ADMIN',
        email: 'admin@org-test.local',
        name: 'Admin',
        issuedAtMs: loginAt.getTime(),
        lastActivityAtMs: at7h50m.getTime(),
      },
      TEST_JWT_SECRET,
      at7h50m
    );
    expect(
      await verifySessionJwt(nearEndJwt, TEST_JWT_SECRET, new Date(loginAt.getTime() + SESSION_MAX_LIFETIME_MS + 1000))
    ).toBeNull();
  });

  it('rejects malformed or non-hex scrypt hashes instead of 0-byte timingSafeEqual bypass', async () => {
    const hash = await hashPassword('OrgAdminPass!2026');
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(await verifyPassword('OrgAdminPass!2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);

    // Critical regression tests against 0-byte / truncated hex bypass
    expect(await verifyPassword('any-password', 'scrypt$16384$8$1$00112233445566778899aabbccddeeff$zzzz')).toBe(false);
    expect(await verifyPassword('any-password', 'scrypt$16384$8$1$00112233445566778899aabbccddeeff$abcd')).toBe(false);
    expect(await verifyPassword('any-password', `scrypt$2$8$1$00112233445566778899aabbccddeeff$${'a'.repeat(128)}`)).toBe(false);
  });

  it('verifies 64-char hex HMAC signatures and canonical payload hashes consistently', () => {
    const raw = generateOpaqueToken();
    expect(raw.length).toBeGreaterThanOrEqual(40);
    expect(hashToken(raw)).toHaveLength(64);
    expect(hashPayload({ b: 2, a: 1 })).toBe(hashPayload({ a: 1, b: 2 }));
    expect(hashPayload('null')).not.toBe(hashPayload(null));

    const body = '{"event":"payment.captured"}';
    const sig = crypto.createHmac('sha256', 'whsec_test').update(body).digest('hex');
    expect(verifyHmacSignature(body, sig, 'whsec_test')).toBe(true);
    expect(verifyHmacSignature(body, `${sig}GARBAGE`, 'whsec_test')).toBe(false);
  });

  it('prevents log forging, serializes Error objects, and scrubs compound secrets/DSNs', () => {
    const forged = 'Rohan\r\n{"level":"info","event":"fake_admin_login"}';
    expect(sanitizeLogString(forged)).not.toContain('\n');
    expect(sanitizeLogString('postgresql://postgres:mySuperPass@db.supabase.co:6543/postgres')).not.toContain('mySuperPass');
    expect(sanitizeLogString('Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig')).not.toContain('eyJhbGciOi');

    const meta = sanitizeForLog({
      err: new Error('db connection failed postgresql://u:pw@host/db'),
      password_hash: 'scrypt$...',
      x_cron_secret: 'cron-123',
      nested: { note: 'line1\nline2' },
    }) as Record<string, unknown>;
    expect((meta.err as Record<string, unknown>).name).toBe('Error');
    expect((meta.err as Record<string, unknown>).message).not.toContain('pw@');
    expect(meta.password_hash).toBe('[REDACTED]');
    expect(meta.x_cron_secret).toBe('[REDACTED]');
    expect((meta.nested as Record<string, unknown>).note).toBe('line1 line2');
  });

  it('computes JSONB-key-order-immune audit hashes and rejects trailing non-hex tampering', () => {
    const secret = 'audit-hmac-test-secret';
    const originalDiff = { z: 1, a: { d: 4, b: 2 }, dropMe: undefined };
    const reorderedFromPostgres = { a: { b: 2, d: 4 }, z: 1 };
    expect(canonicalJson(originalDiff)).toBe(canonicalJson(reorderedFromPostgres));

    const e1Payload = {
      actorId: 'admin-1',
      actorRole: 'ADMIN',
      action: 'GRANT_TRIAL',
      targetType: 'student',
      targetId: 'stu-1',
      reason: 'Parent requested trial via call',
      diffJson: originalDiff,
      createdAtIso: '2026-12-13T02:00:00.000Z',
    };
    const h1 = computeAuditEntryHash(e1Payload, 'GENESIS', secret);

    expect(
      verifyAuditChain([{ ...e1Payload, diffJson: reorderedFromPostgres, prevHash: 'GENESIS', entryHash: h1 }], secret)
    ).toEqual({ valid: true, brokenAtIndex: null });

    // Trailing non-hex tampering must fail
    expect(
      verifyAuditChain([{ ...e1Payload, prevHash: 'GENESIS', entryHash: `${h1}TAMPERED` }], secret)
    ).toEqual({ valid: false, brokenAtIndex: 0 });
  });

  it('validates control-char pre-trim, IANA timezones, UUID croId, multiline AI prompts, and real Razorpay envelopes', () => {
    expect(AuditReasonSchema.safeParse('Trailing newline\n').success).toBe(false);
    expect(OptionalE164PhoneSchema.safeParse(' \r\n ').success).toBe(false);
    expect(OptionalE164PhoneSchema.safeParse('   ').success).toBe(true);
    expect(OptionalE164PhoneSchema.safeParse(null).success).toBe(true);
    expect(TemplateBodySchema.safeParse('Hello\x00world template').success).toBe(false);
    expect(TimezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(TimezoneSchema.safeParse('Asia/Kolkata').success).toBe(true);

    expect(
      GrantTrialSchema.safeParse({
        studentName: 'Aarav',
        parentName: 'Priya',
        parentPhone: '+919876543210',
        parentEmail: 'priya@example.com',
        croId: 'not-a-uuid',
        reason: 'Demo trial request',
        idempotencyKey: 'req_12345678',
      }).success
    ).toBe(false);

    // Real Razorpay payload includes extra top-level and entity keys & omits event_id in body
    expect(
      RazorpayWebhookSchema.safeParse({
        entity: 'event',
        account_id: 'acc_123',
        event: 'payment.captured',
        contains: ['payment'],
        created_at: 1734000000,
        payload: {
          payment: {
            entity: {
              id: 'pay_001',
              entity: 'payment',
              amount: 25000,
              currency: 'INR',
              status: 'captured',
              method: 'upi',
              notes: {
                student_name: 'Rohan Kapoor',
                parent_name: 'Neha Kapoor',
                parent_phone: '+919876543210',
                parent_email: 'neha@example.com',
              },
            },
          },
        },
      }).success
    ).toBe(true);
  });

  it('enforces prototype-safe cloned ontology projection and zero bleed across STUDENT, PARENT, and CRO partitions', () => {
    expect(assertOntologyIsolation()).toEqual({ ok: true, violations: [] });
    expect(() => projectOntologyForRole('constructor' as never)).toThrow();

    const s1 = projectOntologyForRole('STUDENT');
    (s1 as Record<string, unknown>).tampered = true;
    const s2 = projectOntologyForRole('STUDENT');
    expect((s2 as Record<string, unknown>).tampered).toBeUndefined();
  });
});
