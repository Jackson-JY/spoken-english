import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  initializeDatabase, Store, verifyPassword, type SpokenDatabase,
} from '../index.js';

let database: SpokenDatabase;
let store: Store;

beforeAll(async () => {
  database = await initializeDatabase({ memory: true });
  store = new Store(database);
}, 30000);
afterAll(async () => { await database.close(); });

describe('database seed and scoped repositories', () => {
  it('uses verifiable scrypt hashes and fixed baseline seed data', async () => {
    const demo = await store.userByUsername('demo');
    expect(demo).toBeDefined();
    expect(demo!.password_hash).toMatch(/^scrypt\$/);
    expect(await verifyPassword('Demo12345!', demo!.password_hash)).toBe(true);
    expect(await verifyPassword('wrong-password', demo!.password_hash)).toBe(false);
    const baseline = await database.query('select id from questions where set_key = $1 order by id', ['baseline_v1']);
    expect(baseline).toHaveLength(6);
  });

  it('enforces cross-user isolation and idempotent attempt/job creation', async () => {
    const demo = (await store.userByUsername('demo'))!;
    const admin = (await store.userByUsername('admin'))!;
    const session = await store.createSession(demo.id, 'daily_mix', 'diagnostic', 'mock', 'template');
    expect(session.currentQuestion?.promptEn).toContain('Listen and repeat');
    expect(await store.sessionView(admin.id, session.id)).toBeUndefined();

    const input = {
      id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'test-idempotency-key', answerType: 'first_answer' as const, hintRequested: false,
      textAnswer: 'The refund is on the receipt.', audioKey: null, audioMime: null,
    };
    const first = await store.createAttempt(input);
    const second = await store.createAttempt({ ...input, id: randomUUID(), textAnswer: 'a changed duplicate payload' });
    expect(second.duplicate).toBe(true);
    expect(second.attempt.id).toBe(first.attempt.id);
    const jobs = await database.query('select id from jobs where dedupe_key = $1', [first.attempt.id]);
    expect(jobs).toHaveLength(1);
    expect(await store.attemptView(admin.id, first.attempt.id)).toBeUndefined();
    await expect(store.createAttempt({ ...input, id: randomUUID(), clientAttemptId: 'another-concurrent-key', answerType: 'reanswer' })).rejects.toThrow();
  });

  it('commits assessment, coaching and cursor atomically without mock Azure usage', async () => {
    const demo = (await store.userByUsername('demo'))!;
    const session = await store.createSession(demo.id, 'conversation', 'training', 'mock', 'template');
    const created = await store.createAttempt({
      id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'assessment-test-key', answerType: 'first_answer', hintRequested: false,
      textAnswer: 'I solved the problem yesterday.', audioKey: null, audioMime: null,
    });
    await store.markAttemptRunning(created.attempt.id, demo.id);
    await store.recordAssessment({
      attemptId: created.attempt.id, userId: demo.id, audioMs: 0, evalAudioMs: 0, rawTranscript: 'I solved the problem yesterday.',
      scores: { overall: 88, accuracy: 88, fluency: 0, completeness: 100 }, provider: 'mock', billingStatus: 'not_billed',
      words: [], rawResult: { mock: true },
      coach: {
        ack: 'Clear answer', errors: [], improved_answer_en: 'I solved the problem yesterday.', next_action: 'next_question', provider: 'template', fallback: false,
      },
    });
    const done = await store.attemptView(demo.id, created.attempt.id);
    expect(done).toMatchObject({ status: 'done', provider: 'mock', billingStatus: 'not_billed' });
    expect((await store.sessionView(demo.id, session.id))?.currentQuestion?.primaryAction).toBe('next');
    expect(await store.usageMs(new Date().toISOString().slice(0, 7), demo.id)).toBe(0);
    const advanced = await store.performSessionAction(demo.id, session.id, 'next');
    expect(advanced?.currentQuestion?.seq).toBe(2);
  });

  it('advances after a correction when PGlite returns timestamp objects', async () => {
    const demo = (await store.userByUsername('demo'))!;
    const session = await store.createSession(demo.id, 'conversation', 'training', 'mock', 'template');
    const first = await store.createAttempt({
      id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'planner-date-first-answer', answerType: 'first_answer', hintRequested: false,
      textAnswer: 'I go yesterday.', audioKey: null, audioMime: null,
    });
    await store.markAttemptRunning(first.attempt.id, demo.id);
    await store.recordAssessment({
      attemptId: first.attempt.id, userId: demo.id, audioMs: 0, evalAudioMs: 0, rawTranscript: 'I go yesterday.',
      scores: null, provider: 'mock', billingStatus: 'not_billed', words: [], rawResult: { mock: true },
      coach: {
        ack: 'Retry once', improved_answer_en: 'I went yesterday.', next_action: 'reanswer_same_question', provider: 'template', fallback: false,
        errors: [{ type: 'tense', quote: 'I go', correction: 'I went', why_zh: '使用过去时。', evidence: 'text' }],
      },
    });
    const retry = await store.performSessionAction(demo.id, session.id, 'retry');
    expect(retry?.currentQuestion?.round).toBe(2);
    const second = await store.createAttempt({
      id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'planner-date-reanswer', answerType: 'reanswer', hintRequested: false,
      textAnswer: 'I went yesterday.', audioKey: null, audioMime: null,
    });
    await store.markAttemptRunning(second.attempt.id, demo.id);
    await store.recordAssessment({
      attemptId: second.attempt.id, userId: demo.id, audioMs: 0, evalAudioMs: 0, rawTranscript: 'I went yesterday.',
      scores: null, provider: 'mock', billingStatus: 'not_billed', words: [], rawResult: { mock: true },
      coach: { ack: 'Clear', errors: [], improved_answer_en: 'I went yesterday.', next_action: 'next_question', provider: 'template', fallback: false },
    });
    const advanced = await store.performSessionAction(demo.id, session.id, 'next');
    expect(advanced?.currentQuestion?.seq).toBe(2);
  });

  it('persists a handbook snapshot when the final question completes', async () => {
    const demo = (await store.userByUsername('demo'))!;
    const session = await store.createSession(demo.id, 'conversation', 'training', 'mock', 'template');
    await database.query('update sessions set total = 1 where id = $1 and user_id = $2', [session.id, demo.id]);
    const created = await store.createAttempt({
      id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'handbook-completion-test', answerType: 'first_answer', hintRequested: false,
      textAnswer: 'I finished the task and verified the result.', audioKey: null, audioMime: null,
    });
    await store.markAttemptRunning(created.attempt.id, demo.id);
    await store.recordAssessment({
      attemptId: created.attempt.id, userId: demo.id, audioMs: 0, evalAudioMs: 0, rawTranscript: 'I finished the task and verified the result.',
      scores: null, provider: 'mock', billingStatus: 'not_billed', words: [], rawResult: { mock: true },
      coach: { ack: 'Clear', errors: [], improved_answer_en: 'I finished the task and verified the result.', next_action: 'finish_day', provider: 'template', fallback: false },
    });
    const completed = await store.performSessionAction(demo.id, session.id, 'next');
    expect(completed).toMatchObject({ status: 'completed', currentQuestion: null, completed: 1 });
    const handbooks = await store.handbooks(demo.id);
    expect(handbooks[0]).toMatchObject({ sessionId: session.id, markdown: expect.stringContaining('Training Handbook') });
  });
});
