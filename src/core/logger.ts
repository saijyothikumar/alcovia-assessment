const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|cookie|authorization|api[-_]?key|signature|session|jwt|database_url)/i;

/**
 * Strips CR, LF, tab, and ASCII control chars and scrubs inline DSN/Bearer/token secrets.
 */
export function sanitizeLogString(input: string, maxLen = 500): string {
  let cleaned = input.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim();
  cleaned = cleaned
    .replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\/onboard\/[A-Za-z0-9_-]{16,}/g, '/onboard/[REDACTED]')
    .replace(/\/r\/apk\/[A-Za-z0-9_-]{16,}/g, '/r/apk/[REDACTED]');
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...[truncated]` : cleaned;
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[max-depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeLogString(value);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    const errWithCode = value as Error & { code?: unknown };
    return {
      name: sanitizeLogString(value.name, 80),
      message: sanitizeLogString(value.message, 400),
      ...(errWithCode.code !== undefined ? { code: sanitizeLogString(String(errWithCode.code), 40) } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = sanitizeLogString(k, 80);
      if (SENSITIVE_KEY_PATTERN.test(safeKey)) {
        out[safeKey] = '[REDACTED]';
      } else {
        out[safeKey] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return sanitizeLogString(String(value));
}

export type LogLevel = 'info' | 'warn' | 'error';

export function logServerEvent(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  if (process.env.NODE_ENV === 'test' || process.env.LOG_SILENT === 'true') {
    return;
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    event: sanitizeLogString(event, 120),
    meta: sanitizeForLog(meta),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
