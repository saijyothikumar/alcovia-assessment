import { describe, expect, it } from 'vitest';
import {
  computeNextQuestionAndPrune,
  evaluateRule,
  validateQuestionTree,
  type QuestionTree,
} from '../dag-rules';
import {
  canJoinMeetLink,
  canRescheduleSession,
  evaluateDailyLogMiss,
  evaluateMentorSessionMiss,
  evaluateReminderDecision,
  selectCroWithCapacity,
  selectNextChannel,
  shouldTriggerIvrCall,
} from '../escalation';
import {
  computeReminderRunAt,
  computeResumeRunAt,
  computeStudentJitterSeconds,
  isInQuietHours,
  isWithinCroShift,
  nextAllowedUtc,
  nextCroShiftOpenUtc,
  resolveQuietHours,
} from '../quiet-hours';
import {
  assertValidTransition,
  canTransitionStage,
  hasReachedStage,
  shouldExecuteOutboxJob,
} from '../state-machine';
import { encodePublicStudentCode, isValidPublicStudentCode, parsePublicStudentCodes } from '../public-code';
import { E164PhoneSchema, SAFE_PROSE_WHITELIST } from '../validators';

const IST_POLICY = {
  startHour: 20,
  startMinute: 0,
  endHour: 8,
  endMinute: 0,
  timezone: 'Asia/Kolkata',
};

describe('M1 Quiet Hours & IANA Timezone Engine', () => {
  it('handles IST quiet-hours boundaries accurately regardless of server TZ', () => {
    expect(isInQuietHours(new Date('2026-12-13T14:29:00.000Z'), IST_POLICY)).toBe(false);
    expect(isInQuietHours(new Date('2026-12-13T14:30:00.000Z'), IST_POLICY)).toBe(true);
    expect(isInQuietHours(new Date('2026-12-13T16:30:00.000Z'), IST_POLICY)).toBe(true);
    expect(isInQuietHours(new Date('2026-12-14T02:29:00.000Z'), IST_POLICY)).toBe(true);
    expect(isInQuietHours(new Date('2026-12-14T02:30:00.000Z'), IST_POLICY)).toBe(false);
  });

  it('pushes 22:00 IST reminder to exact 08:00 IST next day without skipping', () => {
    const now1800Ist = new Date('2026-12-13T12:30:00.000Z');
    const scheduled = computeReminderRunAt(now1800Ist, 4, IST_POLICY);
    expect(scheduled.toISOString()).toBe('2026-12-14T02:30:00.000Z');

    const at0200Ist = new Date('2026-12-14T20:30:00.000Z');
    expect(nextAllowedUtc(at0200Ist, IST_POLICY).toISOString()).toBe('2026-12-15T02:30:00.000Z');
  });

  it('handles DST spring-forward gap & fall-back repeated hour without returning past timestamps', () => {
    // Spring-forward gap: Europe/Berlin 2026-03-29 02:00 -> 03:00 (endHour 02:30 doesn't exist)
    const berlinGapPolicy = {
      startHour: 1,
      startMinute: 0,
      endHour: 2,
      endMinute: 30,
      timezone: 'Europe/Berlin',
    };
    const berlinAt0145 = new Date('2026-03-29T00:45:00.000Z'); // 01:45 CET
    const berlinOpen = nextAllowedUtc(berlinAt0145, berlinGapPolicy);
    expect(berlinOpen.getTime()).toBeGreaterThan(berlinAt0145.getTime());
    expect(isInQuietHours(berlinOpen, berlinGapPolicy)).toBe(false);

    // Fall-back repeated hour: America/New_York 2026-11-01 01:15 EST (06:15 UTC) with end 01:30
    const nyFallBackPolicy = {
      startHour: 23,
      startMinute: 0,
      endHour: 1,
      endMinute: 30,
      timezone: 'America/New_York',
    };
    const ny0115Est = new Date('2026-11-01T06:15:00.000Z');
    const nyOpen = nextAllowedUtc(ny0115Est, nyFallBackPolicy);
    expect(nyOpen.getTime()).toBeGreaterThan(ny0115Est.getTime());
    expect(isInQuietHours(nyOpen, nyFallBackPolicy)).toBe(false);

    // Non-European spring-forward gaps: Pacific/Auckland 2026-09-27 02:00->03:00 & America/New_York 2026-03-08 02:00->03:00
    const nzGapPolicy = { startHour: 1, startMinute: 0, endHour: 2, endMinute: 30, timezone: 'Pacific/Auckland' };
    const nzAt0145 = new Date('2026-09-26T13:45:00.000Z'); // 01:45 NZST
    const nzOpen = nextAllowedUtc(nzAt0145, nzGapPolicy);
    expect(nzOpen.toISOString()).toBe('2026-09-26T14:00:00.000Z'); // 03:00 NZDT exact gap exit
    expect(isInQuietHours(nzOpen, nzGapPolicy)).toBe(false);

    const nyGapPolicy = { startHour: 1, startMinute: 0, endHour: 2, endMinute: 30, timezone: 'America/New_York' };
    const nyAt0145 = new Date('2026-03-08T06:45:00.000Z'); // 01:45 EST
    const nySpringOpen = nextAllowedUtc(nyAt0145, nyGapPolicy);
    expect(nySpringOpen.toISOString()).toBe('2026-03-08T07:00:00.000Z'); // 03:00 EDT exact gap exit
    expect(isInQuietHours(nySpringOpen, nyGapPolicy)).toBe(false);
  });

  it('validates policy bounds, empty parentTimezone fallback, jitter safety, and negative intervals', () => {
    const fallbackRes = resolveQuietHours(null, IST_POLICY, '   ');
    expect(fallbackRes.timezone).toBe('Asia/Kolkata');

    expect(() =>
      isInQuietHours(new Date('2026-12-13T12:00:00.000Z'), { ...IST_POLICY, startHour: 25 })
    ).toThrow();
    expect(() => computeReminderRunAt(new Date('2026-12-13T12:00:00.000Z'), -2, IST_POLICY)).toThrow();

    // Tight daytime window where excessive jitter would push into next quiet window -> re-clamps safely
    const tightPolicy = { startHour: 10, startMinute: 0, endHour: 9, endMinute: 0, timezone: 'Asia/Kolkata' };
    const at2300Ist = new Date('2026-12-13T17:30:00.000Z');
    const jittered = nextAllowedUtc(at2300Ist, tightPolicy, 7200);
    expect(isInQuietHours(jittered, tightPolicy)).toBe(false);

    const originalDue = new Date('2026-12-13T06:00:00.000Z');
    const resumedAtNight = new Date('2026-12-13T17:00:00.000Z');
    expect(computeResumeRunAt(resumedAtNight, originalDue, IST_POLICY).toISOString()).toBe(
      '2026-12-14T02:30:00.000Z'
    );

    const j1 = computeStudentJitterSeconds('stu-abc', 900);
    const j2 = computeStudentJitterSeconds('stu-abc', 900);
    expect(j1).toBe(j2);
    expect(j1).toBeGreaterThanOrEqual(0);
    expect(j1).toBeLessThan(900);
  });
});

describe('M1 State Machine & Outbox Guard', () => {
  it('enforces valid transitions, ESCALATED_TO_CRO recovery, and monotonic stage checks', () => {
    expect(canTransitionStage('TRIGGERED', 'PARENT_LINK_SENT')).toBe(true);
    expect(canTransitionStage('ESCALATED_TO_CRO', 'ADAPTIVE_ONBOARDED')).toBe(true);
    expect(canTransitionStage('ESCALATED_TO_CRO', 'PARENT_FORM_COMPLETED')).toBe(true);
    expect(canTransitionStage('TRIGGERED', 'ADAPTIVE_ONBOARDED')).toBe(false);
    expect(() => assertValidTransition('TRIGGERED', 'ADAPTIVE_ONBOARDED')).toThrow();
    expect(hasReachedStage('FIRST_LOGIN_DONE', 'APP_INSTALLED')).toBe(true);
    expect(hasReachedStage('PARENT_LINK_SENT', 'APK_LINK_SENT')).toBe(false);
  });

  it('blocks stale or archived outbox jobs via expected_stage and pause flag', () => {
    expect(shouldExecuteOutboxJob('PARENT_LINK_SENT', 'PARENT_LINK_SENT', false)).toBe('EXECUTE');
    expect(shouldExecuteOutboxJob('PARENT_LINK_SENT', 'APK_LINK_SENT', false)).toBe('SUPERSEDED');
    expect(shouldExecuteOutboxJob('ARCHIVED', 'ARCHIVED', false)).toBe('SUPERSEDED');
    expect(shouldExecuteOutboxJob('PARENT_LINK_SENT', 'PARENT_LINK_SENT', true)).toBe('PAUSED');
  });
});

describe('M1 Escalation, Channel Fallback & Non-Snitch Stage 6 Ladder', () => {
  it('stops parent reminders at maxReminders and rejects invalid negative/NaN counts', () => {
    expect(evaluateReminderDecision(0, 5)).toEqual({ action: 'SEND_REMINDER', nextCount: 1 });
    expect(evaluateReminderDecision(5, 5)).toEqual({ action: 'ESCALATE_TO_CRO', nextCount: 5 });
    expect(() => evaluateReminderDecision(Number.NaN, 5)).toThrow();
    expect(() => evaluateReminderDecision(-1, 5)).toThrow();
  });

  it('advances nextStartIndex cleanly, skips duplicate channels, and dead-letters missing contacts', () => {
    const chain = ['whatsapp', 'whatsapp', 'sms', 'email'] as const;
    const step0 = selectNextChannel(chain, 0, { phone: '+919876543210', email: 'p@example.com' });
    expect(step0).toEqual({
      channel: 'whatsapp',
      selectedIndex: 0,
      nextStartIndex: 1,
      deadLetter: false,
    });

    // Using step0.nextStartIndex (1) skips the duplicate 'whatsapp' and selects 'sms' at index 2
    const step1 = selectNextChannel(chain, step0.nextStartIndex, {
      phone: '+919876543210',
      email: 'p@example.com',
    });
    expect(step1).toEqual({
      channel: 'sms',
      selectedIndex: 2,
      nextStartIndex: 3,
      deadLetter: false,
    });

    // NaN startIndex falls back safely to 0
    expect(selectNextChannel(chain, Number.NaN, { phone: '+919876543210', email: null }).channel).toBe(
      'whatsapp'
    );

    // Student with no email dead-letters after SMS fails
    expect(selectNextChannel(chain, step1.nextStartIndex, { phone: '+919876543210', email: null })).toEqual({
      channel: null,
      selectedIndex: 4,
      nextStartIndex: 4,
      deadLetter: true,
    });
  });

  it('implements non-snitch Stage 6 daily log & mentor miss ladder safely on 0/NaN misses', () => {
    expect(evaluateDailyLogMiss(0, 1)).toEqual({
      recipients: [],
      tone: 'none',
      canUseFreeze: false,
      escalate: false,
    });
    expect(() => evaluateDailyLogMiss(Number.NaN, 0)).toThrow();
    expect(evaluateDailyLogMiss(1, 1).recipients).toEqual(['STUDENT']);
    expect(evaluateDailyLogMiss(2, 0).recipients).toEqual(['STUDENT', 'PARENT']);
    expect(evaluateDailyLogMiss(3, 0).escalate).toBe(true);
    expect(evaluateMentorSessionMiss(0).recipients).toEqual([]);
    expect(evaluateMentorSessionMiss(2).escalate).toBe(true);
  });
});

describe('M1 Adaptive Onboarding DAG & Contradiction Pruner', () => {
  const sampleTree: QuestionTree = {
    startNodeId: 'q_track',
    nodes: [
      {
        id: 'q_track',
        prompt: 'Track?',
        type: 'single_select',
        options: [{ value: 'tech_ai', label: 'Tech' }],
        visibilityRule: null,
        nextNodeId: 'q_exam_prep',
      },
      {
        id: 'q_exam_prep',
        prompt: 'Preparing for competitive exam?',
        type: 'boolean',
        options: [
          { value: true, label: 'Yes' },
          { value: false, label: 'No' },
        ],
        visibilityRule: null,
        nextNodeId: 'q_exam_schedule',
      },
      {
        id: 'q_exam_schedule',
        prompt: 'Exam schedule?',
        type: 'single_select',
        options: [{ value: 'olympiad_light', label: 'Light' }],
        visibilityRule: { all: [{ field: 'q_exam_prep', op: 'eq', value: true }] },
        nextNodeId: 'q_non_exam_note',
      },
      {
        id: 'q_non_exam_note',
        prompt: 'What passion project will you build instead?',
        type: 'short_text',
        maxLength: 200,
        visibilityRule: { all: [{ field: 'q_exam_prep', op: 'neq', value: true }] },
        nextNodeId: 'q_drive_goal',
      },
      {
        id: 'q_drive_goal',
        prompt: 'Drive goal?',
        type: 'single_select',
        options: [{ value: 'deep_work', label: 'Deep work' }],
        visibilityRule: null,
        nextNodeId: null,
      },
    ],
  };

  it('prevents prototype pollution, premature neq visibility, and blank/null answers', () => {
    expect(validateQuestionTree(sampleTree)).toEqual({ valid: true, errors: [] });
    expect(evaluateRule({ field: 'toString', op: 'neq', value: 'x' }, {})).toBe(false);
    expect(evaluateRule({ not: { field: 'q_exam_prep', op: 'eq', value: true } }, {})).toBe(false);

    // Before q_exam_prep is answered, neither q_exam_schedule nor q_non_exam_note (neq) should appear
    const initial = computeNextQuestionAndPrune(sampleTree, {});
    expect(initial.visiblePath.map((n) => n.id)).toEqual(['q_track', 'q_exam_prep', 'q_drive_goal']);

    // Blank / null answer is rejected and treated as unanswered
    const nullAns = computeNextQuestionAndPrune(sampleTree, { q_track: null, q_exam_prep: undefined });
    expect(nullAns.nextNode?.id).toBe('q_track');
    expect(nullAns.invalidatedNodeIds).toEqual(['q_track', 'q_exam_prep']);

    // Flip q_exam_prep true -> false prunes q_exam_schedule
    const flipped = computeNextQuestionAndPrune(sampleTree, {
      q_track: 'tech_ai',
      q_exam_prep: false,
      q_exam_schedule: 'olympiad_light',
    });
    expect(flipped.invalidatedNodeIds).toEqual(['q_exam_schedule']);
    expect(flipped.nextNode?.id).toBe('q_non_exam_note');
  });

  it('supports diamond option branching while rejecting forward refs, cycles, and __proto__ IDs', () => {
    const diamondTree: QuestionTree = {
      startNodeId: 'q1',
      nodes: [
        {
          id: 'q1',
          prompt: 'Path?',
          type: 'boolean',
          options: [
            { value: true, label: 'A', nextNodeId: 'q2a' },
            { value: false, label: 'B', nextNodeId: 'q2b' },
          ],
          visibilityRule: null,
          nextNodeId: 'q2a',
        },
        { id: 'q2a', prompt: 'A detail', type: 'short_text', visibilityRule: null, nextNodeId: 'q3' },
        { id: 'q2b', prompt: 'B detail', type: 'short_text', visibilityRule: null, nextNodeId: 'q3' },
        { id: 'q3', prompt: 'Final', type: 'short_text', visibilityRule: null, nextNodeId: null },
      ],
    };
    expect(validateQuestionTree(diamondTree)).toEqual({ valid: true, errors: [] });

    const forwardRefTree: QuestionTree = {
      startNodeId: 'a',
      nodes: [
        {
          id: 'a',
          prompt: 'A',
          type: 'boolean',
          options: [{ value: true, label: 'Yes' }],
          visibilityRule: { field: 'b', op: 'eq', value: true },
          nextNodeId: 'b',
        },
        {
          id: 'b',
          prompt: 'B',
          type: 'boolean',
          options: [{ value: true, label: 'Yes' }],
          visibilityRule: null,
          nextNodeId: null,
        },
      ],
    };
    const bad = validateQuestionTree(forwardRefTree);
    expect(bad.valid).toBe(false);
    expect(bad.errors.some((e) => e.includes('non-prior'))).toBe(true);

    const protoTree: QuestionTree = {
      startNodeId: '__proto__',
      nodes: [
        {
          id: '__proto__',
          prompt: 'Evil',
          type: 'boolean',
          options: [{ value: true, label: 'Yes' }],
          visibilityRule: null,
          nextNodeId: null,
        },
      ],
    };
    expect(validateQuestionTree(protoTree).valid).toBe(false);
    // Verify flipping false -> true reveals conditional branch WITHOUT wiping valid downstream answers
    const unflipped = computeNextQuestionAndPrune(sampleTree, {
      q_track: 'tech_ai',
      q_exam_prep: true,
      q_drive_goal: 'deep_work',
    });
    expect(unflipped.nextNode?.id).toBe('q_exam_schedule');
    expect(unflipped.invalidatedNodeIds).toEqual([]);

    // Supports minLength, allowSkip, and allowOther custom inputs
    const flexibleTree: QuestionTree = {
      startNodeId: 'q1',
      nodes: [
        {
          id: 'q1',
          prompt: 'Pick one',
          type: 'single_select',
          allowOther: true,
          allowSkip: true,
          options: [{ value: 'a', label: 'A' }],
          visibilityRule: null,
          nextNodeId: 'q2',
        },
        {
          id: 'q2',
          prompt: 'Explain in 1-2 lines',
          type: 'short_text',
          minLength: 15,
          maxLength: 200,
          visibilityRule: null,
          nextNodeId: null,
        },
      ],
    };
    const shortRes = computeNextQuestionAndPrune(flexibleTree, { q1: '__SKIP__', q2: 'hi' });
    expect(shortRes.nextNode?.id).toBe('q2');
    expect(shortRes.invalidatedNodeIds).toEqual(['q2']);
    const otherOk = computeNextQuestionAndPrune(flexibleTree, {
      q1: '__OTHER__:Robotics club',
      q2: 'Build an autonomous rover prototype this semester.',
    });
    expect(otherOk.isComplete).toBe(true);
  });

  it('validates 3-layer BASELINE_TREE_V1 branching and multi-hop pruning', async () => {
    const { BASELINE_TREE_V1 } = await import('../../db/seed-common');
    const typedTree = BASELINE_TREE_V1 as QuestionTree;
    expect(validateQuestionTree(typedTree)).toEqual({ valid: true, errors: [] });

    const aiPath = computeNextQuestionAndPrune(typedTree, {
      q_track: 'tech_ai',
      q_coding_exp: true,
    });
    expect(aiPath.visiblePath.map((n) => n.id)).toEqual([
      'q_track',
      'q_coding_exp',
      'q_ai_stack',
      'q_weekly_hours',
      'q_vision_pitch',
    ]);
    expect(aiPath.nextNode?.id).toBe('q_ai_stack');

    // Flip Layer 1 track tech_ai -> business_builder prunes both Layer 2 and Layer 3 tech_ai answers
    const switched = computeNextQuestionAndPrune(typedTree, {
      q_track: 'business_builder',
      q_coding_exp: true,
      q_ai_stack: 'ai_agents',
    });
    expect(switched.invalidatedNodeIds).toEqual(['q_coding_exp', 'q_ai_stack']);
    expect(switched.nextNode?.id).toBe('q_venture_stage');
  });
});

describe('M2 Public Code, Phone & Env Mode Guards', () => {
  it('generates collision-free 6-digit Luhn student codes and detects typos', () => {
    const seen = new Set<string>();
    for (let seq = 1; seq <= 250; seq++) {
      const code = encodePublicStudentCode(seq);
      expect(code).toMatch(/^[1-9]\d{5}$/);
      expect(isValidPublicStudentCode(code)).toBe(true);
      expect(seen.has(code)).toBe(false);
      seen.add(code);

      // Flip last digit -> Luhn validation catches single-digit typo
      const badDigit = String((Number(code[5]) + 1) % 10);
      expect(isValidPublicStudentCode(`${code.slice(0, 5)}${badDigit}`)).toBe(false);
    }
  });

  it('enforces strict Indian 10-digit mobile format and prose whitelist', () => {
    expect(E164PhoneSchema.safeParse('+919876543210').success).toBe(true);
    expect(E164PhoneSchema.safeParse('+91 98765-43210').success).toBe(true);
    expect(E164PhoneSchema.safeParse('+9198765').success).toBe(false);
    expect(E164PhoneSchema.safeParse('+911234567890').success).toBe(false);
    expect(E164PhoneSchema.safeParse('+14155552671').success).toBe(true);

    expect(SAFE_PROSE_WHITELIST.test("Read 2 chapters, felt focused (day 4).")).toBe(true);
    expect(SAFE_PROSE_WHITELIST.test('<script>alert(1)</script>')).toBe(false);
  });

  it('enforces CRO capacity, work-shift quiet hours, IVR trigger, Meet 10m unlock, and <=2d reschedule bounds', () => {
    const picked = selectCroWithCapacity(
      [
        { id: 'c1', activeCount: 25, maxCapacity: 25 },
        { id: 'c2', activeCount: 8, maxCapacity: 25 },
      ],
      'c1'
    );
    expect(picked).toBe('c2');

    const lateUtc = new Date('2026-12-13T16:00:00.000Z');
    expect(isWithinCroShift(lateUtc, 9, 19, 'Asia/Kolkata')).toBe(false);
    const nextShift = nextCroShiftOpenUtc(lateUtc, 9, 19, 'Asia/Kolkata');
    expect(isWithinCroShift(nextShift, 9, 19, 'Asia/Kolkata')).toBe(true);

    expect(shouldTriggerIvrCall(3, 3, 5)).toBe(true);
    expect(shouldTriggerIvrCall(2, 3, 5)).toBe(false);

    const sessAt = new Date('2026-12-15T10:00:00.000Z');
    expect(canJoinMeetLink(sessAt, new Date('2026-12-15T09:45:00.000Z')).allowed).toBe(false);
    expect(canJoinMeetLink(sessAt, new Date('2026-12-15T09:50:00.000Z')).allowed).toBe(true);

    const now = new Date('2026-12-13T10:00:00.000Z');
    expect(canRescheduleSession('completed', now, new Date('2026-12-14T10:00:00.000Z')).ok).toBe(false);
    expect(canRescheduleSession('scheduled', now, new Date('2026-12-17T10:00:00.000Z')).ok).toBe(false);
    expect(canRescheduleSession('scheduled', now, new Date('2026-12-14T10:00:00.000Z')).ok).toBe(true);

    expect(parsePublicStudentCodes('#482913, 102934\n482913  999999')).toEqual(['482913', '102934', '999999']);
  });
});
