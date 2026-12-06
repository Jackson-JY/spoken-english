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
  chunks?: { count: number };
  nextDayNo?: number;
  latestSession?: SessionView | null;
}

export interface Objective {
  target: string;
  tags: string[];
  reason: string;
  difficulty: 'easy' | 'medium' | 'hard';
  focus_zh?: string;
}

export interface SessionQuestion {
  id: string;
  seq: number;
  promptEn: string;
  referenceAnswer?: string;
  objective: Objective;
  round: number;
  maxRounds: 1 | 2 | 3;
  primaryAction: 'answer' | 'retry' | 'next';
  suggestedSeconds: number | null;
  hint?: string;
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
  stableEvidence: Array<{ question: string; attemptId?: string; target?: string; reasonZh?: string }>;
  retestEvidence: Array<{ question: string; attemptId?: string; target?: string; reasonZh?: string }>;
  nextPlan: string[];
  generatedAt: string;
}

export interface SessionView {
  id: string;
  userId: string;
  mode: TrainingMode;
  kind: SessionKind;
  status: 'active' | 'paused' | 'completed';
  dayNo: number;
  plannedMinutes: number;
  currentQuestion: SessionQuestion | null;
  completed: number;
  skipped: number;
  total: number;
  assessor: string;
  coach: string;
  summary: TrainingSummary | null;
}

export interface ScoreSet {
  overall: number | null;
  speech?: number | null;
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
  fallbackReason?: 'not_configured' | 'request_failed';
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

export type AnalysisDimension = 'content' | 'grammar' | 'vocabulary' | 'fluency' | 'pronunciation' | 'chunks' | 'communication' | 'technical';
export type QuestionType = 'warmup' | 'chunk_retest' | 'grammar_drill' | 'fluency_drill' | 'daily_conversation' | 'workplace_dialogue' | 'technical_interview';

export interface DimensionAssessment {
  dimension: AnalysisDimension;
  focus: 'primary' | 'secondary';
  level: 'strong' | 'on_track' | 'needs_work' | 'not_assessed';
  score: number | null;
  note_zh: string;
}

export interface AnalysisError {
  type: Correction['type'];
  quote: string;
  correction: string;
  why_zh: string;
  chunk?: string;
  evidence: 'text' | 'audio' | 'unverified';
  severity: 'p0' | 'p1';
  recurring: boolean;
  occurrences: number;
  first_seen_at: string | null;
}

export interface ChunkUsage {
  chunk: string;
  meaning_zh?: string;
  level: number;
  used: boolean;
  note_zh?: string;
}

export interface ChunkItem {
  chunk: string;
  meaningZh: string | null;
  level: number;
  uses: number;
  firstSeen: string;
  lastSeen: string;
}

export interface ContentCoverage {
  covered: number;
  total: number;
  points: Array<{ label_en: string; label_zh?: string; covered: boolean; note_zh?: string }>;
}

export interface TextFluency {
  repetitions: string[];
  restarts: string[];
  self_corrections: string[];
  filler_count: number;
  incomplete_sentences: number;
  overused_connectors: string[];
  word_count: number;
  avg_sentence_words: number;
  coherence: 'clear' | 'partly_clear' | 'unclear' | 'insufficient_data';
}

export interface PronunciationAnalysis {
  available: boolean;
  low_score_words: Array<{ word: string; accuracy: number | null; start_ms: number; phonemes?: Array<{ p: string; accuracy: number }> }>;
  suspected_words: Array<{ heard: string; likely: string; note_zh: string }>;
  note_zh?: string;
}

export interface CommunicationCheck {
  goal: string;
  goal_zh?: string;
  achieved: boolean;
  note_zh?: string;
}

export interface TechnicalNote {
  label_zh: string;
  note_zh: string;
}

export interface TranscriptReview {
  original: string;
  corrected: string;
  corrections: Array<{ heard: string; corrected: string; reason_zh: string; applied: boolean }>;
  note_zh: string;
  topic_relevance: 'relevant' | 'unclear' | 'off_topic';
  topic_note_zh?: string;
}

export interface ScoreSummary {
  speech_overall: number | null;
  expression_score: number | null;
  final_overall: number | null;
  off_topic_penalty: number;
  note_zh: string;
}

export interface AttemptAnalysis {
  version: 1;
  question_type: QuestionType;
  dimensions: DimensionAssessment[];
  content_coverage: ContentCoverage | null;
  errors: AnalysisError[];
  chunks: ChunkUsage[];
  text_fluency: TextFluency;
  pronunciation: PronunciationAnalysis;
  transcript_review?: TranscriptReview;
  score_summary?: ScoreSummary;
  communication: CommunicationCheck[];
  technical: { notes: TechnicalNote[]; followup_questions: string[] };
  positives: string[];
  rule_explanation_zh: string | null;
  fluency_tip_zh: string | null;
  improved_answer_en: string;
  completion: { achieved: boolean; reason_zh: string; round: number; max_rounds: number; policy_zh: string };
  next_step: 'retry' | 'next';
  generated_at: string;
}

export interface L1Feedback {
  overall_en: string;
  overall_zh: string;
  dimensions: DimensionAssessment[];
  positives: string[];
  key_errors: AnalysisError[];
  rule_explanation_zh: string | null;
  improved_answer_en: string;
  chunks: ChunkUsage[];
  fluency_tip_zh: string | null;
  technical_notes: TechnicalNote[];
  next: { action: 'retry' | 'next'; label_zh: string; round: number; max_rounds: number };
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
  analysis: AttemptAnalysis | null;
  feedback: L1Feedback | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoundSnapshot {
  round: number;
  attemptId: string;
  transcript: string;
  wordCount: number;
  targetSeconds: number | null;
  contentCovered: number | null;
  contentTotal: number | null;
  errors: AnalysisError[];
  fluency: Fluency | null;
}

export interface AttemptReport {
  attempt: Attempt;
  question: { key: string; promptEn: string; referenceAnswer?: string };
  objective: Objective;
  questionType: QuestionType;
  maxRounds: number;
  rounds: RoundSnapshot[];
  corrections: Array<{ quote: string; correction: string; firstRound: number; lastRound: number; corrected: boolean }>;
  wordCountDeltaPct: number | null;
  contentRetention: number | null;
}

export interface DailyReport {
  date: string;
  sessions: { count: number; minutes: number };
  questions: { total: number; completed: number };
  attempts: Array<{
    id: string; question: string; questionType: QuestionType; score: number | null; wordCount: number;
    contentCoverage: ContentCoverage | null; completed: boolean | null;
    keyErrors: AnalysisError[]; positives: string[]; improvedAnswer: string | null;
    fluency: Fluency | null; createdAt: string;
  }>;
  averages: { score: number | null; accuracy: number | null; fluency: number | null; wpm: number | null };
  trend: Array<{ date: string; attempts: number; score: number; audioMs: number }>;
  errors: {
    p0: Array<{ id: string; kind: string; label: string; mastery: string; occurrences: number }>;
    p1: Array<{ id: string; kind: string; label: string; mastery: string; occurrences: number }>;
    mastered: Array<{ id: string; kind: string; label: string; mastery: string; occurrences: number }>;
  };
  chunks: Array<{ chunk: string; level: number; uses: number; lastSeen: string }>;
  review: ReviewItem[];
  nextDayPlan: string[];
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
