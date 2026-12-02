import { randomUUID } from 'node:crypto';
import {
  addUtcDays, applySessionAction, assertAttemptAllowed, completeReviewStage, computeFluency, createReviewSchedule,
  REVIEW_INTERVALS_DAYS,
  evaluationPrimaryAction, getBaselineQuestion, planNextQuestion, questionSnapshotSchema,
  type AnswerType, type AttemptView, type AuthUser, type CoachError, type CoachOutput,
  type FluencyMetrics, type PlannedQuestion, type QuestionSnapshot, type Scores, type SessionCursor,
  type SessionKind, type SessionMode, type SessionView, type WordTiming,
} from '@spoken/domain';
import type { SpokenDatabase } from './context.js';
import { hashSessionToken } from './password.js';
import {
  isoDate, toAttemptView, toAuthUser, toSessionView,
  type AttemptRow, type SessionBundle, type SessionQuestionRow, type SessionRow, type UserRow,
} from './rows.js';

export interface AssessmentRecord {
  attemptId: string;
  userId: string;
  audioMs: number;
  evalAudioMs: number;
  rawTranscript: string;
  scores: Scores | null;
  provider: string;
  billingStatus: 'billable' | 'not_billed' | 'unknown';
  azureRequestId?: string;
  words: WordTiming[];
  coach: CoachOutput;
  rawResult: unknown;
}

export interface ProcessingAttempt {
  attempt: AttemptRow;
  question: SessionQuestionRow;
  session: SessionRow;
  user: UserRow;
}

export class Store {
  constructor(public readonly db: SpokenDatabase) {}

  async userByUsername(username: string): Promise<UserRow | undefined> {
    return this.db.one<UserRow>('select * from users where username = $1', [username]);
  }

  async userById(id: string): Promise<UserRow | undefined> {
    return this.db.one<UserRow>('select * from users where id = $1', [id]);
  }

  async markLogin(userId: string): Promise<void> {
    await this.db.query('update users set last_login_at = now() where id = $1', [userId]);
  }

  async createAuthSession(userId: string, token: string, expiresAt: Date): Promise<void> {
    await this.db.query('insert into auth_sessions(id, user_id, token_hash, expires_at) values ($1, $2, $3, $4)', [randomUUID(), userId, hashSessionToken(token), expiresAt]);
  }

  async userBySessionToken(token: string | undefined): Promise<UserRow | undefined> {
    if (!token) return undefined;
    return this.db.one<UserRow>(`select u.* from auth_sessions a join users u on u.id = a.user_id
      where a.token_hash = $1 and a.expires_at > now() and u.status = 'active'`, [hashSessionToken(token)]);
  }

  async deleteAuthSession(token: string | undefined): Promise<void> {
    if (token) await this.db.query('delete from auth_sessions where token_hash = $1', [hashSessionToken(token)]);
  }

  async settings(): Promise<{ id: number; global_monthly_cap_minutes: number; retention_days: number; prosody_enabled: boolean }> {
    const row = await this.db.one<{ id: number; global_monthly_cap_minutes: number; retention_days: number; prosody_enabled: boolean }>('select * from settings where id = 1');
    if (!row) throw new Error('Settings row is missing');
    return row;
  }

  async createSession(userId: string, mode: SessionMode, kind: SessionKind, assessor: string, coach: string): Promise<SessionView> {
    const sessionId = randomUUID();
    await this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const planned = await store.planQuestion(userId, mode, kind, 1, [], randomUUID());
      const questionId = randomUUID();
      const cursor: SessionCursor = { sessionQuestionId: questionId, round: 1, pendingAction: 'answer', shownHint: false };
      await transaction.query(`insert into sessions(id, user_id, mode, kind, status, cursor, total, assessor, coach)
        values ($1, $2, $3, $4, 'active', $5::jsonb, $6, $7, $8)`, [sessionId, userId, mode, kind, JSON.stringify(cursor), kind === 'diagnostic' ? 6 : 6, assessor, coach]);
      await store.insertSessionQuestion(userId, sessionId, questionId, 1, planned);
    });
    const bundle = await this.sessionBundle(userId, sessionId);
    if (!bundle) throw new Error('Created session could not be read');
    return toSessionView(bundle);
  }

  async sessionBundle(userId: string, sessionId: string): Promise<SessionBundle | undefined> {
    const session = await this.db.one<SessionRow>('select * from sessions where id = $1 and user_id = $2', [sessionId, userId]);
    if (!session) return undefined;
    const [questions, attempts] = await Promise.all([
      this.db.query<SessionQuestionRow>('select * from session_questions where session_id = $1 and user_id = $2 order by seq', [sessionId, userId]),
      this.db.query<AttemptRow>('select * from attempts where session_id = $1 and user_id = $2 order by created_at', [sessionId, userId]),
    ]);
    return { session, questions, attempts };
  }

  async sessionView(userId: string, sessionId: string): Promise<SessionView | undefined> {
    const bundle = await this.sessionBundle(userId, sessionId);
    return bundle ? toSessionView(bundle) : undefined;
  }

  async createAttempt(input: {
    id: string; userId: string; sessionId: string; sessionQuestionId: string; clientAttemptId: string;
    answerType: AnswerType; hintRequested: boolean; textAnswer: string | null; audioKey: string | null; audioMime: string | null;
  }): Promise<{ attempt: AttemptView; duplicate: boolean }> {
    const attemptId = await this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const session = await transaction.one<SessionRow>('select * from sessions where id = $1 and user_id = $2 for update', [input.sessionId, input.userId]);
      if (!session) throw new StoreError('Session not found', 'NOT_FOUND');
      const question = await transaction.one<SessionQuestionRow>('select * from session_questions where id = $1 and session_id = $2 and user_id = $3', [input.sessionQuestionId, input.sessionId, input.userId]);
      if (!question) throw new StoreError('Session question not found', 'NOT_FOUND');
      const duplicate = await transaction.one<AttemptRow>('select * from attempts where session_question_id = $1 and user_id = $2 and client_attempt_id = $3', [question.id, input.userId, input.clientAttemptId]);
      if (duplicate) return { id: duplicate.id, duplicate: true };
      if (session.status !== 'active') throw new StoreError('Session is not active', 'INVALID_STATE');
      const previous = await transaction.query<AttemptRow>('select * from attempts where session_question_id = $1 and user_id = $2 order by attempt_no', [question.id, input.userId]);
      assertAttemptAllowed({
        kind: session.kind, cursor: session.cursor, question: {
          id: question.id, seq: question.seq, correctionRounds: question.correction_rounds, shownHint: question.shown_hint,
        },
        attempts: toStateAttempts(previous), answerType: input.answerType, hintRequested: input.hintRequested,
      });
      const snapshot = questionSnapshotSchema.parse(question.question_snapshot);
      await transaction.query(`insert into attempts(
        id, user_id, session_id, session_question_id, attempt_no, answer_type, hint_requested, client_attempt_id,
        audio_key, audio_mime, text_answer, raw_transcript, eval_mode, eval_config
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`, [
        input.id, input.userId, input.sessionId, input.sessionQuestionId, previous.length + 1, input.answerType,
        input.hintRequested, input.clientAttemptId, input.audioKey, input.audioMime, input.textAnswer, input.textAnswer,
        session.mode === 'shadowing' ? 'scripted' : 'unscripted', JSON.stringify({ locale: process.env.AZURE_SPEECH_VOICE_LOCALE || 'en-US', granularity: 'Phoneme', miscue: session.mode === 'shadowing', referenceAnswer: snapshot.referenceAnswer ?? null }),
      ]);
      const cursor: SessionCursor = { ...session.cursor, pendingAction: 'wait' };
      await transaction.query('update sessions set cursor = $1::jsonb where id = $2 and user_id = $3', [JSON.stringify(cursor), session.id, input.userId]);
      await transaction.query(`insert into jobs(id, kind, payload, dedupe_key) values ($1, 'evaluate', $2::jsonb, $3)
        on conflict(kind, dedupe_key) do nothing`, [randomUUID(), JSON.stringify({ attemptId: input.id, userId: input.userId }), input.id]);
      return { id: input.id, duplicate: false };
    });
    const attempt = await this.attemptView(input.userId, attemptId.id);
    if (!attempt) throw new Error('Created attempt could not be read');
    return { attempt, duplicate: attemptId.duplicate };
  }

  async attemptView(userId: string, attemptId: string): Promise<AttemptView | undefined> {
    const row = await this.db.one<AttemptRow>(`select a.*, e.words, e.fluency, e.azure_request_id from attempts a
      left join attempt_evals e on e.attempt_id = a.id and e.user_id = a.user_id
      where a.id = $1 and a.user_id = $2`, [attemptId, userId]);
    return row ? toAttemptView(row) : undefined;
  }

  async audioForUser(userId: string, attemptId: string): Promise<{ audio_key: string | null; audio_mime: string | null } | undefined> {
    return this.db.one('select audio_key, audio_mime from attempts where id = $1 and user_id = $2', [attemptId, userId]);
  }

  async reviseTranscript(userId: string, attemptId: string, revisedTranscript: string, suspectedMisjudgement: boolean): Promise<AttemptView | undefined> {
    await this.db.query(`update attempts set revised_transcript = $1, suspected_misjudgement = $2,
      transcript_state = 'revised', updated_at = now() where id = $3 and user_id = $4`, [revisedTranscript, suspectedMisjudgement, attemptId, userId]);
    return this.attemptView(userId, attemptId);
  }

  async performSessionAction(userId: string, sessionId: string, action: 'hint' | 'retry' | 'next'): Promise<SessionView | undefined> {
    const found = await this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const session = await transaction.one<SessionRow>('select * from sessions where id = $1 and user_id = $2 for update', [sessionId, userId]);
      if (!session) return false;
      if (session.status !== 'active') throw new StoreError('Session is not active', 'INVALID_STATE');
      const questions = await transaction.query<SessionQuestionRow>('select * from session_questions where session_id = $1 and user_id = $2 order by seq', [sessionId, userId]);
      const question = questions.find((item) => item.id === session.cursor.sessionQuestionId);
      if (!question) throw new StoreError('Current question not found', 'NOT_FOUND');
      const attempts = await transaction.query<AttemptRow>('select * from attempts where session_question_id = $1 and user_id = $2 order by attempt_no', [question.id, userId]);
      const decision = applySessionAction({ kind: session.kind, action, cursor: session.cursor, attempts: toStateAttempts(attempts), isLastQuestion: question.seq >= session.total });
      if (action === 'next') {
        await transaction.query('update session_questions set status = \'done\' where id = $1 and user_id = $2', [question.id, userId]);
        if (decision.complete) {
          await transaction.query(`update sessions set status = 'completed', ended_at = now(), cursor = $1::jsonb,
            active_seconds = (select coalesce(sum(audio_ms), 0) / 1000 from attempts where session_id = $2 and user_id = $3)
            where id = $2 and user_id = $3`, [JSON.stringify(decision.cursor), sessionId, userId]);
          await store.createHandbook(userId, sessionId);
        } else {
          const nextSeq = question.seq + 1;
          const coveredTags = questions.flatMap((item) => item.objective.tags);
          const planned = await store.planQuestion(userId, session.mode, session.kind, nextSeq, coveredTags, sessionId);
          const nextId = randomUUID();
          await store.insertSessionQuestion(userId, sessionId, nextId, nextSeq, planned, attempts.at(-1)?.id ?? null);
          const cursor: SessionCursor = { sessionQuestionId: nextId, round: 1, pendingAction: 'answer', shownHint: false };
          await transaction.query('update sessions set cursor = $1::jsonb where id = $2 and user_id = $3', [JSON.stringify(cursor), sessionId, userId]);
        }
      } else {
        await transaction.query('update sessions set cursor = $1::jsonb where id = $2 and user_id = $3', [JSON.stringify(decision.cursor), sessionId, userId]);
        await transaction.query(`update session_questions set shown_hint = $1, correction_rounds = correction_rounds + $2
          where id = $3 and user_id = $4`, [decision.cursor.shownHint, decision.correctionRoundsDelta, question.id, userId]);
      }
      return true;
    });
    return found ? this.sessionView(userId, sessionId) : undefined;
  }

  async dueReviews(userId: string): Promise<ReviewView[]> {
    return this.db.query<ReviewView>(`select r.id, r.item_type as "itemType", r.item_id as "itemId", r.stage,
      r.due_date::text as "dueDate", r.status, r.last_result as "lastResult", e.kind, e.label, e.mastery
      from review_schedule r left join error_items e on e.user_id = r.user_id and e.id = r.item_id
      where r.user_id = $1 and r.status = 'pending' and r.due_date <= current_date
      order by r.due_date, r.stage`, [userId]);
  }

  async completeReview(userId: string, reviewId: string, result: 'remembered' | 'again'): Promise<ReviewView | undefined> {
    return this.db.transaction(async (transaction) => {
      const row = await transaction.one<{ id: string; item_id: string; item_type: ReviewView['itemType']; stage: number; first_seen: Date | string | null }>(
        `select r.*, e.first_seen from review_schedule r left join error_items e on e.id = r.item_id and e.user_id = r.user_id
         where r.id = $1 and r.user_id = $2 for update of r`, [reviewId, userId]);
      if (!row) return undefined;
      const completion = completeReviewStage({ stage: row.stage, firstSeen: row.first_seen ?? new Date() }, result, new Date());
      await transaction.query(`update review_schedule set status = $1, due_date = $2, last_result = $3, updated_at = now()
        where id = $4 and user_id = $5`, [completion.status, completion.dueDate, result, reviewId, userId]);
      if (result === 'again') {
        for (let stage = row.stage + 1; stage < REVIEW_INTERVALS_DAYS.length; stage += 1) {
          await transaction.query(`update review_schedule set due_date = $1, status = 'pending', updated_at = now()
            where user_id = $2 and item_type = $3 and item_id = $4 and stage = $5`, [
            addUtcDays(new Date(), REVIEW_INTERVALS_DAYS[stage]!), userId, row.item_type, row.item_id, stage,
          ]);
        }
      }
      if (completion.mastery && row.item_type === 'error') {
        await transaction.query(`update error_items set mastery = $1, stable_since = case when $1 = 'stable' then now() else null end
          where id = $2 and user_id = $3`, [completion.mastery, row.item_id, userId]);
      }
      const completed = await transaction.one<ReviewView>(`select r.id, r.item_type as "itemType", r.item_id as "itemId", r.stage,
        r.due_date::text as "dueDate", r.status, r.last_result as "lastResult", e.kind, e.label, e.mastery
        from review_schedule r left join error_items e on e.id = r.item_id and e.user_id = r.user_id
        where r.id = $1 and r.user_id = $2`, [reviewId, userId]);
      return completed;
    });
  }

  async handbooks(userId: string): Promise<Array<Record<string, unknown>>> {
    return this.db.query(`select id, session_id as "sessionId", day_no as "dayNo", generated_at as "generatedAt",
      source_session_ids as "sourceSessionIds", markdown, model from handbooks where user_id = $1 order by generated_at desc`, [userId]);
  }

  async errors(userId: string): Promise<Array<Record<string, unknown>>> {
    return this.db.query(`select e.id, e.kind, e.fingerprint, e.label, e.mastery, e.first_seen as "firstSeen",
      e.last_seen as "lastSeen", e.occurrences,
      (select json_agg(json_build_object('quote', o.quote, 'correction', o.correction, 'attemptId', o.attempt_id))
       from error_occurrences o where o.error_item_id = e.id and o.user_id = e.user_id) as examples
      from error_items e where e.user_id = $1 order by e.last_seen desc`, [userId]);
  }

  async stats(userId: string): Promise<Record<string, unknown>> {
    const summary = await this.db.one<{ minutes: number; sessions: number; attempts: number; averageScore: number }>(`select
      round((coalesce(sum(a.audio_ms), 0) / 60000.0)::numeric, 2)::float as minutes,
      (select count(*)::int from sessions s where s.user_id = $1) as sessions,
      count(a.id)::int as attempts,
      coalesce(avg((a.scores->>'overall')::numeric) filter (where a.eval_status = 'done'), 0)::float as "averageScore"
      from attempts a where a.user_id = $1`, [userId]);
    const byDay = await this.db.query(`select a.created_at::date::text as date,
      round((coalesce(sum(a.audio_ms), 0) / 60000.0)::numeric, 2)::float as minutes,
      coalesce(avg((a.scores->>'overall')::numeric) filter (where a.eval_status = 'done'), 0)::float as score
      from attempts a where a.user_id = $1 group by a.created_at::date order by date desc limit 90`, [userId]);
    const errors = await this.db.query(`select kind as tag, sum(occurrences)::int as count from error_items
      where user_id = $1 group by kind order by count desc`, [userId]);
    return { summary: summary ?? { minutes: 0, sessions: 0, attempts: 0, averageScore: 0 }, byDay, errors };
  }

  async dashboard(userId: string): Promise<Record<string, unknown>> {
    const user = await this.userById(userId);
    if (!user) throw new StoreError('User not found', 'NOT_FOUND');
    const settings = await this.settings();
    const period = new Date().toISOString().slice(0, 7);
    const [usedMs, globalMs] = await Promise.all([this.usageMs(period, userId), this.usageMs(period)]);
    const today = await this.db.one<{ minutes: number; sessions: number }>(`select
      round((coalesce((select sum(audio_ms) from attempts where user_id = $1 and created_at::date = current_date), 0) / 60000.0)::numeric, 2)::float as minutes,
      (select count(*)::int from sessions where user_id = $1 and started_at::date = current_date) as sessions`, [userId]);
    const latest = await this.db.one<SessionRow>('select * from sessions where user_id = $1 order by created_at desc limit 1', [userId]);
    return {
      user: toAuthUser(user),
      quota: {
        monthlyCapMinutes: user.monthly_cap_minutes, usedMinutes: usedMs / 60000,
        globalCapMinutes: settings.global_monthly_cap_minutes, globalUsedMinutes: globalMs / 60000,
      },
      today: today ?? { minutes: 0, sessions: 0 }, dueReviews: (await this.dueReviews(userId)).length,
      latestSession: latest ? await this.sessionView(userId, latest.id) : null,
    };
  }

  async usageMs(period: string, userId?: string): Promise<number> {
    const row = userId
      ? await this.db.one<{ total: number }>('select coalesce(sum(audio_ms), 0)::bigint::float as total from usage_ledger where period = $1 and user_id = $2', [period, userId])
      : await this.db.one<{ total: number }>('select coalesce(sum(audio_ms), 0)::bigint::float as total from usage_ledger where period = $1', [period]);
    return row?.total ?? 0;
  }

  async processingAttempt(attemptId: string, userId: string): Promise<ProcessingAttempt | undefined> {
    const attempt = await this.db.one<AttemptRow>('select * from attempts where id = $1 and user_id = $2', [attemptId, userId]);
    if (!attempt) return undefined;
    const [question, session, user] = await Promise.all([
      this.db.one<SessionQuestionRow>('select * from session_questions where id = $1 and user_id = $2', [attempt.session_question_id, attempt.user_id]),
      this.db.one<SessionRow>('select * from sessions where id = $1 and user_id = $2', [attempt.session_id, attempt.user_id]),
      this.userById(attempt.user_id),
    ]);
    return question && session && user ? { attempt, question, session, user } : undefined;
  }

  async markAttemptRunning(attemptId: string, userId: string): Promise<boolean> {
    const result = await this.db.query(`update attempts set eval_status = 'running', error_message = null, updated_at = now()
      where id = $1 and user_id = $2 and eval_status in ('queued', 'running') returning id`, [attemptId, userId]);
    return result.length > 0;
  }

  async setAttemptAudioMs(attemptId: string, userId: string, audioMs: number): Promise<void> {
    await this.db.query(`update attempts set audio_ms = $1, eval_audio_ms = $1, updated_at = now()
      where id = $2 and user_id = $3 and eval_status = 'running'`, [audioMs, attemptId, userId]);
  }

  async recordAssessment(input: AssessmentRecord): Promise<void> {
    await this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const processing = await store.processingAttempt(input.attemptId, input.userId);
      if (!processing) throw new Error('Attempt disappeared during processing');
      if (processing.attempt.eval_status === 'done') return;
      const fluency = computeFluency(input.words, processing.attempt.revised_transcript || input.rawTranscript, input.audioMs, processing.session.mode);
      await transaction.query(`update attempts set audio_ms = $1, eval_audio_ms = $2, raw_transcript = $3,
        scores = $4::jsonb, provider = $5, billing_status = $6, coach = $7::jsonb, eval_status = 'done',
        error_message = null, updated_at = now() where id = $8 and user_id = $9`, [
        input.audioMs, input.evalAudioMs, input.rawTranscript, input.scores ? JSON.stringify(input.scores) : null,
        input.provider, input.billingStatus, JSON.stringify(input.coach), input.attemptId, processing.attempt.user_id,
      ]);
      await transaction.query(`insert into attempt_evals(attempt_id, user_id, words, fluency, raw_result, azure_request_id)
        values ($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6) on conflict(attempt_id) do update set
        words = excluded.words, fluency = excluded.fluency, raw_result = excluded.raw_result, azure_request_id = excluded.azure_request_id`, [
        input.attemptId, processing.attempt.user_id, JSON.stringify(input.words), JSON.stringify(fluency),
        JSON.stringify(input.rawResult ?? null), input.azureRequestId ?? null,
      ]);
      await store.recordErrors(processing.attempt.user_id, input.attemptId, input.coach.errors);
      if (processing.attempt.answer_type === 'transfer_retest' && input.coach.errors.length === 0) {
        await transaction.query(`update error_items set mastery = 'stable', stable_since = now()
          where user_id = $1 and fingerprint = $2`, [processing.attempt.user_id, processing.question.objective.target]);
      }
      const pendingAction = evaluationPrimaryAction({ kind: processing.session.kind, round: processing.session.cursor.round, evalStatus: 'done', coach: input.coach });
      const cursor: SessionCursor = { ...processing.session.cursor, pendingAction };
      await transaction.query('update sessions set cursor = $1::jsonb where id = $2 and user_id = $3', [JSON.stringify(cursor), processing.session.id, processing.attempt.user_id]);
      if (input.provider === 'azure' && input.billingStatus === 'billable') {
        const period = new Date().toISOString().slice(0, 7);
        await transaction.query(`insert into usage_ledger(id, user_id, attempt_id, period, source, audio_ms)
          values ($1,$2,$3,$4,$5,$6) on conflict(attempt_id) do nothing`, [randomUUID(), processing.attempt.user_id,
          input.attemptId, period, processing.session.mode === 'shadowing' ? 'shadowing' : 'assess', input.evalAudioMs]);
      }
    });
  }

  async finishAttemptWithoutAssessment(attemptId: string, userId: string, status: 'failed' | 'quota_blocked', message: string, billingStatus: 'not_billed' | 'unknown' = 'not_billed'): Promise<void> {
    await this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const processing = await store.processingAttempt(attemptId, userId);
      if (!processing || processing.attempt.eval_status === 'done') return;
      await transaction.query(`update attempts set eval_status = $1, error_message = $2, billing_status = $3,
        provider = case when provider = 'pending' then 'none' else provider end, updated_at = now()
        where id = $4 and user_id = $5`, [status, message.slice(0, 500), billingStatus, attemptId, processing.attempt.user_id]);
      const canRetrySafely = status === 'failed' && billingStatus === 'not_billed'
        && processing.session.kind !== 'diagnostic' && processing.session.cursor.round < 3;
      const cursor: SessionCursor = { ...processing.session.cursor, pendingAction: canRetrySafely ? 'retry' : 'next' };
      await transaction.query('update sessions set cursor = $1::jsonb where id = $2 and user_id = $3', [JSON.stringify(cursor), processing.session.id, processing.attempt.user_id]);
    });
  }

  async listUsers(): Promise<AuthUser[]> {
    const rows = await this.db.query<UserRow>('select * from users order by created_at');
    return rows.map(toAuthUser);
  }

  async adminUpdateUser(adminId: string, id: string, patch: { status?: 'active' | 'disabled'; monthlyCapMinutes?: number }): Promise<AuthUser | undefined> {
    return this.db.transaction(async (transaction) => {
      const before = await transaction.one<UserRow>('select * from users where id = $1 for update', [id]);
      if (!before) return undefined;
      await transaction.query('update users set status = $1, monthly_cap_minutes = $2 where id = $3', [patch.status ?? before.status, patch.monthlyCapMinutes ?? before.monthly_cap_minutes, id]);
      const after = await transaction.one<UserRow>('select * from users where id = $1', [id]);
      await new Store(transaction).audit(adminId, 'update_user', 'user', id, toAuthUser(before), after ? toAuthUser(after) : null);
      return after ? toAuthUser(after) : undefined;
    });
  }

  async adminUpdateSettings(adminId: string, cap: number): Promise<Record<string, unknown>> {
    return this.db.transaction(async (transaction) => {
      const store = new Store(transaction);
      const before = await store.settings();
      await transaction.query('update settings set global_monthly_cap_minutes = $1, updated_at = now() where id = 1', [cap]);
      const after = await store.settings();
      await store.audit(adminId, 'update_settings', 'settings', '1', before, after);
      return { globalMonthlyCapMinutes: after.global_monthly_cap_minutes };
    });
  }

  async listJobs(): Promise<Array<Record<string, unknown>>> {
    return this.db.query(`select id, kind, payload, dedupe_key as "dedupeKey", status, attempts, max_attempts as "maxAttempts",
      run_after as "runAfter", lease_until as "leaseUntil", locked_by as "lockedBy", last_error as "lastError",
      created_at as "createdAt", updated_at as "updatedAt" from jobs order by created_at desc limit 200`);
  }

  async listAudits(): Promise<Array<Record<string, unknown>>> {
    return this.db.query(`select id, admin_user_id as "adminUserId", action, target_type as "targetType", target_id as "targetId",
      before_value as "before", after_value as "after", created_at as "createdAt" from audit_logs order by created_at desc limit 200`);
  }

  async listTemplates(): Promise<Array<Record<string, unknown>>> {
    return this.db.query('select key, content, active, updated_at as "updatedAt" from templates order by key');
  }

  async updateTemplate(adminId: string, key: string, content: string, active?: boolean): Promise<Record<string, unknown> | undefined> {
    return this.db.transaction(async (transaction) => {
      const before = await transaction.one<Record<string, unknown>>('select * from templates where key = $1 for update', [key]);
      if (!before) return undefined;
      await transaction.query('update templates set content = $1, active = $2, updated_at = now() where key = $3', [content, active ?? before.active, key]);
      const after = await transaction.one<Record<string, unknown>>('select * from templates where key = $1', [key]);
      await new Store(transaction).audit(adminId, 'update_template', 'template', key, before, after);
      return after;
    });
  }

  async adminOverview(): Promise<Record<string, unknown>> {
    const period = new Date().toISOString().slice(0, 7);
    const [usedMs, settings, users, jobs, audits, templates] = await Promise.all([
      this.usageMs(period), this.settings(), this.listUsers(), this.listJobs(), this.listAudits(), this.listTemplates(),
    ]);
    const usageByUser = await this.db.query(`select u.id as "userId", u.username, coalesce(sum(l.audio_ms), 0)::float / 60000 as "usedMinutes"
      from users u left join usage_ledger l on l.user_id = u.id and l.period = $1 group by u.id, u.username order by u.username`, [period]);
    return { usage: { period, globalMonthlyCapMinutes: settings.global_monthly_cap_minutes, usedMinutes: usedMs / 60000, byUser: usageByUser }, jobs, users, audits, templates };
  }

  async audit(adminId: string, action: string, targetType: string, targetId: string, before: unknown, after: unknown): Promise<void> {
    await this.db.query(`insert into audit_logs(id, admin_user_id, action, target_type, target_id, before_value, after_value)
      values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`, [randomUUID(), adminId, action, targetType, targetId, JSON.stringify(before ?? null), JSON.stringify(after ?? null)]);
  }

  private async planQuestion(userId: string, mode: SessionMode, kind: SessionKind, sequence: number, coveredTags: string[], seed: string): Promise<PlannedQuestion & { questionId?: string }> {
    if (kind === 'diagnostic') {
      const baseline = getBaselineQuestion(sequence);
      return { ...baseline, origin: 'seed', questionId: baseline.id };
    }
    const errorRows = await this.db.query<{ kind: string; target: string; mastery: 'shaky' | 'stable'; occurrences: number; lastSeenAt: string | Date }>(`select
      kind, fingerprint as target, mastery, occurrences, last_seen as "lastSeenAt" from error_items where user_id = $1`, [userId]);
    const errors = errorRows.map((error) => ({
      ...error,
      lastSeenAt: error.lastSeenAt instanceof Date ? error.lastSeenAt.toISOString() : new Date(error.lastSeenAt).toISOString(),
    }));
    const dueRows = await this.db.query<{ target: string }>(`select e.fingerprint as target from review_schedule r
      join error_items e on e.id = r.item_id and e.user_id = r.user_id
      where r.user_id = $1 and r.status = 'pending' and r.due_date <= current_date`, [userId]);
    return planNextQuestion({ mode, kind, sequence, seed, coveredTags, errors, dueTargets: dueRows.map((row) => row.target) });
  }

  private async insertSessionQuestion(userId: string, sessionId: string, id: string, seq: number, planned: PlannedQuestion & { questionId?: string }, generatedFromAttemptId: string | null = null): Promise<void> {
    const snapshot: QuestionSnapshot = questionSnapshotSchema.parse({
      key: planned.key, promptEn: planned.promptEn, referenceAnswer: planned.referenceAnswer,
      objective: planned.objective, hint: planned.hint,
    });
    await this.db.query(`insert into session_questions(id, session_id, user_id, question_id, question_snapshot, origin, objective, generated_from_attempt_id, seq)
      values ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9)`, [id, sessionId, userId, planned.questionId ?? null,
      JSON.stringify(snapshot), planned.origin, JSON.stringify(planned.objective), generatedFromAttemptId, seq]);
  }

  private async recordErrors(userId: string, attemptId: string, errors: CoachError[]): Promise<void> {
    for (const error of errors) {
      const normalized = error.correction.toLowerCase().replace(/[^a-z0-9+#]/g, ' ').replace(/\s+/g, ' ').trim();
      const fingerprint = `${error.type}:${normalized}`;
      const now = new Date();
      const existing = await this.db.one<{ id: string; first_seen: Date | string }>('select id, first_seen from error_items where user_id = $1 and fingerprint = $2 for update', [userId, fingerprint]);
      const errorId = existing?.id ?? randomUUID();
      if (existing) {
        await this.db.query(`update error_items set last_seen = $1, occurrences = occurrences + 1
          where id = $2 and user_id = $3`, [now, errorId, userId]);
      } else {
        await this.db.query(`insert into error_items(id, user_id, kind, fingerprint, label, first_seen, last_seen, occurrences)
          values ($1,$2,$3,$4,$5,$6,$6,1)`, [errorId, userId, error.type, fingerprint, error.correction.slice(0, 160), now]);
      }
      const occurrence = await this.db.query(`insert into error_occurrences(id, user_id, error_item_id, attempt_id, quote, correction, evidence)
        values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`, [randomUUID(), userId, errorId, attemptId, error.quote, error.correction, error.evidence]);
      if (occurrence.length === 0 && existing) {
        await this.db.query('update error_items set occurrences = greatest(0, occurrences - 1) where id = $1 and user_id = $2', [errorId, userId]);
      }
      if (!existing) {
        for (const review of createReviewSchedule(error.type === 'pronunciation' ? 'pronunciation' : 'error', errorId, now)) {
          await this.db.query(`insert into review_schedule(id, user_id, item_type, item_id, stage, due_date)
            values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [randomUUID(), userId, review.itemType, review.itemId, review.stage, review.dueDate]);
        }
      }
    }
  }

  private async createHandbook(userId: string, sessionId: string): Promise<void> {
    const existing = await this.db.one('select id from handbooks where user_id = $1 and session_id = $2', [userId, sessionId]);
    if (existing) return;
    const attempts = await this.db.query<AttemptRow>('select * from attempts where user_id = $1 and session_id = $2 order by created_at', [userId, sessionId]);
    const errors = await this.errors(userId);
    const scoreValues = attempts.map((attempt) => attempt.scores?.overall).filter((score): score is number => typeof score === 'number');
    const average = scoreValues.length ? Math.round(scoreValues.reduce((sum, score) => sum + score, 0) / scoreValues.length) : null;
    const markdown = [
      '# Spoken English Training Handbook', '', `- Session: ${sessionId}`, `- Attempts: ${attempts.length}`,
      `- Average score: ${average ?? 'not available'}`, '', '## Review focus',
      ...(errors.length ? errors.slice(0, 10).map((error) => `- ${String(error.label)} (${String(error.mastery)})`) : ['- No errors recorded.']),
    ].join('\n');
    await this.db.query(`insert into handbooks(id, user_id, session_id, day_no, source_session_ids, markdown)
      values ($1,$2,$3,0,$4::uuid[],$5)`, [randomUUID(), userId, sessionId, [sessionId], markdown]);
  }
}

export interface ReviewView {
  id: string;
  itemType: 'error' | 'chunk' | 'question' | 'pronunciation';
  itemId: string;
  stage: number;
  dueDate: string;
  status: 'pending' | 'done' | 'skipped' | 'rescheduled';
  lastResult: 'remembered' | 'again' | null;
  kind: string | null;
  label: string | null;
  mastery: 'shaky' | 'stable' | null;
}

function toStateAttempts(rows: AttemptRow[]): Array<{ id: string; answerType: AnswerType; hintRequested: boolean; evalStatus: AttemptRow['eval_status'] }> {
  return rows.map((row) => ({ id: row.id, answerType: row.answer_type, hintRequested: row.hint_requested, evalStatus: row.eval_status }));
}

export class StoreError extends Error {
  constructor(message: string, public readonly code: 'NOT_FOUND' | 'INVALID_STATE') {
    super(message);
    this.name = 'StoreError';
  }
}
