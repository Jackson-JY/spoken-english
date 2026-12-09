import { z } from 'zod';
import { coachAnalysisSchema, type AttemptAnalysis, type L1Feedback } from './analysis.js';

export const sessionModeSchema = z.enum(['daily_mix', 'conversation', 'interview', 'shadowing']);
export const sessionKindSchema = z.enum(['training', 'diagnostic', 'review']);
export const answerTypeSchema = z.enum(['first_answer', 'post_hint', 'reanswer', 'transfer_retest']);
export const primaryActionSchema = z.enum(['answer', 'retry', 'next']);
export const evalStatusSchema = z.enum(['queued', 'running', 'done', 'failed', 'quota_blocked', 'skipped']);
export const roleSchema = z.enum(['user', 'admin']);

export type SessionMode = z.infer<typeof sessionModeSchema>;
export type SessionKind = z.infer<typeof sessionKindSchema>;
export type AnswerType = z.infer<typeof answerTypeSchema>;
export type PrimaryAction = z.infer<typeof primaryActionSchema>;
export type EvalStatus = z.infer<typeof evalStatusSchema>;
export type Role = z.infer<typeof roleSchema>;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string | null;
  role: Role;
  status: 'active' | 'disabled';
  monthlyCapMinutes: number;
}

export const objectiveSchema = z.object({
  target: z.string().min(1),
  tags: z.array(z.string().min(1)).min(1),
  reason: z.string().min(1),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  /** 中文：本题重点考察什么，展示给用户。 */
  focus_zh: z.string().max(200).optional(),
});
export type Objective = z.infer<typeof objectiveSchema>;

export const questionSnapshotSchema = z.object({
  key: z.string().min(1),
  promptEn: z.string().min(1).max(300),
  referenceAnswer: z.string().max(1000).optional(),
  objective: objectiveSchema,
  hint: z.string().max(300).optional(),
});
export type QuestionSnapshot = z.infer<typeof questionSnapshotSchema>;

export interface CurrentQuestionView {
  id: string;
  seq: number;
  promptEn: string;
  referenceAnswer?: string;
  objective: Objective;
  round: number;
  maxRounds: 1 | 2 | 3;
  primaryAction: PrimaryAction;
  suggestedSeconds: number | null;
  hint?: string;
}

export interface TrainingEvidenceItem {
  question: string;
  attemptId?: string;
  target?: string;
  reasonZh?: string;
}

export interface TrainingSummary {
  dayNo: number;
  totalQuestions: number;
  completedQuestions: number;
  skippedQuestions: number;
  incompleteQuestions: number;
  rounds: number;
  plannedMinutes: number;
  actualMinutes: number;
  stableEvidence: TrainingEvidenceItem[];
  retestEvidence: TrainingEvidenceItem[];
  nextPlan: string[];
  generatedAt: string;
}

export interface SessionView {
  id: string;
  userId: string;
  mode: SessionMode;
  kind: SessionKind;
  status: 'active' | 'paused' | 'completed';
  dayNo: number;
  plannedMinutes: number;
  currentQuestion: CurrentQuestionView | null;
  completed: number;
  skipped: number;
  total: number;
  assessor: string;
  coach: string;
  summary: TrainingSummary | null;
}

export const scoresSchema = z.object({
  overall: z.number().min(0).max(100).nullable(),
  speech: z.number().min(0).max(100).nullable().optional(),
  accuracy: z.number().min(0).max(100).nullable(),
  fluency: z.number().min(0).max(100).nullable(),
  completeness: z.number().min(0).max(100).nullable(),
  prosody: z.number().min(0).max(100).nullable().optional(),
});
export type Scores = z.infer<typeof scoresSchema>;

export const wordTimingSchema = z.object({
  w: z.string(),
  startMs: z.number().int().nonnegative(),
  durMs: z.number().int().nonnegative(),
  accuracy: z.number().min(0).max(100).nullable().optional(),
  errorType: z.string().optional(),
  syllables: z.array(z.object({ s: z.string(), accuracy: z.number() })).optional(),
  phonemes: z.array(z.object({ p: z.string(), accuracy: z.number() })).optional(),
  align: z.enum(['matched', 'missed', 'extra']).optional(),
  suspectedMisrecognition: z.boolean().optional(),
});
export type WordTiming = z.infer<typeof wordTimingSchema>;

export const fluencyMetricsSchema = z.object({
  wpm: z.number().nonnegative(),
  articulationWpm: z.number().nonnegative(),
  pauseCount: z.number().int().nonnegative(),
  pauseMs: z.number().int().nonnegative(),
  longestPauseMs: z.number().int().nonnegative(),
  longestPauseStartMs: z.number().int().nonnegative().nullable(),
  fillerCount: z.number().int().nonnegative(),
  diagnosis: z.enum(['within_range', 'automation', 'planning', 'insufficient_data']),
});
export type FluencyMetrics = z.infer<typeof fluencyMetricsSchema>;

export const coachErrorSchema = z.object({
  type: z.enum(['part_of_speech', 'collocation', 'tense', 'structure', 'pronunciation', 'word_choice']),
  quote: z.string().min(1),
  correction: z.string().min(1),
  why_zh: z.string().max(160),
  chunk: z.string().optional(),
  evidence: z.enum(['text', 'audio', 'unverified']),
});
export type CoachError = z.infer<typeof coachErrorSchema>;

export const coachTurnSchema = z.object({
  ack: z.string().max(160),
  errors: z.array(coachErrorSchema).max(2),
  improved_answer_en: z.string().max(1000),
  corrected_transcript: z.string().max(3000).optional(),
  role_reply_en: z.string().max(400).optional(),
  followup_question_en: z.string().max(300).optional(),
  star_feedback: z.object({
    missing: z.array(z.enum(['situation', 'task', 'action', 'result'])),
    pending_result: z.boolean(),
  }).optional(),
  next_question_en: z.string().max(300).optional(),
  next_question_reference_points: z.array(z.string()).max(4).optional(),
  next_action: z.enum(['reanswer_same_question', 'answer_followup', 'next_question', 'finish_day']),
  mastery: z.enum(['shaky', 'stable']).optional(),
  analysis: coachAnalysisSchema.optional(),
});
export type CoachTurn = z.infer<typeof coachTurnSchema>;

export interface CoachOutput extends CoachTurn {
  provider: string;
  fallback: boolean;
  fallbackReason?: 'not_configured' | 'request_failed';
}

export interface AttemptView {
  id: string;
  sessionId: string;
  sessionQuestionId: string;
  attemptNo: number;
  answerType: AnswerType;
  hintRequested: boolean;
  clientAttemptId: string;
  status: EvalStatus;
  audioUrl: string | null;
  audioMs: number | null;
  textAnswer: string | null;
  rawTranscript: string | null;
  revisedTranscript: string | null;
  transcriptState: 'raw' | 'revised' | 'unverified';
  suspectedMisjudgement: boolean;
  scores: Scores | null;
  provider: string;
  billingStatus: 'billable' | 'not_billed' | 'unknown';
  coach: CoachOutput | null;
  words: WordTiming[];
  fluency: FluencyMetrics | null;
  analysis: AttemptAnalysis | null;
  feedback: L1Feedback | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(256),
});
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256),
}).refine((value) => value.newPassword !== value.currentPassword, {
  message: 'New password must differ from the current password',
  path: ['newPassword'],
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export const createSessionRequestSchema = z.object({
  mode: sessionModeSchema.optional().default('daily_mix'),
  kind: sessionKindSchema.optional().default('training'),
  dayNo: z.number().int().min(1).max(365).optional(),
  total: z.number().int().min(1).max(20).optional(),
  plannedMinutes: z.number().int().min(5).max(180).optional(),
  introSummary: z.string().trim().max(2000).optional(),
});
export type CreateSessionRequest = z.infer<typeof createSessionRequestSchema>;
export const attemptFieldsSchema = z.object({
  sessionQuestionId: z.string().uuid(),
  clientAttemptId: z.string().trim().min(8).max(128),
  answerType: answerTypeSchema,
  hintRequested: z.preprocess((value) => {
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0' || value === '') return false;
    return value;
  }, z.boolean()).optional().default(false),
  text: z.string().trim().max(5000).optional(),
});
export const sessionActionRequestSchema = z.object({
  action: z.enum(['hint', 'retry', 'next', 'skip', 'finish']),
});
export type SessionActionType = z.infer<typeof sessionActionRequestSchema>['action'];
export const transcriptRevisionSchema = z.object({
  revisedTranscript: z.string().trim().max(5000),
  suspectedMisjudgement: z.boolean(),
});
export const reviewCompleteSchema = z.object({
  result: z.enum(['remembered', 'again']),
});
export const adminUserPatchSchema = z.object({
  status: z.enum(['active', 'disabled']).optional(),
  monthlyCapMinutes: z.number().int().min(0).max(100000).optional(),
}).refine((value) => value.status !== undefined || value.monthlyCapMinutes !== undefined, {
  message: 'At least one field is required',
});
export const adminUserPasswordSchema = z.object({
  newPassword: z.string().min(8).max(256),
});
export const adminUserCreateSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(256),
  displayName: z.string().trim().max(80).optional(),
  role: roleSchema.default('user'),
  monthlyCapMinutes: z.number().int().min(0).max(100000).optional(),
});
export type AdminUserCreateRequest = z.infer<typeof adminUserCreateSchema>;
export const adminSettingsPatchSchema = z.object({
  globalMonthlyCapMinutes: z.number().int().min(0).max(1000000),
});
export const adminTemplatePatchSchema = z.object({
  content: z.string().min(1).max(20000),
  active: z.boolean().optional(),
});
