import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { AttemptAnalysis, CoachOutput, FluencyMetrics, Objective, QuestionSnapshot, Scores, WordTiming } from '@spoken/domain';

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['user', 'admin'] }).notNull().default('user'),
  displayName: text('display_name'),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
  monthlyCapMinutes: integer('monthly_cap_minutes').notNull().default(60),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
});

export const authSessions = pgTable('auth_sessions', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const questions = pgTable('questions', {
  id: uuid('id').primaryKey(), setKey: text('set_key').notNull(), version: integer('version').notNull().default(1),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['daily_mix', 'conversation', 'interview', 'shadowing'] }).notNull(),
  promptEn: text('prompt_en').notNull(), referenceAnswer: text('reference_answer'),
  objective: jsonb('objective').$type<Objective>().notNull(), tags: text('tags').array().notNull().default([]),
  active: boolean('active').notNull().default(true), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['daily_mix', 'conversation', 'interview', 'shadowing'] }).notNull(),
  kind: text('kind', { enum: ['training', 'diagnostic', 'review'] }).notNull().default('training'),
  status: text('status', { enum: ['active', 'paused', 'completed'] }).notNull().default('active'),
  cursor: jsonb('cursor').$type<Record<string, unknown>>().notNull(), total: integer('total').notNull().default(8),
  dayNo: integer('day_no').notNull().default(0), plannedMinutes: integer('planned_minutes').notNull().default(30),
  introSummary: text('intro_summary'), summary: jsonb('summary').$type<Record<string, unknown>>(),
  assessor: text('assessor').notNull(), coach: text('coach').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(), endedAt: timestamp('ended_at', { withTimezone: true }),
  activeSeconds: integer('active_seconds').notNull().default(0), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('sessions_user_created_idx').on(table.userId, table.createdAt)]);

export const sessionQuestions = pgTable('session_questions', {
  id: uuid('id').primaryKey(), sessionId: uuid('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), questionId: uuid('question_id').references(() => questions.id),
  questionSnapshot: jsonb('question_snapshot').$type<QuestionSnapshot>().notNull(), origin: text('origin', { enum: ['seed', 'generated', 'retest'] }).notNull(),
  objective: jsonb('objective').$type<Objective>().notNull(), generatedFromAttemptId: uuid('generated_from_attempt_id'), seq: integer('seq').notNull(),
  status: text('status', { enum: ['pending', 'in_progress', 'done', 'parked'] }).notNull().default('in_progress'),
  correctionRounds: integer('correction_rounds').notNull().default(0), firstAnswerIndependent: boolean('first_answer_independent').notNull().default(true),
  shownHint: boolean('shown_hint').notNull().default(false), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('session_questions_session_seq_unique').on(table.sessionId, table.seq)]);

export const attempts = pgTable('attempts', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  sessionQuestionId: uuid('session_question_id').notNull().references(() => sessionQuestions.id, { onDelete: 'cascade' }),
  attemptNo: integer('attempt_no').notNull(), answerType: text('answer_type', { enum: ['first_answer', 'post_hint', 'reanswer', 'transfer_retest'] }).notNull(),
  hintRequested: boolean('hint_requested').notNull().default(false), clientAttemptId: text('client_attempt_id').notNull(),
  audioKey: text('audio_key'), audioMime: text('audio_mime'), audioMs: integer('audio_ms'), evalAudioMs: integer('eval_audio_ms'), textAnswer: text('text_answer'),
  rawTranscript: text('raw_transcript'), revisedTranscript: text('revised_transcript'),
  transcriptState: text('transcript_state', { enum: ['raw', 'revised', 'unverified'] }).notNull().default('raw'),
  suspectedMisjudgement: boolean('suspected_misjudgement').notNull().default(false),
  evalMode: text('eval_mode', { enum: ['unscripted', 'scripted'] }).notNull(), evalConfig: jsonb('eval_config').$type<Record<string, unknown>>().notNull().default({}),
  evalStatus: text('eval_status', { enum: ['queued', 'running', 'done', 'failed', 'quota_blocked', 'skipped'] }).notNull().default('queued'),
  scores: jsonb('scores').$type<Scores>(), billingStatus: text('billing_status', { enum: ['billable', 'not_billed', 'unknown'] }).notNull().default('not_billed'),
  provider: text('provider').notNull().default('pending'), coach: jsonb('coach').$type<CoachOutput>(), errorMessage: text('error_message'),
  analysis: jsonb('analysis').$type<AttemptAnalysis>(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique('attempts_question_client_unique').on(table.sessionQuestionId, table.clientAttemptId),
  uniqueIndex('attempts_one_active_idx').on(table.sessionQuestionId).where(sql`eval_status in ('queued', 'running')`),
]);

export const attemptEvals = pgTable('attempt_evals', {
  attemptId: uuid('attempt_id').primaryKey().references(() => attempts.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  words: jsonb('words').$type<WordTiming[]>().notNull().default([]), fluency: jsonb('fluency').$type<FluencyMetrics>(),
  rawResult: jsonb('raw_result').$type<unknown>(), azureRequestId: text('azure_request_id'),
});

export const jobs = pgTable('jobs', {
  id: uuid('id').primaryKey(), kind: text('kind').notNull(), payload: jsonb('payload').$type<Record<string, unknown>>().notNull(), dedupeKey: text('dedupe_key').notNull(),
  status: text('status', { enum: ['pending', 'running', 'done', 'failed'] }).notNull().default('pending'), attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3), runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }), lockedBy: text('locked_by'), lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('jobs_kind_dedupe_unique').on(table.kind, table.dedupeKey)]);

export const usageLedger = pgTable('usage_ledger', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  attemptId: uuid('attempt_id').notNull().unique().references(() => attempts.id, { onDelete: 'cascade' }), period: text('period').notNull(),
  source: text('source', { enum: ['assess', 'transcribe_retry', 'shadowing'] }).notNull(), audioMs: integer('audio_ms').notNull(),
  requestCount: integer('request_count').notNull().default(1), estCostUsd: numeric('est_cost_usd'), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const errorItems = pgTable('error_items', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), fingerprint: text('fingerprint').notNull(), label: text('label').notNull(),
  mastery: text('mastery', { enum: ['shaky', 'stable'] }).notNull().default('shaky'), firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(),
  lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(), stableSince: timestamp('stable_since', { withTimezone: true }), occurrences: integer('occurrences').notNull().default(0),
}, (table) => [unique('error_items_user_fingerprint_unique').on(table.userId, table.fingerprint)]);

export const errorOccurrences = pgTable('error_occurrences', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  errorItemId: uuid('error_item_id').notNull().references(() => errorItems.id, { onDelete: 'cascade' }),
  attemptId: uuid('attempt_id').notNull().references(() => attempts.id, { onDelete: 'cascade' }), quote: text('quote'), correction: text('correction'),
  evidence: text('evidence', { enum: ['text', 'audio', 'unverified'] }).notNull(), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const chunkItems = pgTable('chunk_items', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  chunk: text('chunk').notNull(), normalized: text('normalized').notNull(),
  meaningZh: text('meaning_zh'),
  level: integer('level').notNull().default(1), uses: integer('uses').notNull().default(0),
  firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(), lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
}, (table) => [unique('chunk_items_user_normalized_unique').on(table.userId, table.normalized)]);

export const chunkOccurrences = pgTable('chunk_occurrences', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  chunkItemId: uuid('chunk_item_id').notNull().references(() => chunkItems.id, { onDelete: 'cascade' }),
  attemptId: uuid('attempt_id').notNull().references(() => attempts.id, { onDelete: 'cascade' }),
  used: boolean('used').notNull().default(false), level: integer('level').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('chunk_occurrences_item_attempt_unique').on(table.chunkItemId, table.attemptId)]);

export const reviewSchedule = pgTable('review_schedule', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), itemType: text('item_type', { enum: ['error', 'chunk', 'question', 'pronunciation'] }).notNull(),
  itemId: uuid('item_id').notNull(), stage: integer('stage').notNull(), dueDate: date('due_date').notNull(),
  status: text('status', { enum: ['pending', 'done', 'skipped', 'rescheduled'] }).notNull().default('pending'), lastResult: text('last_result', { enum: ['remembered', 'again'] }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('review_user_item_stage_unique').on(table.userId, table.itemType, table.itemId, table.stage)]);

export const handbooks = pgTable('handbooks', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
  dayNo: integer('day_no').notNull().default(0), generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(), sourceSessionIds: uuid('source_session_ids').array().notNull(),
  markdown: text('markdown').notNull(), model: text('model').notNull().default('template'),
});

export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1), globalMonthlyCapMinutes: integer('global_monthly_cap_minutes').notNull().default(270),
  retentionDays: integer('retention_days').notNull().default(30), prosodyEnabled: boolean('prosody_enabled').notNull().default(false), updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const templates = pgTable('templates', { key: text('key').primaryKey(), content: text('content').notNull(), active: boolean('active').notNull().default(true), updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow() });
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey(), adminUserId: uuid('admin_user_id').notNull().references(() => users.id), action: text('action').notNull(), targetType: text('target_type').notNull(), targetId: text('target_id').notNull(),
  beforeValue: jsonb('before_value').$type<unknown>(), afterValue: jsonb('after_value').$type<unknown>(), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
