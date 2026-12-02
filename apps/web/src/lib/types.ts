export type Role = 'user' | 'admin';
export type TrainingMode = 'daily_mix' | 'conversation' | 'interview' | 'shadowing';
export type SessionKind = 'training' | 'diagnostic' | 'review';
export type AnswerType = 'first_answer' | 'post_hint' | 'reanswer' | 'transfer_retest';

export interface User {
  id: string;
  username: string;
  displayName?: string | null;
  name?: string;
  role: Role;
  status?: string;
  monthlyCapMinutes?: number;
  usedMinutes?: number;
  lastActiveAt?: string;
  [key: string]: unknown;
}

export interface Quota {
  monthlyCapMinutes: number;
  usedMinutes: number;
  globalCapMinutes: number;
  globalUsedMinutes: number;
}

export interface DashboardData {
  user: User;
  quota: Quota;
  today: { minutes: number; sessions: number };
  dueReviews: number;
  latestSession?: SessionView | null;
}

export interface Objective {
  target: string;
  tags: string[];
  reason: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface SessionQuestion {
  id: string;
  seq: number;
  promptEn: string;
  referenceAnswer?: string;
  objective: Objective;
  round: number;
  maxRounds: 3;
  primaryAction: 'answer' | 'retry' | 'next';
  hint?: string;
}

export interface SessionView {
  id: string;
  userId: string;
  mode: TrainingMode;
  kind: SessionKind;
  status: 'active' | 'paused' | 'completed';
  currentQuestion: SessionQuestion | null;
  completed: number;
  total: number;
  assessor: string;
  coach: string;
}

export interface ScoreSet {
  overall: number | null;
  accuracy: number | null;
  fluency: number | null;
  completeness: number | null;
  prosody?: number | null;
}

export interface WordTiming {
  w: string;
  startMs: number;
  durMs: number;
  accuracy?: number | null;
  errorType?: string;
  suspectedMisrecognition?: boolean;
}

export interface Correction {
  type: 'part_of_speech' | 'collocation' | 'tense' | 'structure' | 'pronunciation' | 'word_choice';
  quote: string;
  correction: string;
  why_zh: string;
  chunk?: string;
  evidence: 'text' | 'audio' | 'unverified';
}

export interface CoachFeedback {
  ack: string;
  errors: Correction[];
  improved_answer_en: string;
  role_reply_en?: string;
  followup_question_en?: string;
  star_feedback?: { missing: Array<'situation' | 'task' | 'action' | 'result'>; pending_result: boolean };
  next_action: 'reanswer_same_question' | 'answer_followup' | 'next_question' | 'finish_day';
  mastery?: 'shaky' | 'stable';
  provider: string;
  fallback: boolean;
}

export interface Fluency {
  wpm: number;
  articulationWpm: number;
  pauseCount: number;
  pauseMs: number;
  longestPauseMs: number;
  longestPauseStartMs: number | null;
  fillerCount: number;
  diagnosis: 'within_range' | 'automation' | 'planning' | 'insufficient_data';
}

export interface Attempt {
  id: string;
  sessionId: string;
  sessionQuestionId: string;
  attemptNo: number;
  answerType: AnswerType;
  clientAttemptId: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'quota_blocked' | 'skipped';
  audioUrl: string | null;
  audioMs: number | null;
  textAnswer: string | null;
  rawTranscript: string | null;
  revisedTranscript: string | null;
  transcriptState: 'raw' | 'revised' | 'unverified';
  suspectedMisjudgement: boolean;
  scores: ScoreSet | null;
  provider: string;
  billingStatus: 'billable' | 'not_billed' | 'unknown';
  coach: CoachFeedback | null;
  fluency: Fluency | null;
  words: WordTiming[];
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewItem {
  id: string;
  itemType: 'error' | 'chunk' | 'question' | 'pronunciation';
  itemId: string;
  stage: number;
  dueDate: string;
  status: 'pending' | 'done' | 'skipped';
  lastResult: 'remembered' | 'again' | null;
  kind?: string;
  label?: string;
  mastery?: 'shaky' | 'stable';
}

export interface HandbookItem {
  id: string;
  sessionId: string;
  dayNo: number;
  generatedAt: string;
  sourceSessionIds: string[];
  markdown: string;
  model: string;
}

export interface StatsData {
  summary: { minutes: number; sessions: number; attempts: number; averageScore: number };
  byDay: Array<{ date: string; minutes: number; score: number }>;
  errors: Array<{ tag: string; count: number }>;
}

export interface ErrorItem {
  id: string;
  kind: string;
  fingerprint: string;
  label: string;
  mastery: 'shaky' | 'stable';
  firstSeen: string;
  lastSeen: string;
  occurrences: number;
  examples: Array<{ quote: string; correction: string; attemptId: string }> | null;
}

export interface AdminOverview {
  usage: Record<string, unknown>;
  jobs: Record<string, unknown> | unknown[];
  users: Record<string, unknown> | unknown[];
  audits: AuditItem[];
  templates: TemplateItem[];
}

export interface AdminUser extends User {
  monthlyCapMinutes?: number;
  usedMinutes?: number;
}

export interface AdminJob {
  id: string;
  type?: string;
  kind?: string;
  status?: string;
  userId?: string;
  attemptId?: string;
  payload?: { userId?: string; attemptId?: string };
  createdAt?: string;
  updatedAt?: string;
  error?: string;
  lastError?: string;
  [key: string]: unknown;
}

export interface AuditItem {
  id: string;
  actor?: string;
  actorId?: string;
  adminUserId?: string;
  action?: string;
  target?: string;
  targetType?: string;
  targetId?: string;
  detail?: string;
  metadata?: unknown;
  before?: unknown;
  after?: unknown;
  createdAt?: string;
  [key: string]: unknown;
}

export interface TemplateItem {
  key: string;
  name?: string;
  title?: string;
  content: string;
  active?: boolean;
  updatedAt?: string;
  [key: string]: unknown;
}
