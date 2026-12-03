import { hostname } from 'node:os';
import {
  AssessmentError, createAssessor, createCoachProvider, createStorageDriver,
  type AssessmentResult, type Assessor, type CoachProvider, type StorageDriver,
} from '@spoken/adapters';
import { Store, type ProcessingAttempt, type SpokenDatabase } from '@spoken/db';
import { classifyQuestionType, computeFluency } from '@spoken/domain';
import type { PreparedAudio } from './media.js';
import { prepareAudio } from './media.js';

interface JobRow {
  id: string;
  kind: string;
  payload: { attemptId?: string; userId?: string };
  attempts: number;
  max_attempts: number;
}

export interface ProcessorDependencies {
  database: SpokenDatabase;
  storage: StorageDriver;
  assessor: Assessor;
  coach: CoachProvider;
  workerId?: string;
}

export class JobProcessor {
  readonly workerId: string;
  private polling = false;

  constructor(private readonly dependencies: ProcessorDependencies) {
    this.workerId = dependencies.workerId || `${hostname()}:${process.pid}`;
  }

  async processNext(): Promise<boolean> {
    await this.expireStaleJobs();
    const job = await this.claim();
    if (!job) return false;
    let attemptId: string | undefined;
    let userId: string | undefined;
    try {
      if (job.kind !== 'evaluate') throw new Error(`Unsupported job kind: ${job.kind}`);
      attemptId = job.payload.attemptId;
      userId = job.payload.userId;
      if (!attemptId || !userId) throw new Error('Evaluation job requires attemptId and userId');
      await this.evaluate(attemptId, userId);
      await this.dependencies.database.query("update jobs set status = 'done', lease_until = null, locked_by = null, last_error = null, updated_at = now() where id = $1", [job.id]);
    } catch (error) {
      const assessmentError = error instanceof AssessmentError ? error : undefined;
      if (attemptId && userId && assessmentError) {
        const status = assessmentError.options.quotaBlocked ? 'quota_blocked' : 'failed';
        await new Store(this.dependencies.database).finishAttemptWithoutAssessment(attemptId, userId, status, assessmentError.message, assessmentError.options.billingStatus);
      }
      const retry = !assessmentError || (assessmentError.options.retryable && assessmentError.options.billingStatus !== 'unknown');
      const canRetry = retry && job.attempts < job.max_attempts;
      const backoffMs = Math.min(60000, 1000 * 2 ** Math.max(0, job.attempts - 1));
      await this.dependencies.database.query(`update jobs set status = $1,
        run_after = case when $1 = 'pending' then now() + ($2::text || ' milliseconds')::interval else now() end,
        lease_until = null, locked_by = null, last_error = $3, updated_at = now() where id = $4`, [
        canRetry ? 'pending' : assessmentError?.options.quotaBlocked ? 'done' : 'failed', backoffMs, safeErrorMessage(error), job.id,
      ]);
      if (!canRetry && attemptId && userId && !assessmentError) {
        await new Store(this.dependencies.database).finishAttemptWithoutAssessment(attemptId, userId, 'failed', 'Audio processing failed after retries');
      }
    }
    return true;
  }

  async drain(limit = 100): Promise<number> {
    let processed = 0;
    while (processed < limit && await this.processNext()) processed += 1;
    return processed;
  }

  startPolling(intervalMs = 500): () => void {
    if (this.polling) return () => undefined;
    this.polling = true;
    let timer: NodeJS.Timeout | undefined;
    const tick = async () => {
      if (!this.polling) return;
      try { await this.processNext(); } catch { /* The next poll recovers transient lease errors. */ }
      if (this.polling) timer = setTimeout(tick, intervalMs);
    };
    void tick();
    return () => { this.polling = false; if (timer) clearTimeout(timer); };
  }

  private async expireStaleJobs(): Promise<void> {
    const expired = await this.dependencies.database.query<JobRow>(`update jobs set status = 'failed',
      last_error = 'Worker lease expired; assessment outcome is unknown', lease_until = null, locked_by = null, updated_at = now()
      where kind = 'evaluate' and status = 'running' and lease_until < now() returning id, kind, payload, attempts, max_attempts`);
    for (const job of expired) {
      if (job.payload.attemptId && job.payload.userId) {
        await new Store(this.dependencies.database).finishAttemptWithoutAssessment(
          job.payload.attemptId, job.payload.userId, 'failed', 'Worker interrupted assessment; billing must be reconciled before retrying', 'unknown',
        );
      }
    }
  }

  private async claim(): Promise<JobRow | undefined> {
    return this.dependencies.database.transaction(async (transaction) => {
      if (transaction.driver === 'postgres') await transaction.query('select pg_advisory_xact_lock(742391085)');
      return transaction.one<JobRow>(`with candidate as (
      select j.id from jobs j
      where j.kind = 'evaluate' and j.attempts < j.max_attempts
        and j.status = 'pending' and j.run_after <= now()
        and not exists (select 1 from jobs r where r.kind = 'evaluate' and r.status = 'running' and r.lease_until > now())
      order by j.run_after, j.created_at
      for update skip locked
    ) update jobs set status = 'running', attempts = jobs.attempts + 1,
      locked_by = $1, lease_until = now() + interval '15 minutes', updated_at = now()
      from candidate where jobs.id = candidate.id returning jobs.id, jobs.kind, jobs.payload, jobs.attempts, jobs.max_attempts`, [this.workerId]);
    });
  }

  private async evaluate(attemptId: string, userId: string): Promise<void> {
    const store = new Store(this.dependencies.database);
    const processing = await store.processingAttempt(attemptId, userId);
    if (!processing) throw new Error('Attempt not found for evaluation job');
    if (processing.attempt.eval_status === 'done') return;
    if (!await store.markAttemptRunning(attemptId, userId)) return;
    let prepared: PreparedAudio | undefined;
    try {
      let audioMs = processing.attempt.audio_ms ?? 0;
      if (processing.attempt.audio_key) {
        const stored = await this.dependencies.storage.get(processing.attempt.audio_key);
        prepared = await prepareAudio(stored.buffer, processing.attempt.audio_mime);
        audioMs = prepared.audioMs;
        await store.setAttemptAudioMs(attemptId, userId, audioMs);
      } else if (processing.attempt.text_answer === null) {
        throw new Error('Attempt has neither audio nor text');
      }
      if (this.dependencies.assessor.name === 'azure' && prepared) {
        await this.assertQuota(processing, audioMs);
      }
      const result = await this.assess(processing, prepared, audioMs);
      const transcript = processing.attempt.revised_transcript || result.rawTranscript;
      const questionType = classifyQuestionType({
        mode: processing.session.mode, objective: processing.question.objective, origin: processing.question.origin,
      });
      const fluency = computeFluency(result.words, transcript, audioMs, processing.session.mode);
      const lowScoreWords = result.words
        .filter((word) => typeof word.accuracy === 'number' && word.accuracy < 60)
        .sort((left, right) => (left.accuracy ?? 100) - (right.accuracy ?? 100))
        .slice(0, 8)
        .map((word) => word.w);
      const coached = await this.dependencies.coach.coach({
        mode: processing.session.mode, promptEn: processing.question.question_snapshot.promptEn,
        referenceAnswer: processing.question.question_snapshot.referenceAnswer,
        objective: processing.question.objective, transcript,
        transcriptSource: processing.attempt.revised_transcript ? 'revised' : 'raw',
        hasAudioAssessment: Boolean(prepared),
        questionType, scores: result.scores, fluency, lowScoreWords,
      });
      await store.recordAssessment({
        attemptId, userId, audioMs, evalAudioMs: audioMs, rawTranscript: result.rawTranscript,
        scores: result.scores, provider: result.provider, billingStatus: result.billingStatus,
        azureRequestId: 'azureRequestId' in result ? result.azureRequestId : undefined,
        words: result.words, coach: coached, rawResult: result.rawResult,
      });
    } finally {
      if (prepared) await prepared.cleanup();
    }
  }

  private async assess(processing: ProcessingAttempt, prepared: PreparedAudio | undefined, audioMs: number): Promise<AssessmentResult | { rawTranscript: string; scores: null; words: []; provider: 'none'; billingStatus: 'not_billed'; rawResult: { reason: string } }> {
    if (prepared) return this.dependencies.assessor.assess({
      audioPath: prepared.wavPath, audioMs, referenceAnswer: processing.question.question_snapshot.referenceAnswer,
      mode: processing.session.mode, textAnswer: processing.attempt.text_answer,
    });
    if (this.dependencies.assessor.name === 'mock') return this.dependencies.assessor.assess({
      audioPath: '', audioMs: 0, referenceAnswer: processing.question.question_snapshot.referenceAnswer,
      mode: processing.session.mode, textAnswer: processing.attempt.text_answer,
    });
    return {
      rawTranscript: processing.attempt.text_answer ?? '', scores: null, words: [], provider: 'none', billingStatus: 'not_billed',
      rawResult: { reason: 'Text-only answer; Azure Speech was not called and no audio usage was recorded.' },
    };
  }

  private async assertQuota(processing: ProcessingAttempt, audioMs: number): Promise<void> {
    const store = new Store(this.dependencies.database);
    const period = new Date().toISOString().slice(0, 7);
    const [settings, personalMs, globalMs] = await Promise.all([
      store.settings(), store.usageMs(period, processing.attempt.user_id), store.usageMs(period),
    ]);
    if (personalMs + audioMs > processing.user.monthly_cap_minutes * 60000) {
      throw new AssessmentError('Personal monthly assessment quota reached; audio is saved but was not sent to Azure', { retryable: false, billingStatus: 'not_billed', quotaBlocked: true });
    }
    if (globalMs + audioMs > settings.global_monthly_cap_minutes * 60000) {
      throw new AssessmentError('Global monthly assessment quota reached; audio is saved but was not sent to Azure', { retryable: false, billingStatus: 'not_billed', quotaBlocked: true });
    }
  }
}

export async function createProcessorFromEnv(database: SpokenDatabase): Promise<JobProcessor> {
  const [storage] = await Promise.all([createStorageDriver()]);
  return new JobProcessor({ database, storage, assessor: createAssessor(), coach: createCoachProvider() });
}

function safeErrorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : 'Unknown worker error').replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').slice(0, 500);
}
