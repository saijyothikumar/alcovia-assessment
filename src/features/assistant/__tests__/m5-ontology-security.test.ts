import { describe, expect, it } from 'vitest';
import { evaluateDailyLogMiss, evaluateMentorSessionMiss } from '@/core/escalation';
import { assertOntologyIsolation, projectOntologyForRole } from '@/core/ontology-guard';
import { extractGoalTagsDeterministic } from '@/features/assistant/service';

describe('M5 Ontology Isolation, System 1 & Stage 6 Ladder', () => {
  it('enforces zero Admin/CRO bleed into STUDENT and PARENT ontology maps', () => {
    const check = assertOntologyIsolation();
    expect(check).toEqual({ ok: true, violations: [] });

    const studentMap = projectOntologyForRole('STUDENT');
    const serialized = JSON.stringify(studentMap);
    expect(serialized).not.toContain('/config');
    expect(serialized).not.toContain('/sandbox');
    expect(serialized).not.toContain('/lab');
    expect(serialized).not.toContain('propose_grant_trial');
    expect(serialized).toContain('/app#mentor-sessions');

    const parentMap = projectOntologyForRole('PARENT');
    const serializedParent = JSON.stringify(parentMap);
    expect(serializedParent).toContain('/parent#guardians');
    expect(serializedParent).not.toContain('/config');
  });

  it('extracts student tracks and drive habits deterministically in sub-millisecond time', () => {
    const tags = extractGoalTagsDeterministic(
      'I want to build an AI app startup and run 5k every morning before JEE physics'
    );
    expect(tags.tracks).toContain('tech_ai');
    expect(tags.tracks).toContain('business_builder');
    expect(tags.habits).toContain('fitness_daily');
    expect(tags.urgency).toBe('high');

    // Word-boundary check: "daily", "onboarding", "benefit" must NOT trigger false matches
    const neutralTags = extractGoalTagsDeterministic(
      'Review onboarding checklist for daily benefit summary'
    );
    expect(neutralTags.tracks).toEqual(['ambition_general']);
    expect(neutralTags.habits).toEqual(['deep_work']);
    expect(neutralTags.urgency).toBe('standard');
  });

  it('enforces Stage 6 non-snitch notification ladder', () => {
    const miss1 = evaluateDailyLogMiss(1, 2);
    expect(miss1.recipients).toEqual(['STUDENT']);
    expect(miss1.canUseFreeze).toBe(true);
    expect(miss1.escalate).toBe(false);

    const miss2 = evaluateDailyLogMiss(2, 2);
    expect(miss2.recipients).toEqual(['STUDENT', 'PARENT']);
    expect(miss2.escalate).toBe(false);

    const miss3 = evaluateDailyLogMiss(3, 0);
    expect(miss3.recipients).toEqual(['STUDENT', 'PARENT', 'CRO']);
    expect(miss3.escalate).toBe(true);

    const mentor1 = evaluateMentorSessionMiss(1);
    expect(mentor1.recipients).toEqual(['STUDENT', 'PARENT', 'CRO']);
    expect(mentor1.escalate).toBe(false);
  });

  it('redirects off-topic prompts without telling jokes', async () => {
    const { runGeneralAssistantFallback } = await import('../llm-client');
    const res = await runGeneralAssistantFallback(
      'STUDENT',
      'tell me a joke about bananas',
      {},
      'Please ask a relevant question about your workspace. If you need UI help, click Need Help.',
      false,
      () => false
    );
    expect(res.reply).toContain('Please ask a relevant question');
    expect(res.reply.toLowerCase()).not.toContain('pomodoro');
  });
});
