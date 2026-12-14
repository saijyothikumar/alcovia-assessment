import { z } from 'zod';

export const NO_CONTROL_CHARS = /^[^\r\n\x00-\x1f\x7f]*$/;
export const MULTILINE_SAFE_TEXT = /^[^\r\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/;
export const SAFE_PROSE_WHITELIST = /^[A-Za-z0-9\s.,()'!?/-]*$/;

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizePhoneInput(raw: string): string {
  return raw.replace(/[\s()-]/g, '');
}

export function isValidIndianOrIntlE164(phone: string): boolean {
  if (!/^\+[1-9]\d{9,14}$/.test(phone)) return false;
  if (phone.startsWith('+91')) {
    return /^\+91[6-9]\d{9}$/.test(phone);
  }
  return true;
}

export function isSafeResourceUrl(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return false;
  if (clean.startsWith('/stock/') || clean.startsWith('/')) {
    return !clean.startsWith('//') && /^\/[A-Za-z0-9/_.-]+$/.test(clean);
  }
  try {
    const u = new URL(clean);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const SafeShortTextSchema = (min = 2, max = 80) =>
  z
    .string()
    .regex(NO_CONTROL_CHARS, 'Control characters are not permitted')
    .trim()
    .min(min)
    .max(max);

export const E164PhoneSchema = z
  .string()
  .regex(NO_CONTROL_CHARS, 'Control characters are not permitted')
  .transform((val) => normalizePhoneInput(val.trim()))
  .refine(isValidIndianOrIntlE164, {
    message: 'Enter a valid E.164 number (Indian numbers must be +91 followed by 10 digits starting with 6-9)',
  });

/**
 * Checks control characters on raw input BEFORE trimming so "\r\n" never slips through.
 */
export const OptionalE164PhoneSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val, ctx) => {
    if (val === null || val === undefined) return '';
    if (!NO_CONTROL_CHARS.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Control characters are not permitted',
      });
      return z.NEVER;
    }
    return normalizePhoneInput(val.trim());
  })
  .refine((val) => val === '' || isValidIndianOrIntlE164(val), {
    message: 'Enter a valid E.164 number (Indian numbers must be +91 followed by 10 digits starting with 6-9)',
  });

export const TimezoneSchema = SafeShortTextSchema(3, 60).refine(isValidIanaTimezone, {
  message: 'Must be a valid IANA timezone (e.g. Asia/Kolkata)',
});

export const EmailSchema = z
  .string()
  .regex(NO_CONTROL_CHARS, 'Control characters are not permitted')
  .trim()
  .toLowerCase()
  .max(120)
  .email('Invalid email address');

export const OptionalEmailSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => (typeof val === 'string' ? val.trim().toLowerCase() : ''))
  .refine((val) => val === '' || (NO_CONTROL_CHARS.test(val) && EmailSchema.safeParse(val).success), {
    message: 'Invalid optional email address',
  });

export const AuditReasonSchema = z
  .string()
  .regex(NO_CONTROL_CHARS, 'Control characters are not permitted')
  .trim()
  .min(5, 'Reason must be at least 5 characters')
  .max(300, 'Reason cannot exceed 300 characters');

export const TemplateBodySchema = z
  .string()
  .regex(MULTILINE_SAFE_TEXT, 'Invalid control characters in template')
  .trim()
  .min(10)
  .max(1000);

export const AiPromptSchema = z
  .string()
  .regex(MULTILINE_SAFE_TEXT, 'Invalid control characters in prompt')
  .trim()
  .min(1)
  .max(500);

export const GrantTrialSchema = z
  .object({
    studentName: SafeShortTextSchema(2, 80),
    parentName: SafeShortTextSchema(2, 80),
    parentPhone: E164PhoneSchema,
    parentEmail: EmailSchema,
    studentPhone: OptionalE164PhoneSchema.default(''),
    studentEmail: OptionalEmailSchema.default(''),
    timezone: TimezoneSchema.default('Asia/Kolkata'),
    croId: z.string().uuid('croId must be a valid UUID').optional(),
    buyerRole: z.enum(['parent', 'teen']).optional(),
    reason: AuditReasonSchema,
    idempotencyKey: SafeShortTextSchema(8, 128),
  })
  .strict();

/**
 * Supports real Razorpay payment.captured envelopes (which carry extra fields and
 * supply x-razorpay-event-id via header) while enforcing strict validation on notes.
 */
export const RazorpayWebhookSchema = z.object({
  event: z.literal('payment.captured'),
  event_id: SafeShortTextSchema(4, 100).optional(),
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: SafeShortTextSchema(4, 80),
        amount: z.number().int().positive(),
        currency: SafeShortTextSchema(3, 6).regex(/^[A-Z]{3,6}$/, 'Invalid currency code'),
        notes: z
          .object({
            student_name: SafeShortTextSchema(2, 80),
            parent_name: SafeShortTextSchema(2, 80),
            parent_phone: E164PhoneSchema,
            parent_email: EmailSchema,
            student_phone: OptionalE164PhoneSchema.optional(),
            student_email: OptionalEmailSchema.optional(),
            timezone: TimezoneSchema.optional(),
            buyer_role: z.enum(['parent', 'teen']).optional(),
          })
          .strict(),
      }),
    }),
  }),
});

export const LoginSchema = z
  .object({
    email: EmailSchema,
    password: z.string().min(6).max(128),
  })
  .strict();

export function formatFieldErrors(
  details: Record<string, string[] | undefined> | undefined | null,
  prefix = 'Validation failed'
): string {
  if (!details || typeof details !== 'object') return prefix;
  const entries = Object.entries(details)
    .filter(([, msgs]) => Array.isArray(msgs) && msgs.length > 0)
    .map(([field, msgs]) => `${field}: ${msgs![0]}`);
  if (entries.length === 0) return prefix;
  return `${prefix} - ${entries.join('; ')}`;
}
