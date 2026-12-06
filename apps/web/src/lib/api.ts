import type {
  AdminJob,
  AdminOverview,
  AdminUser,
  Attempt,
  AttemptReport,
  AuditItem,
  DailyReport,
  DashboardData,
  ErrorItem,
  HandbookItem,
  ReviewItem,
  SessionKind,
  SessionView,
  StatsData,
  TemplateItem,
  TrainingMode,
  AnswerType,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code = 'API_ERROR',
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: BodyInit | Record<string, unknown> | null;
}

function notifyUnauthorized(path: string) {
  if (typeof window !== 'undefined' && !path.includes('/auth/login')) {
    window.dispatchEvent(new CustomEvent('auth:unauthorized'));
  }
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, headers: inputHeaders, ...rest } = options;
  const headers = new Headers(inputHeaders);
  let requestBody: BodyInit | null | undefined;

  if (body instanceof FormData || body instanceof Blob || typeof body === 'string') {
    requestBody = body;
  } else if (body != null) {
    headers.set('Content-Type', 'application/json');
    requestBody = JSON.stringify(body);
  }
  headers.set('Accept', 'application/json');

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...rest,
      body: requestBody,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
  } catch (error) {
    throw new ApiError('无法连接服务器，请检查网络后重试。', 0, 'NETWORK_ERROR', error);
  }

  if (response.status === 401) notifyUnauthorized(path);

  const contentType = response.headers.get('content-type') ?? '';
  let payload: unknown = null;
  if (response.status !== 204) {
    try {
      payload = contentType.includes('application/json') ? await response.json() : await response.text();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const record = typeof payload === 'object' && payload !== null ? payload as Record<string, unknown> : {};
    const nestedError = typeof record.error === 'object' && record.error !== null
      ? record.error as Record<string, unknown>
      : {};
    const message = [record.message, record.error, nestedError.message]
      .find((value): value is string => typeof value === 'string' && value.length > 0)
      ?? `请求失败（${response.status}）`;
    const code = [record.code, nestedError.code]
      .find((value): value is string => typeof value === 'string')
      ?? (response.status === 401 ? 'UNAUTHORIZED' : 'API_ERROR');
    throw new ApiError(message, response.status, code, payload);
  }

  return payload as T;
}

export interface AttemptInput {
  sessionQuestionId: string;
  clientAttemptId: string;
  answerType: AnswerType;
  hintRequested: boolean;
  audio?: Blob;
  text?: string;
}

export const api = {
  auth: {
    login: (username: string, password: string) =>
      apiFetch<{ user: User }>('/auth/login', { method: 'POST', body: { username, password } }),
    logout: () => apiFetch<void>('/auth/logout', { method: 'POST' }),
    me: () => apiFetch<{ user: User | null }>('/auth/me'),
    changePassword: (currentPassword: string, newPassword: string) =>
      apiFetch<{ ok: true }>('/auth/password', { method: 'PATCH', body: { currentPassword, newPassword } }),
  },
  dashboard: () => apiFetch<DashboardData>('/dashboard'),
  sessions: {
    create: (input: { mode: TrainingMode; kind?: SessionKind; dayNo?: number; total?: number; plannedMinutes?: number; introSummary?: string }) =>
      apiFetch<{ session: SessionView }>('/sessions', { method: 'POST', body: input }),
    get: (id: string) => apiFetch<{ session: SessionView }>(`/sessions/${encodeURIComponent(id)}`),
    action: (id: string, action: 'hint' | 'retry' | 'next' | 'skip' | 'finish') =>
      apiFetch<{ session: SessionView }>(`/sessions/${encodeURIComponent(id)}/action`, {
        method: 'POST',
        body: { action },
      }),
  },
  attempts: {
    create: (sessionId: string, input: AttemptInput) => {
      const common = {
        sessionQuestionId: input.sessionQuestionId,
        clientAttemptId: input.clientAttemptId,
        answerType: input.answerType,
        hintRequested: input.hintRequested,
      };
      if (input.audio) {
        const form = new FormData();
        form.append('audio', input.audio, `answer.${input.audio.type.includes('mp4') ? 'mp4' : 'webm'}`);
        form.append('answerType', input.answerType);
        Object.entries(common).forEach(([key, value]) => form.append(key, String(value)));
        return apiFetch<{ attempt: Attempt }>(`/sessions/${encodeURIComponent(sessionId)}/attempts`, {
          method: 'POST', body: form,
        });
      }
      if (typeof input.text === 'string' && input.text.trim()) {
        return apiFetch<{ attempt: Attempt }>(`/sessions/${encodeURIComponent(sessionId)}/attempts`, {
          method: 'POST',
          body: { ...common, text: input.text.trim() },
        });
      }
      throw new ApiError('请先录音或填写文字回答。', 0, 'INVALID_INPUT');
    },
    get: (id: string) => apiFetch<{ attempt: Attempt }>(`/attempts/${encodeURIComponent(id)}`),
    report: (id: string) => apiFetch<AttemptReport>(`/attempts/${encodeURIComponent(id)}/report`),
    revise: (id: string, revisedTranscript: string, suspectedMisjudgement: boolean) =>
      apiFetch<{ attempt: Attempt }>(`/attempts/${encodeURIComponent(id)}/transcript`, {
        method: 'PATCH', body: { revisedTranscript, suspectedMisjudgement },
      }),
  },
  reports: {
    daily: (date: string) => apiFetch<DailyReport>(`/reports/daily?date=${encodeURIComponent(date)}`),
  },
  review: {
    list: () => apiFetch<{ items: ReviewItem[] }>('/review'),
    complete: (id: string, result: 'remembered' | 'again') =>
      apiFetch<{ item: ReviewItem }>(`/review/${encodeURIComponent(id)}/complete`, {
        method: 'POST', body: { result },
      }),
  },
  handbook: () => apiFetch<{ items: HandbookItem[] }>('/handbook'),
  stats: () => apiFetch<StatsData>('/stats'),
  errors: () => apiFetch<{ items: ErrorItem[] }>('/errors'),
  admin: {
    overview: () => apiFetch<AdminOverview>('/admin/overview'),
    users: () => apiFetch<{ items?: AdminUser[]; users?: AdminUser[] } | AdminUser[]>('/admin/users'),
    createUser: (input: { username: string; password: string; displayName?: string; role?: 'user' | 'admin'; monthlyCapMinutes?: number }) =>
      apiFetch<{ user: AdminUser }>('/admin/users', { method: 'POST', body: input }),
    updateUser: (id: string, input: { status?: string; monthlyCapMinutes?: number }) =>
      apiFetch<{ user: AdminUser }>(`/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
    resetUserPassword: (id: string, newPassword: string) =>
      apiFetch<{ user: AdminUser }>(`/admin/users/${encodeURIComponent(id)}/password`, { method: 'PATCH', body: { newPassword } }),
    updateSettings: (globalMonthlyCapMinutes: number) =>
      apiFetch<unknown>('/admin/settings', { method: 'PATCH', body: { globalMonthlyCapMinutes } }),
    jobs: () => apiFetch<{ items?: AdminJob[]; jobs?: AdminJob[] } | AdminJob[]>('/admin/jobs'),
    audits: () => apiFetch<{ items?: AuditItem[]; audits?: AuditItem[] } | AuditItem[]>('/admin/audits'),
    updateTemplate: (key: string, content: string, active?: boolean) =>
      apiFetch<{ template: TemplateItem }>(`/admin/templates/${encodeURIComponent(key)}`, {
        method: 'PATCH', body: { content, active },
      }),
  },
};
