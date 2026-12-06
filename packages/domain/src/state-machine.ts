import type { AnswerType, CoachOutput, EvalStatus, PrimaryAction, SessionActionType, SessionKind } from './contracts.js';
import type { AttemptAnalysis } from './analysis.js';

export const MAX_QUESTION_ROUNDS = 3 as const;
export const terminalEvalStatuses: readonly EvalStatus[] = ['done', 'failed', 'quota_blocked', 'skipped'];

export interface SessionCursor {
  sessionQuestionId: string;
  round: number;
  pendingAction: 'answer' | 'wait' | 'retry' | 'next';
  shownHint: boolean;
  /** 教练基于上一轮生成的追问；下一轮作答时作为题面展示。 */
  followupPrompt?: string;
}

export interface StateQuestion {
  id: string;
  seq: number;
  correctionRounds: number;
  shownHint: boolean;
}

export interface StateAttempt {
  id: string;
  answerType: AnswerType;
  hintRequested: boolean;
  evalStatus: EvalStatus;
}

export interface AttemptRuleInput {
  kind: SessionKind;
  cursor: SessionCursor;
  question: StateQuestion;
  attempts: readonly StateAttempt[];
  answerType: AnswerType;
  hintRequested: boolean;
}

export class StateRuleError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'StateRuleError';
  }
}

export function isAttemptActive(attempt: StateAttempt): boolean {
  return attempt.evalStatus === 'queued' || attempt.evalStatus === 'running';
}

export function assertAttemptAllowed(input: AttemptRuleInput): void {
  if (input.cursor.sessionQuestionId !== input.question.id) {
    throw new StateRuleError('The question is not the current session question', 'NOT_CURRENT_QUESTION');
  }
  if (input.attempts.some(isAttemptActive)) {
    throw new StateRuleError('This question already has an active attempt', 'ACTIVE_ATTEMPT_EXISTS');
  }
  if (input.cursor.round > MAX_QUESTION_ROUNDS || input.attempts.length >= MAX_QUESTION_ROUNDS) {
    throw new StateRuleError('This question has reached the three-round limit', 'ROUND_LIMIT');
  }
  if (input.kind === 'diagnostic') {
    if (input.attempts.length > 0 || input.answerType !== 'first_answer' || input.hintRequested || input.cursor.shownHint) {
      throw new StateRuleError('Diagnostic questions allow one independent answer without hints', 'DIAGNOSTIC_SINGLE_ANSWER');
    }
    return;
  }
  if (input.attempts.length === 0) {
    const validFirstType = input.kind === 'review' ? input.answerType === 'transfer_retest' : input.answerType === 'first_answer';
    if (!validFirstType || input.hintRequested || input.cursor.shownHint) {
      throw new StateRuleError('The first answer must be independent and cannot request a hint', 'FIRST_ANSWER_HINT_FORBIDDEN');
    }
    return;
  }
  if (input.cursor.pendingAction !== 'answer') {
    throw new StateRuleError('Execute the current primary action before submitting another answer', 'ACTION_REQUIRED');
  }
  const expected: AnswerType = input.cursor.shownHint ? 'post_hint' : 'reanswer';
  if (input.answerType !== expected) {
    throw new StateRuleError(`Expected answerType ${expected}`, 'ANSWER_TYPE_MISMATCH');
  }
  if (input.answerType === 'reanswer' && input.hintRequested) {
    throw new StateRuleError('A reanswer cannot silently request a hint', 'HINT_ACTION_REQUIRED');
  }
}

export function evaluationPrimaryAction(input: {
  kind: SessionKind;
  round: number;
  evalStatus: EvalStatus;
  coach?: CoachOutput | null;
  analysis?: AttemptAnalysis | null;
}): Exclude<SessionCursor['pendingAction'], 'answer' | 'wait'> {
  if (input.kind === 'diagnostic' || input.evalStatus !== 'done') return 'next';
  if (input.analysis) {
    return input.analysis.completion.achieved || input.round >= input.analysis.completion.max_rounds ? 'next' : 'retry';
  }
  if (input.round >= MAX_QUESTION_ROUNDS) return 'next';
  const shouldRetry = (input.coach?.errors.length ?? 0) > 0 || input.coach?.next_action === 'reanswer_same_question';
  return shouldRetry ? 'retry' : 'next';
}

export function primaryActionForCursor(cursor: SessionCursor): PrimaryAction {
  return cursor.pendingAction === 'retry' ? 'retry' : cursor.pendingAction === 'next' ? 'next' : 'answer';
}

export function applySessionAction(input: {
  kind: SessionKind;
  action: SessionActionType;
  cursor: SessionCursor;
  attempts: readonly StateAttempt[];
  isLastQuestion: boolean;
}): { cursor: SessionCursor; complete: boolean; advance: boolean; correctionRoundsDelta: number; skipped: boolean } {
  const { action, cursor } = input;
  if (action === 'finish') {
    if (input.attempts.some(isAttemptActive)) throw new StateRuleError('Wait for the active attempt before finishing', 'ACTIVE_ATTEMPT_EXISTS');
    return { cursor: { ...cursor, pendingAction: 'wait' }, complete: true, advance: false, correctionRoundsDelta: 0, skipped: false };
  }
  if (action === 'skip') {
    if (input.attempts.some(isAttemptActive)) throw new StateRuleError('Wait for the active attempt before skipping', 'ACTIVE_ATTEMPT_EXISTS');
    return {
      cursor: { ...cursor, pendingAction: 'wait' },
      complete: input.isLastQuestion,
      advance: !input.isLastQuestion,
      correctionRoundsDelta: 0,
      skipped: true,
    };
  }
  if (action === 'hint') {
    if (input.kind === 'diagnostic') throw new StateRuleError('Hints are disabled during diagnostics', 'DIAGNOSTIC_HINT_FORBIDDEN');
    if (input.attempts.length === 0 || input.attempts.some(isAttemptActive)) {
      throw new StateRuleError('A hint is available only after an independent answer', 'FIRST_ANSWER_HINT_FORBIDDEN');
    }
    if (cursor.shownHint) throw new StateRuleError('The hint has already been shown', 'HINT_ALREADY_SHOWN');
    if (cursor.pendingAction !== 'retry' || cursor.round >= MAX_QUESTION_ROUNDS) {
      throw new StateRuleError('A hint is not the available action for this round', 'HINT_NOT_AVAILABLE');
    }
    return { cursor: { ...cursor, round: cursor.round + 1, shownHint: true, pendingAction: 'answer' }, complete: false, advance: false, correctionRoundsDelta: 1, skipped: false };
  }
  if (action === 'retry') {
    if (input.kind === 'diagnostic') throw new StateRuleError('Retries are disabled during diagnostics', 'DIAGNOSTIC_RETRY_FORBIDDEN');
    if (cursor.pendingAction !== 'retry') throw new StateRuleError('Retry is not the current primary action', 'RETRY_NOT_AVAILABLE');
    if (cursor.round >= MAX_QUESTION_ROUNDS) throw new StateRuleError('This question has reached the three-round limit', 'ROUND_LIMIT');
    return {
      cursor: { ...cursor, round: cursor.round + 1, pendingAction: 'answer' },
      complete: false,
      advance: false,
      correctionRoundsDelta: 1,
      skipped: false,
    };
  }
  if (cursor.pendingAction !== 'next') throw new StateRuleError('Next is not the current primary action', 'NEXT_NOT_AVAILABLE');
  return {
    cursor: { ...cursor, pendingAction: 'wait' },
    complete: input.isLastQuestion,
    advance: !input.isLastQuestion,
    correctionRoundsDelta: 0,
    skipped: false,
  };
}
