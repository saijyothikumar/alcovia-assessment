export type NotificationChannel = 'whatsapp' | 'sms' | 'email' | 'ivr_call';

const VALID_CHANNELS = new Set<NotificationChannel>(['whatsapp', 'sms', 'email', 'ivr_call']);

export interface RecipientContacts {
  phone?: string | null;
  email?: string | null;
}

export function evaluateReminderDecision(
  currentReminderCount: number,
  maxReminders: number
): { action: 'SEND_REMINDER' | 'ESCALATE_TO_CRO'; nextCount: number } {
  if (!Number.isInteger(currentReminderCount) || currentReminderCount < 0) {
    throw new RangeError('currentReminderCount must be a non-negative integer');
  }
  if (!Number.isInteger(maxReminders) || maxReminders < 0) {
    throw new RangeError('maxReminders must be a non-negative integer');
  }
  if (currentReminderCount >= maxReminders) {
    return { action: 'ESCALATE_TO_CRO', nextCount: currentReminderCount };
  }
  return { action: 'SEND_REMINDER', nextCount: currentReminderCount + 1 };
}

export function selectNextChannel(
  fallbackChain: readonly NotificationChannel[],
  startIndex: number,
  contacts: RecipientContacts
): {
  channel: NotificationChannel | null;
  selectedIndex: number;
  nextStartIndex: number;
  deadLetter: boolean;
} {
  const start = Number.isFinite(startIndex) ? Math.max(0, Math.trunc(startIndex)) : 0;
  const alreadyTried = new Set<NotificationChannel>(fallbackChain.slice(0, start));

  const hasPhone = Boolean(contacts.phone && contacts.phone.trim().length > 0);
  const hasEmail = Boolean(contacts.email && contacts.email.trim().length > 0);

  for (let i = start; i < fallbackChain.length; i++) {
    const ch = fallbackChain[i];
    if (!ch) continue;
    if (!VALID_CHANNELS.has(ch)) {
      throw new Error(`Unsupported notification channel in chain: ${String(ch)}`);
    }
    if (alreadyTried.has(ch)) continue;
    alreadyTried.add(ch);

    if ((ch === 'whatsapp' || ch === 'sms' || ch === 'ivr_call') && hasPhone) {
      return { channel: ch, selectedIndex: i, nextStartIndex: i + 1, deadLetter: false };
    }
    if (ch === 'email' && hasEmail) {
      return { channel: ch, selectedIndex: i, nextStartIndex: i + 1, deadLetter: false };
    }
  }
  return {
    channel: null,
    selectedIndex: fallbackChain.length,
    nextStartIndex: fallbackChain.length,
    deadLetter: true,
  };
}

export interface EngagementNudgeDecision {
  recipients: Array<'STUDENT' | 'PARENT' | 'CRO'>;
  tone: 'none' | 'gentle_nudge' | 'supportive_checkin' | 'mentor_alert' | 'cro_escalation';
  canUseFreeze: boolean;
  escalate: boolean;
}

/**
 * Non-snitch Stage 6 daily log ladder:
 * <=0 misses -> no action
 * Miss 1 -> student-only nudge (+ earned Streak Freeze option)
 * Miss 2 -> supportive student + parent check-in
 * Miss 3+ -> student + parent + CRO escalation with context
 */
export function evaluateDailyLogMiss(
  consecutiveMisses: number,
  streakFreezesAvailable: number
): EngagementNudgeDecision {
  if (!Number.isInteger(consecutiveMisses) || !Number.isInteger(streakFreezesAvailable)) {
    throw new RangeError('Miss and freeze counts must be integers');
  }
  if (consecutiveMisses <= 0) {
    return { recipients: [], tone: 'none', canUseFreeze: false, escalate: false };
  }
  if (consecutiveMisses === 1) {
    return {
      recipients: ['STUDENT'],
      tone: 'gentle_nudge',
      canUseFreeze: streakFreezesAvailable > 0,
      escalate: false,
    };
  }
  if (consecutiveMisses === 2) {
    return {
      recipients: ['STUDENT', 'PARENT'],
      tone: 'supportive_checkin',
      canUseFreeze: false,
      escalate: false,
    };
  }
  return {
    recipients: ['STUDENT', 'PARENT', 'CRO'],
    tone: 'cro_escalation',
    canUseFreeze: false,
    escalate: true,
  };
}

export function evaluateMentorSessionMiss(consecutiveMentorMisses: number): EngagementNudgeDecision {
  if (!Number.isInteger(consecutiveMentorMisses)) {
    throw new RangeError('consecutiveMentorMisses must be an integer');
  }
  if (consecutiveMentorMisses <= 0) {
    return { recipients: [], tone: 'none', canUseFreeze: false, escalate: false };
  }
  return {
    recipients: ['STUDENT', 'PARENT', 'CRO'],
    tone: consecutiveMentorMisses >= 2 ? 'cro_escalation' : 'mentor_alert',
    canUseFreeze: false,
    escalate: consecutiveMentorMisses >= 2,
  };
}

export interface CroCapacityCandidate {
  id: string;
  activeCount: number;
  maxCapacity: number;
}

/**
 * Auto-assigns a new enrollment to the preferred CRO if under capacity,
 * otherwise routes to the active CRO with the lowest load under capacity.
 */
export function selectCroWithCapacity(
  cros: readonly CroCapacityCandidate[],
  preferredCroId?: string | null
): string | null {
  if (cros.length === 0) return null;
  if (preferredCroId) {
    const preferred = cros.find((c) => c.id === preferredCroId);
    if (preferred && preferred.activeCount < preferred.maxCapacity) {
      return preferred.id;
    }
  }
  const underCap = [...cros]
    .filter((c) => c.activeCount < c.maxCapacity)
    .sort((a, b) => a.activeCount - b.activeCount);
  if (underCap[0]) return underCap[0].id;
  const fallback = [...cros].sort((a, b) => a.activeCount - b.activeCount);
  return fallback[0]?.id ?? null;
}

export function shouldTriggerIvrCall(
  reminderAttemptNumber: number,
  ivrTriggerAfterAttempt = 3,
  maxReminders = 5
): boolean {
  if (!Number.isInteger(reminderAttemptNumber) || reminderAttemptNumber <= 0) return false;
  return reminderAttemptNumber === ivrTriggerAfterAttempt && reminderAttemptNumber < maxReminders;
}

/**
 * Meet link unlocks 10 minutes before scheduled start and stays open 90 minutes past start.
 */
export function canJoinMeetLink(scheduledAt: Date, now: Date): {
  allowed: boolean;
  opensAt: Date;
  reason: string;
} {
  const opensAt = new Date(scheduledAt.getTime() - 10 * 60 * 1000);
  const closesAt = new Date(scheduledAt.getTime() + 90 * 60 * 1000);
  if (now.getTime() < opensAt.getTime()) {
    return { allowed: false, opensAt, reason: 'Join link unlocks 10 minutes before the session' };
  }
  if (now.getTime() > closesAt.getTime()) {
    return { allowed: false, opensAt, reason: 'Session window has ended' };
  }
  return { allowed: true, opensAt, reason: 'Ready to join' };
}

/**
 * Rescheduling is strictly permitted ONLY for non-completed/non-missed sessions,
 * and the new time must sit within [now + 15m, now + 48h] (within 2 days).
 */
export function canRescheduleSession(
  status: string,
  now: Date,
  newScheduledAt: Date
): { ok: boolean; error?: string } {
  if (status === 'completed' || status === 'missed' || status === 'cancelled') {
    return { ok: false, error: `Cannot reschedule a ${status} mentor session` };
  }
  const minMs = now.getTime() + 15 * 60 * 1000;
  const maxMs = now.getTime() + 48 * 60 * 60 * 1000;
  const targetMs = newScheduledAt.getTime();
  if (!Number.isFinite(targetMs) || targetMs < minMs || targetMs > maxMs) {
    return { ok: false, error: 'Rescheduled time must be within the next 2 days (48 hours)' };
  }
  return { ok: true };
}
