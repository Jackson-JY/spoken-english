import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorageDriver, MockAssessor, TemplateCoach } from '@spoken/adapters';
import { initializeDatabase, type SpokenDatabase } from '@spoken/db';
import { JobProcessor } from '@spoken/worker/processor';
import { buildApp } from '../app.js';
import type { FastifyInstance } from 'fastify';

let database: SpokenDatabase;
let app: FastifyInstance;
let storage: LocalStorageDriver;
let processor: JobProcessor;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  database = await initializeDatabase({ memory: true });
  storage = new LocalStorageDriver(await mkdtemp(join(tmpdir(), 'spoken-api-')));
  const assessor = new MockAssessor();
  const coach = new TemplateCoach();
  processor = new JobProcessor({ database, storage, assessor, coach });
  app = await buildApp({ database, storage, assessor, coach, logger: false, inlineJobs: false });
}, 30000);
afterAll(async () => { await app.close(); await database.close(); });

async function login(username: string, password: string): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  expect(response.statusCode).toBe(200);
  const header = response.headers['set-cookie'];
  return (Array.isArray(header) ? header[0] : header)!.split(';')[0]!;
}

describe('authenticated voice loop API', () => {
  it('runs login, diagnostic, idempotent text attempt, coaching and next question', async () => {
    const cookie = await login('demo', 'Demo12345!');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.json().user.username).toBe('demo');
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie }, payload: { mode: 'daily_mix', kind: 'diagnostic' } });
    expect(created.statusCode).toBe(200);
    const session = created.json().session;
    expect(session.currentQuestion).toMatchObject({ seq: 1, round: 1, maxRounds: 3, primaryAction: 'answer' });
    const attemptPayload = {
      sessionQuestionId: session.currentQuestion.id, clientAttemptId: 'api-idempotency-key', answerType: 'first_answer', hintRequested: false,
      text: 'The refund will appear on your receipt within three business days.',
    };
    const first = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/attempts`, headers: { cookie }, payload: attemptPayload });
    expect(first.statusCode).toBe(202);
    const repeated = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/attempts`, headers: { cookie }, payload: attemptPayload });
    expect(repeated.json().attempt.id).toBe(first.json().attempt.id);
    await processor.drain();
    const completed = await app.inject({ method: 'GET', url: `/api/attempts/${first.json().attempt.id}`, headers: { cookie } });
    expect(completed.json().attempt).toMatchObject({ status: 'done', provider: 'mock', billingStatus: 'not_billed' });
    expect(completed.json().attempt.feedback).toBeTruthy();
    expect(completed.json().attempt.analysis.dimensions.length).toBeGreaterThan(0);
    const report = await app.inject({ method: 'GET', url: `/api/attempts/${first.json().attempt.id}/report`, headers: { cookie } });
    expect(report.statusCode).toBe(200);
    expect(report.json()).toMatchObject({ questionType: expect.any(String), rounds: expect.any(Array) });
    expect(report.json().rounds).toHaveLength(1);
    const daily = await app.inject({ method: 'GET', url: '/api/reports/daily', headers: { cookie } });
    expect(daily.statusCode).toBe(200);
    expect(daily.json()).toHaveProperty('errors');
    expect(daily.json().attempts.length).toBeGreaterThan(0);
    const revised = await app.inject({ method: 'PATCH', url: `/api/attempts/${first.json().attempt.id}/transcript`, headers: { cookie }, payload: { revisedTranscript: 'The refund is shown on the receipt.', suspectedMisjudgement: true } });
    expect(revised.json().attempt).toMatchObject({ transcriptState: 'revised', suspectedMisjudgement: true });
    const next = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/action`, headers: { cookie }, payload: { action: 'next' } });
    expect(next.json().session.currentQuestion.seq).toBe(2);
  });

  it('enforces first-answer hints and user/admin authorization boundaries', async () => {
    const userCookie = await login('demo', 'Demo12345!');
    const adminCookie = await login('admin', 'ChangeMe123!');
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie: userCookie }, payload: { mode: 'conversation' } });
    const session = created.json().session;
    const hinted = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/attempts`, headers: { cookie: userCookie }, payload: {
      sessionQuestionId: session.currentQuestion.id, clientAttemptId: 'first-answer-hint-test', answerType: 'first_answer', hintRequested: true, text: 'test',
    } });
    expect(hinted.statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: `/api/sessions/${session.id}`, headers: { cookie: adminCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/admin/overview', headers: { cookie: userCookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/overview', headers: { cookie: adminCookie } })).statusCode).toBe(200);
    const stats = await app.inject({ method: 'GET', url: '/api/stats', headers: { cookie: userCookie } });
    expect(stats.json()).toHaveProperty('summary');
    expect(stats.json()).toHaveProperty('byDay');
  });

  it('accepts real multipart audio and streams only owned audio with byte ranges', async () => {
    const cookie = await login('demo', 'Demo12345!');
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie }, payload: { mode: 'conversation' } });
    const session = created.json().session;
    const boundary = '----spoken-test-boundary';
    const fields = {
      sessionQuestionId: session.currentQuestion.id, clientAttemptId: 'multipart-audio-test-key',
      answerType: 'first_answer', hintRequested: 'false',
    };
    const chunks: Buffer[] = [];
    for (const [name, value] of Object.entries(fields)) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    }
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="answer.wav"\r\nContent-Type: audio/wav\r\n\r\n`));
    chunks.push(createSilentWav(), Buffer.from(`\r\n--${boundary}--\r\n`));
    const uploaded = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/attempts`,
      headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(chunks) });
    expect(uploaded.statusCode).toBe(202);
    const attemptId = uploaded.json().attempt.id as string;
    expect(uploaded.json().attempt.hintRequested).toBe(false);
    await processor.drain();
    expect((await app.inject({ method: 'GET', url: `/api/attempts/${attemptId}`, headers: { cookie } })).json().attempt).toMatchObject({ status: 'done', audioMs: 1000 });
    const range = await app.inject({ method: 'GET', url: `/api/audio/${attemptId}`, headers: { cookie, range: 'bytes=2-5' } });
    expect(range.statusCode).toBe(206);
    expect(range.headers['content-range']).toBe('bytes 2-5/32044');
    expect(range.rawPayload.equals(createSilentWav().subarray(2, 6))).toBe(true);
  }, 30000);

  it('pushes queued and done attempt events over real HTTP SSE', async () => {
    const cookie = await login('demo', 'Demo12345!');
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie }, payload: { mode: 'conversation' } });
    const session = created.json().session;
    const submitted = await app.inject({ method: 'POST', url: `/api/sessions/${session.id}/attempts`, headers: { cookie }, payload: {
      sessionQuestionId: session.currentQuestion.id, clientAttemptId: 'real-sse-test-key', answerType: 'first_answer', hintRequested: false, text: 'This is a complete answer.',
    } });
    const attemptId = submitted.json().attempt.id as string;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP test address');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/attempts/${attemptId}/events`, {
      headers: { cookie }, signal: AbortSignal.timeout(5000),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let events = decoder.decode((await reader.read()).value, { stream: true });
    expect(events).toContain('event: queued');
    await processor.drain();
    while (!events.includes('event: done')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      events += decoder.decode(chunk.value, { stream: true });
    }
    expect(events).toContain('event: done');
    expect(events).toContain(`\"id\":\"${attemptId}\"`);
    await reader.cancel();
  }, 10000);
});

describe('password change', () => {
  it('rotates the password, keeps the current session and invalidates other sessions', async () => {
    const original = await login('demo', 'Demo12345!');
    const other = await login('demo', 'Demo12345!');
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: other } })).statusCode).toBe(200);
    try {
      const changed = await app.inject({
        method: 'PATCH', url: '/api/auth/password', headers: { cookie: original },
        payload: { currentPassword: 'Demo12345!', newPassword: 'NewPass123!' },
      });
      expect(changed.statusCode).toBe(200);
      expect(changed.json()).toEqual({ ok: true });
      // current session stays valid, the other session is revoked
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: original } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: other } })).statusCode).toBe(401);
      // old password no longer authenticates, new password does
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'demo', password: 'Demo12345!' } })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'demo', password: 'NewPass123!' } })).statusCode).toBe(200);
      // wrong current password is rejected
      const wrong = await app.inject({
        method: 'PATCH', url: '/api/auth/password', headers: { cookie: original },
        payload: { currentPassword: 'not-the-password', newPassword: 'Another123!' },
      });
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
      // validation rejects a weak new password
      const short = await app.inject({
        method: 'PATCH', url: '/api/auth/password', headers: { cookie: original },
        payload: { currentPassword: 'NewPass123!', newPassword: 'short' },
      });
      expect(short.statusCode).toBe(400);
    } finally {
      await app.inject({
        method: 'PATCH', url: '/api/auth/password', headers: { cookie: original },
        payload: { currentPassword: 'NewPass123!', newPassword: 'Demo12345!' },
      });
    }
  });
});

describe('admin password reset', () => {
  it('lets an administrator reset any user password and revokes that user sessions', async () => {
    const adminCookie = await login('admin', 'ChangeMe123!');
    const demoCookie = await login('demo', 'Demo12345!');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: demoCookie } });
    const demoId = me.json().user.id as string;
    try {
      const forbidden = await app.inject({
        method: 'PATCH', url: `/api/admin/users/${demoId}/password`, headers: { cookie: demoCookie },
        payload: { newPassword: 'ResetPass123!' },
      });
      expect(forbidden.statusCode).toBe(403);
      const short = await app.inject({
        method: 'PATCH', url: `/api/admin/users/${demoId}/password`, headers: { cookie: adminCookie },
        payload: { newPassword: 'short' },
      });
      expect(short.statusCode).toBe(400);
      const reset = await app.inject({
        method: 'PATCH', url: `/api/admin/users/${demoId}/password`, headers: { cookie: adminCookie },
        payload: { newPassword: 'ResetPass123!' },
      });
      expect(reset.statusCode).toBe(200);
      expect(reset.json().user).toMatchObject({ id: demoId, username: 'demo' });
      expect(reset.json().user).not.toHaveProperty('passwordHash');
      // the user's existing sessions are revoked
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: demoCookie } })).statusCode).toBe(401);
      // old password fails, the new password works
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'demo', password: 'Demo12345!' } })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'demo', password: 'ResetPass123!' } })).statusCode).toBe(200);
    } finally {
      await app.inject({
        method: 'PATCH', url: `/api/admin/users/${demoId}/password`, headers: { cookie: adminCookie },
        payload: { newPassword: 'Demo12345!' },
      });
    }
  });
});

describe('admin user creation', () => {
  it('lets an administrator create a user who can immediately log in', async () => {
    const adminCookie = await login('admin', 'ChangeMe123!');
    const demoCookie = await login('demo', 'Demo12345!');
    const payload = { username: 'created-learner', password: 'CreatedPass123!', displayName: 'Created Learner', role: 'user', monthlyCapMinutes: 45 };
    expect((await app.inject({ method: 'POST', url: '/api/admin/users', headers: { cookie: demoCookie }, payload })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/admin/users', headers: { cookie: adminCookie }, payload: { ...payload, password: 'short' } })).statusCode).toBe(400);
    const created = await app.inject({ method: 'POST', url: '/api/admin/users', headers: { cookie: adminCookie }, payload });
    expect(created.statusCode).toBe(201);
    expect(created.json().user).toMatchObject({ username: 'created-learner', displayName: 'Created Learner', role: 'user', status: 'active', monthlyCapMinutes: 45 });
    expect(created.json().user).not.toHaveProperty('passwordHash');
    expect((await app.inject({ method: 'POST', url: '/api/admin/users', headers: { cookie: adminCookie }, payload })).statusCode).toBe(409);
    const cookie = await login('created-learner', 'CreatedPass123!');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.json().user).toMatchObject({ username: 'created-learner', displayName: 'Created Learner' });
  });
});

describe('day-based training plan', () => {
  it('creates a configurable day plan and finishes early with a summary', async () => {
    const cookie = await login('demo', 'Demo12345!');
    const created = await app.inject({
      method: 'POST', url: '/api/sessions', headers: { cookie },
      payload: { mode: 'daily_mix', total: 3, plannedMinutes: 15 },
    });
    expect(created.statusCode).toBe(200);
    const session = created.json().session;
    expect(session).toMatchObject({ total: 3, plannedMinutes: 15, completed: 0, skipped: 0 });
    expect(session.dayNo).toBeGreaterThan(0);
    expect(session.currentQuestion.suggestedSeconds).toBeGreaterThan(0);
    const finished = await app.inject({
      method: 'POST', url: `/api/sessions/${session.id}/action`, headers: { cookie }, payload: { action: 'finish' },
    });
    expect(finished.statusCode).toBe(200);
    expect(finished.json().session).toMatchObject({ status: 'completed', currentQuestion: null });
    expect(finished.json().session.summary).toMatchObject({ totalQuestions: 3, plannedMinutes: 15, skippedQuestions: 0 });
    expect((await app.inject({
      method: 'POST', url: '/api/sessions', headers: { cookie }, payload: { total: 99 },
    })).statusCode).toBe(400);
  });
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
