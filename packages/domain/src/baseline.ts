import type { QuestionSnapshot, SessionMode } from './contracts.js';

export const BASELINE_VERSION = 'baseline_v1' as const;

export interface BaselineQuestion extends QuestionSnapshot {
  id: string;
  mode: SessionMode;
}

export const baselineV1: readonly BaselineQuestion[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    key: 'baseline_v1:01',
    mode: 'shadowing',
    promptEn: 'Listen and repeat: The refund will appear on your receipt within three business days.',
    referenceAnswer: 'The refund will appear on your receipt within three business days.',
    objective: { target: 'pronunciation:receipt_refund', tags: ['pronunciation', 'completeness'], reason: 'Baseline scripted speech sample', difficulty: 'easy' },
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    key: 'baseline_v1:02',
    mode: 'conversation',
    promptEn: 'Describe your normal morning routine and explain which part you would most like to change.',
    objective: { target: 'fluency:daily_routine', tags: ['fluency', 'tense'], reason: 'Baseline unscripted daily statement', difficulty: 'easy' },
    hint: 'Use three steps: usually, the problem, and one change.',
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    key: 'baseline_v1:03',
    mode: 'conversation',
    promptEn: 'A colleague has missed a deadline that affects your plans. Explain the impact and agree on a new plan.',
    objective: { target: 'interaction:deadline_change', tags: ['interaction', 'transfer'], reason: 'Baseline interaction in a new situation', difficulty: 'medium' },
    hint: 'State the impact before proposing a new time.',
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    key: 'baseline_v1:04',
    mode: 'interview',
    promptEn: 'Tell me about a technical project or production incident you handled. Describe the situation, your actions, and the result.',
    objective: { target: 'structure:star', tags: ['structure', 'technical_expression'], reason: 'Baseline structured interview response', difficulty: 'medium' },
    hint: 'Use situation, task, action, and result; do not invent an unknown result.',
  },
  {
    id: '00000000-0000-4000-8000-000000000005',
    key: 'baseline_v1:05',
    mode: 'interview',
    promptEn: 'What was the most difficult decision in that project, and what would you do differently now?',
    objective: { target: 'interaction:followup', tags: ['followup', 'reflection'], reason: 'Baseline follow-up response', difficulty: 'medium' },
    hint: 'Name one decision, its trade-off, and one lesson.',
  },
  {
    id: '00000000-0000-4000-8000-000000000006',
    key: 'baseline_v1:06',
    mode: 'daily_mix',
    promptEn: 'Describe a mistake you made recently. Then explain what you would have done if you had known the outcome.',
    objective: { target: 'grammar:past_conditional', tags: ['past_tense', 'conditional'], reason: 'Baseline past tense and conditional probe', difficulty: 'medium' },
    hint: 'Use past tense for the event and a third conditional for the alternative.',
  },
] as const;

export function getBaselineQuestion(sequence: number): BaselineQuestion {
  const question = baselineV1[sequence - 1];
  if (!question) throw new RangeError(`Unknown baseline sequence: ${sequence}`);
  return question;
}
