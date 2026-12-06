import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { initializeDatabase, Store } from '../index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('postgres jsonb parameters', () => {
  it('round-trips cursor, scores and coach without double encoding', async () => {
    const database = await initializeDatabase({ databaseUrl });
    const store = new Store(database);
    try {
      const demo = (await store.userByUsername('demo'))!;
      const session = await store.createSession(demo.id, { mode: 'conversation', kind: 'training' }, 'mock', 'template');
      expect(session.currentQuestion).not.toBeNull();
      expect(session.currentQuestion!.promptEn.length).toBeGreaterThan(10);

      const attempt = await store.createAttempt({
        id: randomUUID(), userId: demo.id, sessionId: session.id, sessionQuestionId: session.currentQuestion!.id,
        clientAttemptId: `pg-jsonb-${randomUUID()}`, answerType: 'first_answer', hintRequested: false,
        textAnswer: 'I go yesterday.', audioKey: null, audioMime: null,
      });
      await store.markAttemptRunning(attempt.attempt.id, demo.id);
      await store.recordAssessment({
        attemptId: attempt.attempt.id, userId: demo.id, audioMs: 1200, evalAudioMs: 1200,
        rawTranscript: 'I go yesterday.',
        scores: { overall: 82.5, accuracy: 80, fluency: 85, completeness: 90 },
        provider: 'mock', billingStatus: 'not_billed', words: [], rawResult: { mock: true },
        coach: {
          ack: 'Keep the past tense consistent.', errors: [],
          improved_answer_en: 'I went yesterday.', next_action: 'next_question', provider: 'template', fallback: false,
        },
      });

      const view = await store.attemptView(demo.id, attempt.attempt.id);
      expect(view?.scores).toEqual({ overall: 82.5, accuracy: 80, fluency: 85, completeness: 90 });
      expect(view?.coach?.ack).toBe('Keep the past tense consistent.');
      expect(view?.coach?.next_action).toBe('next_question');
      expect((await store.sessionView(demo.id, session.id))?.currentQuestion?.seq).toBe(1);
    } finally {
      await database.close();
    }
  }, 60000);
});
