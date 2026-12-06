import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorageDriver, MockAssessor, TemplateCoach, type Assessor } from '@spoken/adapters';
import { initializeDatabase, Store, type SpokenDatabase } from '@spoken/db';
import { JobProcessor } from '../processor.js';

let database: SpokenDatabase;
let processor: JobProcessor;
let store: Store;
let storage: LocalStorageDriver;

beforeAll(async () => {
  database = await initializeDatabase({ memory: true });
  store = new Store(database);
  storage = new LocalStorageDriver(await mkdtemp(join(tmpdir(), 'spoken-worker-')));
  processor = new JobProcessor({
    database, storage,
    assessor: new MockAssessor(), coach: new TemplateCoach(), workerId: 'test-worker',
  });
}, 30000);
afterAll(async () => { await database.close(); });

describe('embeddable job processor', () => {
  it('processes a text attempt to done without fake Azure billing and is idempotent', async () => {
    const user = (await store.userByUsername('demo'))!;
    const session = await store.createSession(user.id, { mode: 'conversation', kind: 'training' }, 'mock', 'template');
    const created = await store.createAttempt({
      id: randomUUID(), userId: user.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'worker-idempotency-test', answerType: 'first_answer', hintRequested: false,
      textAnswer: 'I went home yesterday.', audioKey: null, audioMime: null,
    });
    expect(await processor.drain()).toBe(1);
    const attempt = await store.attemptView(user.id, created.attempt.id);
    expect(attempt).toMatchObject({ status: 'done', provider: 'mock', billingStatus: 'not_billed', rawTranscript: 'I went home yesterday.' });
    expect(attempt?.coach?.provider).toBe('template');
    expect(attempt?.analysis?.question_type).toBeTypeOf('string');
    expect(attempt?.analysis?.dimensions.length).toBeGreaterThan(0);
    expect(attempt?.feedback?.overall_en).toBeTruthy();
    expect(await store.usageMs(new Date().toISOString().slice(0, 7), user.id)).toBe(0);
    expect(await processor.drain()).toBe(0);
    const jobs = await store.listJobs();
    expect(jobs.find((job) => job.dedupeKey === created.attempt.id)).toMatchObject({ status: 'done', attempts: 1 });
  });

  it('lets template errors create deduplicated review schedules', async () => {
    const user = (await store.userByUsername('demo'))!;
    const session = await store.createSession(user.id, { mode: 'conversation', kind: 'training' }, 'mock', 'template');
    const created = await store.createAttempt({
      id: randomUUID(), userId: user.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'worker-review-test-key', answerType: 'first_answer', hintRequested: false,
      textAnswer: 'I go home yesterday.', audioKey: null, audioMime: null,
    });
    await processor.drain();
    const attempt = await store.attemptView(user.id, created.attempt.id);
    expect(attempt?.analysis?.errors[0]).toMatchObject({ correction: 'I went', recurring: false });
    expect(attempt?.feedback?.key_errors[0]?.correction).toBe('I went');
    const chunks = await database.query<{ chunk: string; level: number }>('select chunk, level from chunk_items where user_id = $1', [user.id]);
    expect(chunks.some((chunk) => chunk.chunk === 'I went')).toBe(true);
    const errors = await store.errors(user.id);
    expect(errors.some((error) => error.label === 'I went')).toBe(true);
    const schedules = await database.query<{ id: string; stage: number }>('select id, stage from review_schedule where user_id = $1 order by stage', [user.id]);
    expect(schedules).toHaveLength(4);
    const admin = (await store.userByUsername('admin'))!;
    expect(await store.completeReview(admin.id, schedules[0]!.id, 'again')).toBeUndefined();
    const again = await store.completeReview(user.id, schedules[0]!.id, 'again');
    expect(again).toMatchObject({ stage: 0, status: 'pending', lastResult: 'again', mastery: 'shaky' });
  });

  it('transcodes real audio to 16 kHz mono PCM before mock assessment', async () => {
    const user = (await store.userByUsername('demo'))!;
    const session = await store.createSession(user.id, { mode: 'conversation', kind: 'training' }, 'mock', 'template');
    const attemptId = randomUUID();
    const audioKey = `${user.id}/${attemptId}/source.wav`;
    await storage.put(audioKey, createSilentWav(), 'audio/wav');
    await store.createAttempt({
      id: attemptId, userId: user.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
      clientAttemptId: 'worker-real-audio-test', answerType: 'first_answer', hintRequested: false,
      textAnswer: null, audioKey, audioMime: 'audio/wav',
    });
    await processor.drain();
    const attempt = await store.attemptView(user.id, attemptId);
    expect(attempt).toMatchObject({ status: 'done', audioMs: 1000, provider: 'mock', billingStatus: 'not_billed' });
  }, 30000);

  it('blocks the personal quota before invoking an Azure-compatible assessor', async () => {
    const admin = (await store.userByUsername('admin'))!;
    const user = (await store.userByUsername('demo'))!;
    await store.adminUpdateUser(admin.id, user.id, { monthlyCapMinutes: 0 });
    let calls = 0;
    const assessor: Assessor = {
      name: 'azure', assess: async () => { calls += 1; throw new Error('Must not call Azure over quota'); },
    };
    const quotaProcessor = new JobProcessor({ database, storage, assessor, coach: new TemplateCoach(), workerId: 'quota-test' });
    try {
      const session = await store.createSession(user.id, { mode: 'conversation', kind: 'training' }, 'azure', 'template');
      const attemptId = randomUUID();
      const audioKey = `${user.id}/${attemptId}/source.wav`;
      await storage.put(audioKey, createSilentWav(), 'audio/wav');
      await store.createAttempt({
        id: attemptId, userId: user.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
        clientAttemptId: 'worker-quota-test-key', answerType: 'first_answer', hintRequested: false,
        textAnswer: null, audioKey, audioMime: 'audio/wav',
      });
      await quotaProcessor.drain();
      expect(calls).toBe(0);
      expect(await store.attemptView(user.id, attemptId)).toMatchObject({ status: 'quota_blocked', audioMs: 1000, billingStatus: 'not_billed' });
      expect(await store.usageMs(new Date().toISOString().slice(0, 7), user.id)).toBe(0);
    } finally {
      await store.adminUpdateUser(admin.id, user.id, { monthlyCapMinutes: 60 });
    }
  }, 30000);

  it('blocks the global quota before invoking Azure', async () => {
    const admin = (await store.userByUsername('admin'))!;
    const user = (await store.userByUsername('demo'))!;
    await store.adminUpdateSettings(admin.id, 0);
    let calls = 0;
    const assessor: Assessor = {
      name: 'azure', assess: async () => { calls += 1; throw new Error('Must not call Azure over global quota'); },
    };
    const quotaProcessor = new JobProcessor({ database, storage, assessor, coach: new TemplateCoach(), workerId: 'global-quota-test' });
    try {
      const session = await store.createSession(user.id, { mode: 'conversation', kind: 'training' }, 'azure', 'template');
      const attemptId = randomUUID();
      const audioKey = `${user.id}/${attemptId}/source.wav`;
      await storage.put(audioKey, createSilentWav(), 'audio/wav');
      await store.createAttempt({
        id: attemptId, userId: user.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
        clientAttemptId: 'worker-global-quota-test', answerType: 'first_answer', hintRequested: false,
        textAnswer: null, audioKey, audioMime: 'audio/wav',
      });
      await quotaProcessor.drain();
      expect(calls).toBe(0);
      expect((await store.attemptView(user.id, attemptId))?.status).toBe('quota_blocked');
    } finally {
      await store.adminUpdateSettings(admin.id, 270);
    }
  }, 30000);
});

function createSilentWav(): Buffer {
  const dataSize = 32000;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}
