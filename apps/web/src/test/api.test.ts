import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, apiFetch } from '../lib/api';

afterEach(() => vi.unstubAllGlobals());

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('apiFetch', () => {
  it('使用同源 /api 与 Cookie，并解析 202 已接受响应', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ attempt: { id: 'a1', status: 'queued' } }, 202));
    vi.stubGlobal('fetch', fetchMock);
    const result = await apiFetch<{ attempt: { id: string; status: string } }>('/sessions/s1/attempts', { method: 'POST', body: { answerType: 'text', text: 'answer' } });
    expect(result.attempt.status).toBe('queued');
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s1/attempts', expect.objectContaining({ credentials: 'include', method: 'POST' }));
    expect(new Headers(fetchMock.mock.calls[0]?.[1].headers).get('Content-Type')).toBe('application/json');
  });

  it('把服务端错误转换为可读 ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: '本月额度已用完', code: 'QUOTA_EXCEEDED' }, 429)));
    const request = apiFetch('/sessions', { method: 'POST' });
    await expect(request).rejects.toMatchObject({ message: '本月额度已用完', code: 'QUOTA_EXCEEDED', status: 429 });
    await request.catch((error) => expect(error).toBeInstanceOf(ApiError));
  });

  it('网络中断返回明确的网络错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiFetch('/dashboard')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR', message: '无法连接服务器，请检查网络后重试。' });
  });

  it('文字降级提交不会伪造音频字段', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ attempt: { id: 'a2' } }, 202));
    vi.stubGlobal('fetch', fetchMock);
    await api.attempts.create('s1', { sessionQuestionId: 'q1', clientAttemptId: 'c1', answerType: 'first_answer', hintRequested: false, text: ' My answer ' });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ sessionQuestionId: 'q1', clientAttemptId: 'c1', hintRequested: false, answerType: 'first_answer', text: 'My answer' });
  });

  it('语音提交使用 multipart 且浏览器自动设置边界', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ attempt: { id: 'a3' } }, 202));
    vi.stubGlobal('fetch', fetchMock);
    await api.attempts.create('s1', { sessionQuestionId: 'q1', clientAttemptId: 'c1', answerType: 'post_hint', hintRequested: true, audio: new Blob(['audio'], { type: 'audio/webm;codecs=opus' }) });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.body).toBeInstanceOf(FormData);
    expect(new Headers(init.headers).has('Content-Type')).toBe(false);
    expect((init.body as FormData).get('answerType')).toBe('post_hint');
    expect((init.body as FormData).get('hintRequested')).toBe('true');
  });
});
