export const STUDENT_STAGES = [
  'TRIGGERED',
  'PARENT_LINK_SENT',
  'PARENT_FORM_COMPLETED',
  'APK_LINK_SENT',
  'APP_INSTALLED',
  'FIRST_LOGIN_DONE',
  'ADAPTIVE_ONBOARDED',
  'ACTIVE_ENGAGED',
  'ESCALATED_TO_CRO',
  'ARCHIVED',
] as const;

export type StudentStage = (typeof STUDENT_STAGES)[number];

const MONOTONIC_STAGE_RANK = new Map<StudentStage, number>([
  ['TRIGGERED', 1],
  ['PARENT_LINK_SENT', 2],
  ['PARENT_FORM_COMPLETED', 3],
  ['APK_LINK_SENT', 4],
  ['APP_INSTALLED', 5],
  ['FIRST_LOGIN_DONE', 6],
  ['ADAPTIVE_ONBOARDED', 7],
  ['ACTIVE_ENGAGED', 8],
]);

const ALLOWED_TRANSITIONS = new Map<StudentStage, ReadonlySet<StudentStage>>([
  ['TRIGGERED', new Set(['PARENT_LINK_SENT', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['PARENT_LINK_SENT', new Set(['PARENT_FORM_COMPLETED', 'APK_LINK_SENT', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['PARENT_FORM_COMPLETED', new Set(['APK_LINK_SENT', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['APK_LINK_SENT', new Set(['APP_INSTALLED', 'FIRST_LOGIN_DONE', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['APP_INSTALLED', new Set(['FIRST_LOGIN_DONE', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['FIRST_LOGIN_DONE', new Set(['ADAPTIVE_ONBOARDED', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['ADAPTIVE_ONBOARDED', new Set(['ACTIVE_ENGAGED', 'ESCALATED_TO_CRO', 'ARCHIVED'])],
  ['ACTIVE_ENGAGED', new Set(['ESCALATED_TO_CRO', 'ARCHIVED'])],
  [
    'ESCALATED_TO_CRO',
    new Set([
      'TRIGGERED',
      'PARENT_LINK_SENT',
      'PARENT_FORM_COMPLETED',
      'APK_LINK_SENT',
      'APP_INSTALLED',
      'FIRST_LOGIN_DONE',
      'ADAPTIVE_ONBOARDED',
      'ACTIVE_ENGAGED',
      'ARCHIVED',
    ]),
  ],
  ['ARCHIVED', new Set()],
]);

export function canTransitionStage(from: StudentStage, to: StudentStage): boolean {
  if (from === to) return false;
  return ALLOWED_TRANSITIONS.get(from)?.has(to) ?? false;
}

export function assertValidTransition(from: StudentStage, to: StudentStage): void {
  if (!canTransitionStage(from, to)) {
    throw new Error(`Invalid student stage transition: ${from} -> ${to}`);
  }
}

export function hasReachedStage(current: StudentStage, target: StudentStage): boolean {
  if (current === target) return true;
  const currentRank = MONOTONIC_STAGE_RANK.get(current);
  const targetRank = MONOTONIC_STAGE_RANK.get(target);
  if (currentRank === undefined || targetRank === undefined) return false;
  return currentRank >= targetRank;
}

export function isIdempotentNoOpTransition(current: StudentStage, target: StudentStage): boolean {
  return current === target || hasReachedStage(current, target);
}

export type OutboxPreCheckResult = 'EXECUTE' | 'SUPERSEDED' | 'PAUSED';

export function shouldExecuteOutboxJob(
  expectedStage: StudentStage,
  currentStage: StudentStage,
  automationPaused: boolean
): OutboxPreCheckResult {
  if (currentStage === 'ARCHIVED') {
    return 'SUPERSEDED';
  }
  const matchesApkBootWindow =
    expectedStage === 'APK_LINK_SENT' && currentStage === 'APP_INSTALLED';
  if (currentStage !== expectedStage && !matchesApkBootWindow) {
    return 'SUPERSEDED';
  }
  if (automationPaused) {
    return 'PAUSED';
  }
  return 'EXECUTE';
}
