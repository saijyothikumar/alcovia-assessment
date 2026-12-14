export interface Clock {
  now(): Date;
}

/**
 * VirtualClock offsets real time by a persisted delta (offsetMs).
 * Use ONLY for domain scheduling, outbox run_at, SLA durations, and onboarding/APK tokens.
 * Never use VirtualClock to validate interactive user login session cookies.
 */
export class VirtualClock implements Clock {
  private offsetMs: number;

  constructor(offsetMs: number | string = 0) {
    const parsed = typeof offsetMs === 'string' ? Number(offsetMs) : offsetMs;
    if (!Number.isSafeInteger(parsed)) {
      throw new Error('VirtualClock offsetMs must be a safe integer');
    }
    this.offsetMs = parsed;
  }

  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  getOffsetMs(): number {
    return this.offsetMs;
  }

  setOffsetMs(offsetMs: number | string): void {
    const parsed = typeof offsetMs === 'string' ? Number(offsetMs) : offsetMs;
    if (!Number.isSafeInteger(parsed)) {
      throw new Error('VirtualClock offsetMs must be a safe integer');
    }
    this.offsetMs = parsed;
  }

  advanceByMs(deltaMs: number): Date {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) {
      throw new Error('VirtualClock advanceByMs requires a non-negative finite number');
    }
    this.offsetMs += Math.trunc(deltaMs);
    return this.now();
  }

  jumpTo(targetDate: Date, realNow: Date = new Date()): Date {
    this.offsetMs = targetDate.getTime() - realNow.getTime();
    return this.now();
  }
}

export class FixedClock implements Clock {
  constructor(private current: Date) {}

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(next: Date): void {
    this.current = new Date(next.getTime());
  }

  advanceMs(deltaMs: number): Date {
    this.current = new Date(this.current.getTime() + deltaMs);
    return this.now();
  }
}
