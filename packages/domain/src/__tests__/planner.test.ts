import { describe, expect, it } from 'vitest';
import { baselineV1, buildTrainingPlan, planNextQuestion } from '../index.js';

describe('objective-driven planner', () => {
  it('prioritizes a communication-blocking shaky target and marks a retest', () => {
    const question = planNextQuestion({
      mode: 'conversation', sequence: 1, dueTargets: ['tense:past'],
      errors: [
        { kind: 'word_choice', target: 'word_choice:reliability', mastery: 'shaky', occurrences: 1, lastSeenAt: '2026-01-01' },
        { kind: 'tense', target: 'tense:past', mastery: 'shaky', occurrences: 2, lastSeenAt: '2026-01-02', communicationBlocking: true },
      ],
    });
    expect(question.objective.target).toBe('tense:past');
    expect(question.origin).toBe('retest');
    expect(question.promptEn).not.toMatch(/[\u3400-\u9fff]/);
  });

  it('covers new tags and always supplies reference text for shadowing', () => {
    const plan = buildTrainingPlan({ mode: 'shadowing', seed: 'fixed' }, 3);
    expect(plan).toHaveLength(3);
    expect(new Set(plan.map((item) => item.key)).size).toBe(3);
    for (const item of plan) expect(item.referenceAnswer).toBeTruthy();
  });

  it('keeps the diagnostic fixed and comparable', () => {
    expect(baselineV1).toHaveLength(6);
    expect(baselineV1.map((item) => item.key)).toEqual(baselineV1.map((_, index) => `baseline_v1:0${index + 1}`));
    expect(baselineV1[0]?.referenceAnswer).toBeTruthy();
  });
});
