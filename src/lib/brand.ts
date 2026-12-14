export const ORG_NAME = process.env.NEXT_PUBLIC_ORG_NAME?.trim() || 'Org';

export const ORG_SYSTEM_EMAIL_DOMAIN = 'org-portal.local';

export const COMMON_TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India Standard Time (IST)' },
  { value: 'Asia/Dubai', label: 'Gulf Standard Time (GST)' },
  { value: 'Asia/Singapore', label: 'Singapore Time (SGT)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'America/New_York', label: 'US Eastern (ET)' },
] as const;

export function formatDateTime12h(
  iso: string | Date,
  timeZone = 'Asia/Kolkata',
  includeZoneSuffix = true
): string {
  try {
    const d = iso instanceof Date ? iso : new Date(iso);
    const base = new Intl.DateTimeFormat('en-IN', {
      timeZone,
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    const tzLabel = timeZone === 'Asia/Kolkata' ? 'IST' : timeZone.split('/').pop()?.replace(/_/g, ' ') ?? timeZone;
    return includeZoneSuffix ? `${base} ${tzLabel}` : base;
  } catch {
    return typeof iso === 'string' ? iso : iso.toISOString();
  }
}

export function formatHour12h(hour24: number): string {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:00 ${period}`;
}

export type RagTone = 'green' | 'amber' | 'red' | 'neutral';

export function getRagBadgeClasses(tone: RagTone): string {
  switch (tone) {
    case 'green':
      return 'border border-emerald-200 bg-emerald-50 text-emerald-900';
    case 'amber':
      return 'border border-amber-200 bg-amber-50 text-amber-900';
    case 'red':
      return 'border border-red-200 bg-red-50 text-red-800';
    default:
      return 'border border-black/10 bg-[#f7f7f3] text-[#555854]';
  }
}

export function getStageMeta(stage: string): {
  label: string;
  description: string;
  tone: RagTone;
} {
  switch (stage) {
    case 'TRIGGERED':
      return {
        label: 'Enrolled',
        description: 'Enrollment started and waiting for the parent onboarding invite.',
        tone: 'amber',
      };
    case 'PARENT_LINK_SENT':
      return {
        label: 'Awaiting Parent Form',
        description: 'Parent consent link sent; reminders follow configured quiet hours.',
        tone: 'amber',
      };
    case 'ESCALATED_TO_CRO':
      return {
        label: 'Escalated to Advisor',
        description: 'Maximum follow-ups reached; Advisor (CRO) follow-up required.',
        tone: 'red',
      };
    case 'PARENT_FORM_COMPLETED':
      return {
        label: 'Form Completed',
        description: 'Parent consent recorded; mobile app link is being queued.',
        tone: 'amber',
      };
    case 'APK_LINK_SENT':
      return {
        label: 'App Link Sent',
        description: 'Install link dispatched; awaiting mobile app setup.',
        tone: 'amber',
      };
    case 'APP_INSTALLED':
      return {
        label: 'App Installed',
        description: 'Device install detected; reminders remain active until first sign-in.',
        tone: 'amber',
      };
    case 'FIRST_LOGIN_DONE':
      return {
        label: 'Signed In',
        description: 'First sign-in confirmed; onboarding questions are ready.',
        tone: 'green',
      };
    case 'ADAPTIVE_ONBOARDED':
      return {
        label: 'Profile Complete',
        description: 'Onboarding questions completed and personalized track unlocked.',
        tone: 'green',
      };
    case 'ACTIVE_ENGAGED':
      return {
        label: 'Engaged Builder',
        description: 'Completed onboarding and actively tracking daily goals and sessions.',
        tone: 'green',
      };
    case 'ARCHIVED':
      return {
        label: 'Archived',
        description: 'Record archived from active automation.',
        tone: 'neutral',
      };
    default:
      return {
        label: stage.replace(/_/g, ' '),
        description: 'Current cohort lifecycle milestone.',
        tone: 'neutral',
      };
  }
}

export interface StudentRankMeta {
  title: string;
  tier: string;
  nextHint: string;
}

export function getStudentRank(
  streakDays: number,
  loggedCount: number,
  completedVentures: number
): StudentRankMeta {
  const score = streakDays * 2 + loggedCount + completedVentures * 8;
  if (score >= 45 || completedVentures >= 2) {
    return {
      title: 'Trailblazer',
      tier: 'Tier V',
      nextHint: 'Top cohort builder rank achieved',
    };
  }
  if (score >= 28) {
    return {
      title: 'Venture Fellow',
      tier: 'Tier IV',
      nextHint: 'Keep logging streaks and ship a venture milestone for Trailblazer',
    };
  }
  if (score >= 16) {
    return {
      title: 'Catalyst',
      tier: 'Tier III',
      nextHint: 'Build momentum toward Venture Fellow',
    };
  }
  if (score >= 6 || streakDays >= 2) {
    return {
      title: 'Builder',
      tier: 'Tier II',
      nextHint: 'Maintain a 5-day streak to reach Catalyst',
    };
  }
  return {
    title: 'Scout',
    tier: 'Tier I',
    nextHint: 'Complete daily check-ins and start a venture to rank up',
  };
}

/**
 * Formats a Date into `YYYY-MM-DD` inside the given IANA timezone (Asia/Kolkata default).
 */
export function formatIstDateKey(date: Date, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}
