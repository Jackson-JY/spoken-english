import { randomBytes, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import {
  createAssessor, createCoachProvider, createStorageDriver,
  type Assessor, type CoachProvider, type StorageDriver,
} from '@spoken/adapters';
import {
  initializeDatabase, Store, StoreError, toAuthUser, verifyPassword,
  type SpokenDatabase,
} from '@spoken/db';
import {
  type AuthUser,
  adminSettingsPatchSchema, adminTemplatePatchSchema, adminUserCreateSchema, adminUserPatchSchema, adminUserPasswordSchema, attemptFieldsSchema,
  changePasswordRequestSchema, createSessionRequestSchema, loginRequestSchema, reviewCompleteSchema,
  sessionActionRequestSchema, StateRuleError, transcriptRevisionSchema,
} from '@spoken/domain';
import { JobProcessor } from '@spoken/worker/processor';
import { ZodError, z } from 'zod';

const SESSION_COOKIE = 'spoken_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const idParamsSchema = z.object({ id: z.string().uuid() });

declare module 'fastify' {
  interface FastifyRequest { authUser: AuthUser | null }
}

export interface ApiOptions {
  database?: SpokenDatabase;
  storage?: StorageDriver;
  assessor?: Assessor;
  coach?: CoachProvider;
  logger?: boolean;
  inlineJobs?: boolean;
}

export async function buildApp(options: ApiOptions = {}): Promise<FastifyInstance> {
  const database = options.database ?? await initializeDatabase();
  const ownsDatabase = !options.database;
  const [storage] = await Promise.all([options.storage ?? createStorageDriver()]);
  const assessor = options.assessor ?? createAssessor();
  const coach = options.coach ?? createCoachProvider();
  const store = new Store(database);
  const app = Fastify({ logger: options.logger ?? process.env.NODE_ENV !== 'test', bodyLimit: 6 * 1024 * 1024, trustProxy: true });
  const allowedOrigins = (process.env.WEB_ORIGIN || 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean);
  app.decorateRequest('authUser', null);

  await app.register(cookie);
  await app.register(cors, { origin: allowedOrigins, credentials: true, methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 8, parts: 9 } });

  const processor = new JobProcessor({ database, storage, assessor, coach, workerId: `api-inline:${process.pid}` });
  const inlineJobs = options.inlineJobs ?? !process.env.DATABASE_URL;
  const stopPolling = inlineJobs ? processor.startPolling(200) : () => undefined;
  app.addHook('onClose', async () => {
    stopPolling();
    if (ownsDatabase) await database.close();
  });

  async function authenticate(request: FastifyRequest): Promise<void> {
    const row = await store.userBySessionToken(request.cookies[SESSION_COOKIE]);
    if (!row) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication is required');
    request.authUser = toAuthUser(row);
  }

  async function requireAdmin(request: FastifyRequest): Promise<void> {
    await authenticate(request);
    if (request.authUser?.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Administrator access is required');
  }

  function user(request: FastifyRequest): AuthUser {
    if (!request.authUser) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication is required');
    return request.authUser;
  }

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'Invalid request' } });
    }
    if (error instanceof HttpError) return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } });
    if (error instanceof StoreError) {
      const status = error.code === 'NOT_FOUND' ? 404 : error.code === 'INVALID_CREDENTIALS' ? 401 : 409;
      return reply.status(status).send({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof StateRuleError) return reply.status(409).send({ error: { code: error.code, message: error.message } });
    const fastifyError = error as { statusCode?: number; code?: string };
    if (fastifyError.statusCode && fastifyError.statusCode >= 400 && fastifyError.statusCode < 500) {
      const tooLarge = fastifyError.code === 'FST_REQ_FILE_TOO_LARGE';
      return reply.status(tooLarge ? 413 : fastifyError.statusCode).send({ error: { code: tooLarge ? 'FILE_TOO_LARGE' : 'BAD_REQUEST', message: tooLarge ? 'Audio exceeds the 25 MB limit' : 'The request could not be parsed' } });
    }
    request.log.error({ err: error }, 'Request failed');
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  });

  app.get('/api/health', async () => ({ ok: true, database: database.driver, inlineJobs }));

  app.post('/api/auth/login', async (request, reply) => {
    const input = loginRequestSchema.parse(request.body);
    const row = await store.userByUsername(input.username);
    if (!row || row.status !== 'active' || !await verifyPassword(input.password, row.password_hash)) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
    await store.createAuthSession(row.id, token, expiresAt);
    await store.markLogin(row.id);
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/', httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true',
      maxAge: SESSION_TTL_SECONDS, expires: expiresAt,
    });
    return { user: toAuthUser(row) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    await store.deleteAuthSession(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (request) => ({ user: user(request) }));
  app.patch('/api/auth/password', { preHandler: authenticate }, async (request) => {
    const input = changePasswordRequestSchema.parse(request.body);
    const currentUser = user(request);
    await store.changePassword(currentUser.id, input.currentPassword, input.newPassword);
    await store.deleteOtherAuthSessions(currentUser.id, request.cookies[SESSION_COOKIE]);
    return { ok: true };
  });
  app.get('/api/dashboard', { preHandler: authenticate }, async (request) => store.dashboard(user(request).id));

  app.post('/api/sessions', { preHandler: authenticate }, async (request) => {
    const input = createSessionRequestSchema.parse(request.body);
    const session = await store.createSession(user(request).id, input, assessor.name, coach.name);
    return { session };
  });

  app.get('/api/sessions/:id', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const session = await store.sessionView(user(request).id, id);
    if (!session) throw new HttpError(404, 'NOT_FOUND', 'Session not found');
    return { session };
  });

  app.post('/api/sessions/:id/attempts', { preHandler: authenticate }, async (request, reply) => {
    const { id: sessionId } = idParamsSchema.parse(request.params);
    const session = await store.sessionView(user(request).id, sessionId);
    if (!session) throw new HttpError(404, 'NOT_FOUND', 'Session not found');
    const parsed = await parseAttemptRequest(request);
    if (!parsed.audio && !parsed.fields.text) throw new HttpError(400, 'ANSWER_REQUIRED', 'Provide an audio file or non-empty text');
    const attemptId = randomUUID();
    let audioKey: string | null = null;
    if (parsed.audio) {
      const extension = safeAudioExtension(parsed.audio.filename, parsed.audio.contentType);
      audioKey = `${user(request).id}/${attemptId}/original${extension}`;
      await storage.put(audioKey, parsed.audio.buffer, parsed.audio.contentType);
    }
    try {
      const created = await store.createAttempt({
        id: attemptId, userId: user(request).id, sessionId, sessionQuestionId: parsed.fields.sessionQuestionId,
        clientAttemptId: parsed.fields.clientAttemptId, answerType: parsed.fields.answerType,
        hintRequested: parsed.fields.hintRequested, textAnswer: parsed.fields.text ?? null,
        audioKey, audioMime: parsed.audio?.contentType ?? null,
      });
      if (created.duplicate && audioKey) await storage.delete(audioKey);
      return reply.status(202).send({ attempt: created.attempt });
    } catch (error) {
      if (audioKey) await storage.delete(audioKey).catch(() => undefined);
      throw error;
    }
  });

  app.get('/api/attempts/:id', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const attempt = await store.attemptView(user(request).id, id);
    if (!attempt) throw new HttpError(404, 'NOT_FOUND', 'Attempt not found');
    return { attempt };
  });

  app.get('/api/attempts/:id/events', { preHandler: authenticate }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const userId = user(request).id;
    const initial = await store.attemptView(userId, id);
    if (!initial) throw new HttpError(404, 'NOT_FOUND', 'Attempt not found');
    const origin = request.headers.origin;
    const corsHeaders = origin && allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' } : {};
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive', 'x-accel-buffering': 'no', ...corsHeaders,
    });
    let previous = '';
    let closed = false;
    const send = async () => {
      const attempt = await store.attemptView(userId, id);
      if (!attempt || closed) return;
      if (attempt.status !== previous) {
        previous = attempt.status;
        reply.raw.write(`event: ${attempt.status}\ndata: ${JSON.stringify({ attempt })}\n\n`);
      }
    };
    await send();
    const poll = setInterval(() => { void send().catch(() => undefined); }, 1000);
    const heartbeat = setInterval(() => { if (!closed) reply.raw.write(': keepalive\n\n'); }, 15000);
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(poll);
      clearInterval(heartbeat);
    };
    request.raw.once('close', close);
    reply.raw.once('close', close);
    return reply;
  });

  app.patch('/api/attempts/:id/transcript', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = transcriptRevisionSchema.parse(request.body);
    const attempt = await store.reviseTranscript(user(request).id, id, input.revisedTranscript, input.suspectedMisjudgement);
    if (!attempt) throw new HttpError(404, 'NOT_FOUND', 'Attempt not found');
    return { attempt };
  });

  app.get('/api/attempts/:id/report', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const report = await store.attemptReport(user(request).id, id);
    if (!report) throw new HttpError(404, 'NOT_FOUND', 'Attempt report not found');
    return report;
  });

  app.get('/api/reports/daily', { preHandler: authenticate }, async (request) => {
    const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(request.query);
    const day = date ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    return store.dailyReport(user(request).id, day);
  });

  app.post('/api/sessions/:id/action', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = sessionActionRequestSchema.parse(request.body);
    const session = await store.performSessionAction(user(request).id, id, input.action);
    if (!session) throw new HttpError(404, 'NOT_FOUND', 'Session not found');
    return { session };
  });

  app.get('/api/review', { preHandler: authenticate }, async (request) => ({ items: await store.dueReviews(user(request).id) }));
  app.post('/api/review/:id/complete', { preHandler: authenticate }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = reviewCompleteSchema.parse(request.body);
    const item = await store.completeReview(user(request).id, id, input.result);
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Review item not found');
    return { item };
  });
  app.get('/api/handbook', { preHandler: authenticate }, async (request) => ({ items: await store.handbooks(user(request).id) }));
  app.get('/api/stats', { preHandler: authenticate }, async (request) => store.stats(user(request).id));
  app.get('/api/errors', { preHandler: authenticate }, async (request) => ({ items: await store.errors(user(request).id) }));
  app.get('/api/chunks', { preHandler: authenticate }, async (request) => ({ items: await store.chunks(user(request).id) }));

  app.get('/api/audio/:attemptId', { preHandler: authenticate }, async (request, reply) => {
    const { attemptId } = z.object({ attemptId: z.string().uuid() }).parse(request.params);
    const record = await store.audioForUser(user(request).id, attemptId);
    if (!record?.audio_key) throw new HttpError(404, 'AUDIO_NOT_FOUND', 'Audio not found');
    const object = await storage.get(record.audio_key);
    const range = request.headers.range;
    reply.header('accept-ranges', 'bytes').header('cache-control', 'private, no-store').type(record.audio_mime || object.contentType);
    if (!range) return reply.header('content-length', object.size).send(object.buffer);
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) {
      return reply.status(416).header('content-range', `bytes */${object.size}`).send();
    }
    let start: number;
    let end: number;
    if (!match[1]) {
      const suffix = Number(match[2]);
      start = Math.max(0, object.size - suffix);
      end = object.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), object.size - 1) : object.size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= object.size || end < start) {
      return reply.status(416).header('content-range', `bytes */${object.size}`).send();
    }
    return reply.status(206).header('content-range', `bytes ${start}-${end}/${object.size}`)
      .header('content-length', end - start + 1).send(object.buffer.subarray(start, end + 1));
  });

  app.get('/api/admin/overview', { preHandler: requireAdmin }, async () => store.adminOverview());
  app.get('/api/admin/users', { preHandler: requireAdmin }, async () => ({ users: await store.listUsers() }));
  app.post('/api/admin/users', { preHandler: requireAdmin }, async (request, reply) => {
    const input = adminUserCreateSchema.parse(request.body);
    const created = await store.createUser(user(request).id, input);
    return reply.status(201).send({ user: created });
  });
  app.patch('/api/admin/users/:id', { preHandler: requireAdmin }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = adminUserPatchSchema.parse(request.body);
    const updated = await store.adminUpdateUser(user(request).id, id, input);
    if (!updated) throw new HttpError(404, 'NOT_FOUND', 'User not found');
    return { user: updated };
  });
  app.patch('/api/admin/users/:id/password', { preHandler: requireAdmin }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = adminUserPasswordSchema.parse(request.body);
    const updated = await store.adminResetPassword(user(request).id, id, input.newPassword);
    if (!updated) throw new HttpError(404, 'NOT_FOUND', 'User not found');
    return { user: updated };
  });
  app.patch('/api/admin/settings', { preHandler: requireAdmin }, async (request) => {
    const input = adminSettingsPatchSchema.parse(request.body);
    return { settings: await store.adminUpdateSettings(user(request).id, input.globalMonthlyCapMinutes) };
  });
  app.get('/api/admin/jobs', { preHandler: requireAdmin }, async () => ({ jobs: await store.listJobs() }));
  app.get('/api/admin/audits', { preHandler: requireAdmin }, async () => ({ audits: await store.listAudits() }));
  app.patch('/api/admin/templates/:key', { preHandler: requireAdmin }, async (request) => {
    const { key } = z.object({ key: z.string().min(1).max(100) }).parse(request.params);
    const input = adminTemplatePatchSchema.parse(request.body);
    const template = await store.updateTemplate(user(request).id, key, input.content, input.active);
    if (!template) throw new HttpError(404, 'NOT_FOUND', 'Template not found');
    return { template };
  });

  return app;
}

async function parseAttemptRequest(request: FastifyRequest): Promise<{
  fields: ReturnType<typeof attemptFieldsSchema.parse>;
  audio?: { buffer: Buffer; contentType: string; filename: string };
}> {
  const values: Record<string, unknown> = request.isMultipart() ? {} : (request.body as Record<string, unknown> ?? {});
  let audio: { buffer: Buffer; contentType: string; filename: string } | undefined;
  if (request.isMultipart()) {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'audio' || audio) {
          await part.toBuffer();
          continue;
        }
        const buffer = await part.toBuffer();
        if (part.file.truncated) throw new HttpError(413, 'FILE_TOO_LARGE', 'Audio exceeds the 25 MB limit');
        if (buffer.length === 0) throw new HttpError(400, 'EMPTY_AUDIO', 'The audio file is empty');
        audio = { buffer, contentType: part.mimetype || 'application/octet-stream', filename: part.filename || 'audio' };
      } else values[part.fieldname] = part.value;
    }
  }
  values.text ??= values.transcript ?? values.answerText;
  return { fields: attemptFieldsSchema.parse(values), ...(audio ? { audio } : {}) };
}

function safeAudioExtension(filename: string, contentType: string): string {
  const extension = extname(filename).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(extension)) return extension;
  if (contentType.includes('webm')) return '.webm';
  if (contentType.includes('mp4') || contentType.includes('m4a')) return '.mp4';
  if (contentType.includes('ogg')) return '.ogg';
  return '.audio';
}

class HttpError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}
