import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { queryClient } from './queryClient';
import type { Attempt } from './types';

function attemptFromEvent(data: unknown, current?: Attempt): Attempt | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const candidate = 'attempt' in record ? record.attempt : record;
  if (!candidate || typeof candidate !== 'object') return null;
  const partial = candidate as Partial<Attempt>;
  if (typeof partial.status !== 'string') return null;
  if (typeof partial.id === 'string') return partial as Attempt;
  return current ? { ...current, ...partial, id: current.id } : null;
}

export function useAttempt(id: string) {
  const query = useQuery({
    queryKey: ['attempts', id],
    queryFn: () => api.attempts.get(id).then((result) => result.attempt),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? 2_000 : false;
    },
  });

  useEffect(() => {
    if (!id) return;
    const source = new EventSource(`/api/attempts/${encodeURIComponent(id)}/events`, { withCredentials: true });
    const receive = (event: MessageEvent) => {
      try {
        const current = queryClient.getQueryData<Attempt>(['attempts', id]);
        const attempt = attemptFromEvent(JSON.parse(event.data), current);
        if (attempt) queryClient.setQueryData(['attempts', id], attempt);
      } catch {
        // Polling remains the source of truth for malformed or keep-alive events.
      }
    };
    source.onmessage = receive;
    for (const name of ['attempt', 'progress', 'status', 'queued', 'running', 'done', 'failed', 'quota_blocked', 'skipped']) {
      source.addEventListener(name, receive as EventListener);
    }
    return () => source.close();
  }, [id]);

  const status = query.data?.status;
  useEffect(() => {
    if (status && status !== 'queued' && status !== 'running') {
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['review'] });
      void queryClient.invalidateQueries({ queryKey: ['errors'] });
    }
  }, [status]);

  return query;
}
