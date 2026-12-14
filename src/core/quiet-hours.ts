export interface QuietHoursPolicy {
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  timezone: string;
}

export interface QuietHoursOverride {
  startHour?: number;
  startMinute?: number;
  endHour?: number;
  endMinute?: number;
  timezone?: string;
}

export interface LocalClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  if (!timeZone || typeof timeZone !== 'string' || !timeZone.trim()) {
    throw new RangeError('Timezone must be a non-empty IANA timezone string');
  }
  let fmt = FORMATTER_CACHE.get(timeZone);
  if (!fmt) {
    if (FORMATTER_CACHE.size >= 100) {
      FORMATTER_CACHE.clear();
    }
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    FORMATTER_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

function assertValidDate(date: Date, label = 'date'): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid ${label}`);
  }
}

export function assertValidQuietHoursPolicy(policy: QuietHoursPolicy): void {
  const ints: Array<[string, number, number, number]> = [
    ['startHour', policy.startHour, 0, 23],
    ['startMinute', policy.startMinute, 0, 59],
    ['endHour', policy.endHour, 0, 23],
    ['endMinute', policy.endMinute, 0, 59],
  ];
  for (const [name, val, min, max] of ints) {
    if (!Number.isInteger(val) || val < min || val > max) {
      throw new RangeError(`Invalid ${name}: ${val} (must be integer ${min}..${max})`);
    }
  }
  getFormatter(policy.timezone);
}

export function getLocalClockParts(utcDate: Date, timeZone: string): LocalClockParts {
  assertValidDate(utcDate, 'utcDate');
  const parts = getFormatter(timeZone).formatToParts(utcDate);
  const pick = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value;
    return found ? Number(found) : 0;
  };
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') === 24 ? 0 : pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  };
}

/**
 * Resolves effective quiet-hours policy from per-parent override + timezone + global config.
 * Empty/whitespace timezone strings fall back cleanly.
 */
export function resolveQuietHours(
  parentOverride: QuietHoursOverride | null | undefined,
  globalPolicy: QuietHoursPolicy,
  parentTimezone?: string | null
): QuietHoursPolicy {
  const overrideTz = parentOverride?.timezone?.trim() || undefined;
  const parentTz = parentTimezone?.trim() || undefined;
  const resolved: QuietHoursPolicy = {
    startHour: parentOverride?.startHour ?? globalPolicy.startHour,
    startMinute: parentOverride?.startMinute ?? globalPolicy.startMinute,
    endHour: parentOverride?.endHour ?? globalPolicy.endHour,
    endMinute: parentOverride?.endMinute ?? globalPolicy.endMinute,
    timezone: overrideTz ?? parentTz ?? globalPolicy.timezone,
  };
  assertValidQuietHoursPolicy(resolved);
  return resolved;
}

function toMinutesOfDay(hour: number, minute: number): number {
  return hour * 60 + minute;
}

export function isInQuietHours(utcDate: Date, policy: QuietHoursPolicy): boolean {
  assertValidQuietHoursPolicy(policy);
  const local = getLocalClockParts(utcDate, policy.timezone);
  const currentMin = toMinutesOfDay(local.hour, local.minute);
  const startMin = toMinutesOfDay(policy.startHour, policy.startMinute);
  const endMin = toMinutesOfDay(policy.endHour, policy.endMinute);

  if (startMin === endMin) return false;
  if (startMin > endMin) {
    return currentMin >= startMin || currentMin < endMin;
  }
  return currentMin >= startMin && currentMin < endMin;
}

/**
 * Converts a local wall-clock (year, month, day, hour, minute) in an IANA timezone to UTC.
 * Handles DST spring-forward gaps (resolves forward to first valid post-gap instant, never backwards).
 */
export function localWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const targetNaiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let candidateMs = targetNaiveUtcMs;

  for (let i = 0; i < 4; i++) {
    const actual = getLocalClockParts(new Date(candidateMs), timeZone);
    const actualNaiveUtcMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0
    );
    const diffMs = targetNaiveUtcMs - actualNaiveUtcMs;
    if (diffMs === 0) {
      return new Date(candidateMs);
    }
    candidateMs += diffMs;
  }

  // Residual diff != 0 means target wall time fell inside a DST spring-forward gap.
  // Walk forward minute-by-minute from candidateMs - 2h (UTC-relative, not naive UTC) until local wall time >= target.
  let probeMs = candidateMs - 2 * 60 * 60 * 1000;
  for (let step = 0; step < 360; step++) {
    const p = getLocalClockParts(new Date(probeMs), timeZone);
    const pNaive = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    if (pNaive >= targetNaiveUtcMs) {
      return new Date(probeMs);
    }
    probeMs += 60_000;
  }

  return new Date(candidateMs);
}

/**
 * O(1) closed-form calculation returning candidateUtc if allowed,
 * or the exact next window-open timestamp in UTC (never in the past, never inside quiet hours).
 */
export function nextAllowedUtc(
  candidateUtc: Date,
  policy: QuietHoursPolicy,
  jitterSeconds = 0
): Date {
  assertValidQuietHoursPolicy(policy);
  assertValidDate(candidateUtc, 'candidateUtc');

  if (!isInQuietHours(candidateUtc, policy)) {
    return new Date(candidateUtc.getTime());
  }

  const local = getLocalClockParts(candidateUtc, policy.timezone);
  const currentMin = toMinutesOfDay(local.hour, local.minute);
  const startMin = toMinutesOfDay(policy.startHour, policy.startMinute);
  const endMin = toMinutesOfDay(policy.endHour, policy.endMinute);

  const dayOffset = startMin > endMin && currentMin >= startMin ? 1 : 0;
  const targetDay = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));

  let openUtc = localWallTimeToUtc(
    targetDay.getUTCFullYear(),
    targetDay.getUTCMonth() + 1,
    targetDay.getUTCDate(),
    policy.endHour,
    policy.endMinute,
    policy.timezone
  );

  // Guard against DST fall-back repeated hour returning pre-candidate timestamp or quiet instant
  if (openUtc.getTime() <= candidateUtc.getTime() || isInQuietHours(openUtc, policy)) {
    // Advance minute-aligned past the repeated/quiet boundary (bounded max 24h)
    let probeMs = Math.ceil((Math.max(candidateUtc.getTime(), openUtc.getTime()) + 60_000) / 60_000) * 60_000;
    for (let m = 0; m < 24 * 60; m++) {
      const probeDate = new Date(probeMs);
      if (!isInQuietHours(probeDate, policy)) {
        openUtc = probeDate;
        break;
      }
      probeMs += 60_000;
    }
  }

  if (Number.isFinite(jitterSeconds) && jitterSeconds > 0) {
    const jittered = new Date(openUtc.getTime() + Math.trunc(jitterSeconds) * 1000);
    if (isInQuietHours(jittered, policy)) {
      return nextAllowedUtc(jittered, policy, 0);
    }
    return jittered;
  }
  return openUtc;
}

export function computeReminderRunAt(
  nowUtc: Date,
  intervalHours: number,
  policy: QuietHoursPolicy,
  jitterSeconds = 0
): Date {
  assertValidDate(nowUtc, 'nowUtc');
  assertValidQuietHoursPolicy(policy);
  if (!Number.isFinite(intervalHours) || intervalHours < 0) {
    throw new RangeError('intervalHours must be a non-negative finite number');
  }
  const rawCandidate = new Date(nowUtc.getTime() + intervalHours * 60 * 60 * 1000);
  return nextAllowedUtc(rawCandidate, policy, jitterSeconds);
}

export function computeResumeRunAt(
  nowUtc: Date,
  originalRunAtUtc: Date,
  policy: QuietHoursPolicy
): Date {
  assertValidDate(nowUtc, 'nowUtc');
  assertValidDate(originalRunAtUtc, 'originalRunAtUtc');
  assertValidQuietHoursPolicy(policy);
  const baseMs = Math.max(nowUtc.getTime(), originalRunAtUtc.getTime());
  return nextAllowedUtc(new Date(baseMs), policy);
}

/**
 * Deterministic per-student stagger in [0, windowSeconds - 1] so morning
 * quiet-hours wakeups spread evenly instead of hitting 08:00:00 in one burst.
 */
export function computeStudentJitterSeconds(studentId: string, windowSeconds = 900): number {
  if (!Number.isFinite(windowSeconds) || windowSeconds <= 1) return 0;
  let hash = 2166136261;
  for (let i = 0; i < studentId.length; i++) {
    hash ^= studentId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.trunc(windowSeconds);
}

/**
 * Checks whether a CRO work-shift window (e.g. 09:00-19:00 IST) is currently active.
 * Off-duty CRO escalations defer to the start of the next shift instead of paging at night.
 */
export function isWithinCroShift(
  utcDate: Date,
  shiftStartHour: number,
  shiftEndHour: number,
  timeZone = 'Asia/Kolkata'
): boolean {
  const local = getLocalClockParts(utcDate, timeZone);
  const s = Math.max(0, Math.min(23, Math.trunc(shiftStartHour)));
  const e = Math.max(0, Math.min(23, Math.trunc(shiftEndHour)));
  if (s === e) return true;
  if (s < e) {
    return local.hour >= s && local.hour < e;
  }
  return local.hour >= s || local.hour < e;
}

export function nextCroShiftOpenUtc(
  utcDate: Date,
  shiftStartHour: number,
  shiftEndHour: number,
  timeZone = 'Asia/Kolkata'
): Date {
  if (isWithinCroShift(utcDate, shiftStartHour, shiftEndHour, timeZone)) {
    return utcDate;
  }
  const s = Math.max(0, Math.min(23, Math.trunc(shiftStartHour)));
  const e = Math.max(0, Math.min(23, Math.trunc(shiftEndHour)));
  // Quiet hours are the exact complement of [shiftStartHour, shiftEndHour)
  return nextAllowedUtc(utcDate, {
    startHour: e,
    startMinute: 0,
    endHour: s,
    endMinute: 0,
    timezone: timeZone,
  });
}
