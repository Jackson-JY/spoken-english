import type {
  AnswerType, AttemptAnalysis, AttemptView, AuthUser, CoachOutput, EvalStatus, FluencyMetrics, Objective, QuestionSnapshot,
  Scores, SessionKind, SessionMode, SessionView, WordTiming,
} from '@spoken/domain';
import { buildL1Feedback, classifyQuestionType, completionPolicy, suggestedSecondsForRound } from '@spoken/domain';
import type { SessionCursor } from '@spoken/domain';

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: 'user' | 'admin';
  display_name: string | null;
  status: 'active' | 'disabled';
  monthly_cap_minutes: number;
  created_at: Date | string;
  last_login_at: Date | string | null;
  password_changed_at: Date | string | null;
}

export interface SessionRow {
  id: string;
  user_id: string;
  mode: SessionMode;
  kind: SessionKind;
  status: 'active' | 'paused' | 'completed';
  cursor: SessionCursor;
  total: number;
  day_no: number;
  planned_minutes: number;
  intro_summary: string | null;
  summary: Record<string, unknown> | null;
  assessor: string;
  coach: string;
  started_at: Date | string;
  ended_at: Date | string | null;
  active_seconds: number;
  created_at: Date | string;
}

export interface SessionQuestionRow {
  id: string;
  session_id: string;
  user_id: string;
  question_id: string | null;
  question_snapshot: QuestionSnapshot;
  origin: 'seed' | 'generated' | 'retest';
  objective: Objective;
  generated_from_attempt_id: string | null;
  seq: number;
  status: 'pending' | 'in_progress' | 'done' | 'parked';
  correction_rounds: number;
  first_answer_independent: boolean;
  shown_hint: boolean;
  created_at: Date | string;
}

export interface AttemptRow {
  id: string;
  user_id: string;
  session_id: string;
  session_question_id: string;
  attempt_no: number;
  answer_type: AnswerType;
  hint_requested: boolean;
  client_attempt_id: string;
  audio_key: string | null;
  audio_mime: string | null;
  audio_ms: number | null;
  eval_audio_ms: number | null;
  text_answer: string | null;
  raw_transcript: string | null;
  revised_transcript: string | null;
  transcript_state: 'raw' | 'revised' | 'unverified';
  suspected_misjudgement: boolean;
  eval_mode: 'unscripted' | 'scripted';
  eval_config: Record<string, unknown>;
  eval_status: EvalStatus;
  scores: Scores | null;
  billing_status: 'billable' | 'not_billed' | 'unknown';
  provider: string;
  coach: CoachOutput | null;
  analysis?: AttemptAnalysis | null;
  error_message: string | null;
  submitted_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
  words?: WordTiming[] | null;
  fluency?: FluencyMetrics | null;
  azure_request_id?: string | null;
}

export interface SessionBundle {
  session: SessionRow;
  questions: SessionQuestionRow[];
  attempts: AttemptRow[];
}

export function isoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id, username: row.username, displayName: row.display_name, role: row.role,
    status: row.status, monthlyCapMinutes: row.monthly_cap_minutes,
  };
}

export function toAttemptView(row: AttemptRow): AttemptView {
  const analysis = row.analysis ?? null;
  const feedback = analysis && row.coach ? buildL1Feedback({ ack: row.coach.ack, analysis }) : null;
  return {
    id: row.id, sessionId: row.session_id, sessionQuestionId: row.session_question_id,
    attemptNo: row.attempt_no, answerType: row.answer_type, hintRequested: row.hint_requested,
    clientAttemptId: row.client_attempt_id, status: row.eval_status,
    audioUrl: row.audio_key ? `/api/audio/${row.id}` : null, audioMs: row.audio_ms,
    textAnswer: row.text_answer, rawTranscript: row.raw_transcript, revisedTranscript: row.revised_transcript,
    transcriptState: row.transcript_state, suspectedMisjudgement: row.suspected_misjudgement,
    scores: row.scores, provider: row.provider, billingStatus: row.billing_status, coach: row.coach,
    words: row.words ?? [], fluency: row.fluency ?? null, analysis, feedback, errorMessage: row.error_message,
    createdAt: isoDate(row.created_at), updatedAt: isoDate(row.updated_at),
  };
}

export function toSessionView(bundle: SessionBundle): SessionView {
  const { session } = bundle;
  const current = bundle.questions.find((question) => question.id === session.cursor.sessionQuestionId);
  const primaryAction = session.cursor.pendingAction === 'retry' ? 'retry' : session.cursor.pendingAction === 'next' ? 'next' : 'answer';
  const questionType = current && session.kind !== 'diagnostic'
    ? classifyQuestionType({ mode: session.mode, objective: current.objective, origin: current.origin })
    : null;
  const maxRounds = questionType
    ? Math.min(3, completionPolicy(questionType).maxRounds) as 1 | 2 | 3
    : 3;
  const suggestedSeconds = questionType ? suggestedSecondsForRound(questionType, session.cursor.round) : null;
  return {
    id: session.id, userId: session.user_id, mode: session.mode, kind: session.kind, status: session.status,
    dayNo: session.day_no, plannedMinutes: session.planned_minutes,
    completed: bundle.questions.filter((question) => question.status === 'done').length,
    skipped: bundle.questions.filter((question) => question.status === 'parked').length,
    total: session.total, assessor: session.assessor, coach: session.coach,
    summary: (session.summary as SessionView['summary']) ?? null,
    currentQuestion: session.status === 'completed' || !current ? null : {
      id: current.id, seq: current.seq,
      promptEn: session.cursor.round > 1 && session.cursor.followupPrompt ? session.cursor.followupPrompt : current.question_snapshot.promptEn,
      ...(current.question_snapshot.referenceAnswer ? { referenceAnswer: current.question_snapshot.referenceAnswer } : {}),
      objective: current.objective, round: session.cursor.round, maxRounds, primaryAction, suggestedSeconds,
      ...(session.cursor.shownHint && current.question_snapshot.hint ? { hint: current.question_snapshot.hint } : {}),
    },
  };
}
