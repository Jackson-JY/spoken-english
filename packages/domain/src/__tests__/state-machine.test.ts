import { describe, expect, it } from 'vitest';
import {
  applySessionAction,
  assertAttemptAllowed,
  evaluationPrimaryAction,
  primaryActionForCursor,
  StateRuleError,
  type SessionCursor,
} from '../index.js';

const cursor = (override: Partial<SessionCursor> = {}): SessionCursor => ({
  sessionQuestionId: 'q1', round: 1, pendingAction: 'answer', shownHint: false, ...override,
});
const question = { id: 'q1', seq: 1, correctionRounds: 0, shownHint: false };

describe('server session state machine', () => {
  it('skips the current question or finishes the day immediately', () => {
    const attempts = [{ id: 'a1', answerType: 'first_answer' as const, hintRequested: false, evalStatus: 'done' as const }];
    const skip = applySessionAction({ kind: 'training', action: 'skip', cursor: cursor({ pendingAction: 'next' }), attempts, isLastQuestion: false });
    expect(skip).toMatchObject({ skipped: true, advance: true, complete: false });
    const skipLast = applySessionAction({ kind: 'training', action: 'skip', cursor: cursor({ pendingAction: 'next' }), attempts, isLastQuestion: true });
    expect(skipLast).toMatchObject({ skipped: true, advance: false, complete: true });
    const finish = applySessionAction({ kind: 'training', action: 'finish', cursor: cursor({ pendingAction: 'retry' }), attempts, isLastQuestion: false });
    expect(finish).toMatchObject({ skipped: false, advance: false, complete: true });
    expect(() => applySessionAction({
      kind: 'training', action: 'skip', cursor: cursor(),
      attempts: [{ id: 'a2', answerType: 'first_answer', hintRequested: false, evalStatus: 'running' }], isLastQuestion: false,
    })).toThrow('active attempt');
  });

  it('forbids a hint on the first answer and allows only one active attempt', () => {
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: cursor(), question, attempts: [], answerType: 'first_answer', hintRequested: true,
    })).toThrowError(StateRuleError);
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: cursor({ pendingAction: 'wait' }), question,
      attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'running' }],
      answerType: 'reanswer', hintRequested: false,
    })).toThrow('active attempt');
  });

  it('requires an explicit action and enforces three total rounds', () => {
    const attempts = [{ id: 'a1', answerType: 'first_answer' as const, hintRequested: false, evalStatus: 'done' as const }];
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: cursor({ pendingAction: 'retry' }), question, attempts, answerType: 'reanswer', hintRequested: false,
    })).toThrow('current primary action');
    const retry = applySessionAction({ kind: 'training', action: 'retry', cursor: cursor({ pendingAction: 'retry' }), attempts, isLastQuestion: false });
    expect(retry.cursor).toMatchObject({ round: 2, pendingAction: 'answer' });
    expect(() => applySessionAction({
      kind: 'training', action: 'retry', cursor: cursor({ round: 3, pendingAction: 'retry' }),
      attempts: [...attempts, { id: 'a2', answerType: 'reanswer', hintRequested: false, evalStatus: 'done' }], isLastQuestion: false,
    })).toThrow('three-round');
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: cursor({ round: 3, pendingAction: 'answer' }), question,
      attempts: [...attempts, { id: 'a2', answerType: 'reanswer', hintRequested: false, evalStatus: 'done' }],
      answerType: 'reanswer', hintRequested: false,
    })).not.toThrow();
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: cursor({ round: 3, pendingAction: 'answer' }), question,
      attempts: [...attempts,
        { id: 'a2', answerType: 'reanswer', hintRequested: false, evalStatus: 'done' },
        { id: 'a3', answerType: 'reanswer', hintRequested: false, evalStatus: 'done' }],
      answerType: 'reanswer', hintRequested: false,
    })).toThrow('three-round');
    expect(evaluationPrimaryAction({ kind: 'training', round: 3, evalStatus: 'done', coach: null })).toBe('next');
  });

  it('gives diagnostic questions no hints or retries and one next action', () => {
    expect(evaluationPrimaryAction({ kind: 'diagnostic', round: 1, evalStatus: 'done' })).toBe('next');
    expect(primaryActionForCursor(cursor({ pendingAction: 'next' }))).toBe('next');
    expect(() => applySessionAction({ kind: 'diagnostic', action: 'hint', cursor: cursor({ pendingAction: 'next' }), attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'done' }], isLastQuestion: false })).toThrow('disabled');
    expect(() => assertAttemptAllowed({
      kind: 'diagnostic', cursor: cursor({ pendingAction: 'next' }), question,
      attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'done' }],
      answerType: 'reanswer', hintRequested: false,
    })).toThrow('Diagnostic');
  });

  it('shows a hint once and changes the next answer type to post_hint', () => {
    const shown = applySessionAction({
      kind: 'training', action: 'hint', cursor: cursor({ pendingAction: 'retry' }),
      attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'done' }], isLastQuestion: false,
    });
    expect(shown.cursor).toMatchObject({ round: 2, shownHint: true, pendingAction: 'answer' });
    expect(() => assertAttemptAllowed({
      kind: 'training', cursor: shown.cursor, question: { ...question, shownHint: true },
      attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'done' }],
      answerType: 'reanswer', hintRequested: false,
    })).toThrow('post_hint');
    expect(() => applySessionAction({
      kind: 'training', action: 'hint', cursor: { ...shown.cursor, pendingAction: 'retry' },
      attempts: [{ id: 'a1', answerType: 'first_answer', hintRequested: false, evalStatus: 'done' }], isLastQuestion: false,
    })).toThrow('already');
  });
});
