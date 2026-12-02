import type { AdminJob, AdminUser, AuditItem } from '../../lib/types';

export function normalizeList<T>(response: { items?: T[] } | T[], secondaryKey?: string): T[] {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response.items)) return response.items;
  if (secondaryKey) {
    const secondary = (response as Record<string, unknown>)[secondaryKey];
    if (Array.isArray(secondary)) return secondary as T[];
  }
  return [];
}

export function normalizeUsers(response: Awaited<ReturnType<typeof import('../../lib/api').api.admin.users>>) {
  return normalizeList<AdminUser>(response as { items?: AdminUser[] } | AdminUser[], 'users');
}

export function normalizeJobs(response: Awaited<ReturnType<typeof import('../../lib/api').api.admin.jobs>>) {
  return normalizeList<AdminJob>(response as { items?: AdminJob[] } | AdminJob[], 'jobs');
}

export function normalizeAudits(response: Awaited<ReturnType<typeof import('../../lib/api').api.admin.audits>>) {
  return normalizeList<AuditItem>(response as { items?: AuditItem[] } | AuditItem[], 'audits');
}

export const adminMetricLabels: Record<string, string> = {
  globalMonthlyCapMinutes: '全局月度额度', globalCapMinutes: '全局月度额度', globalUsedMinutes: '全局已用分钟', monthlyCapMinutes: '个人月度额度', usedMinutes: '已用分钟', totalMinutes: '累计分钟', azureMinutes: 'Azure 实际分钟', actualMinutes: '实际用量分钟', mockMinutes: 'Mock 模拟分钟', azureAttempts: 'Azure 评测次数', mockAttempts: 'Mock 评测次数', activeUsers: '活跃用户', totalUsers: '全部用户', queued: '排队任务', running: '运行任务', failed: '失败任务', minutes: '分钟', attempts: '评测次数', jobs: '任务数', users: '用户数', real: '真实评估', mock: '模拟评估', azure: 'Azure', estimatedMinutes: '应用估算分钟',
};

export function flattenMetrics(value: unknown, prefix = '', depth = 0): Array<{ path: string; value: string | number | boolean }> {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return [{ path: prefix, value }];
  if (Array.isArray(value)) return [{ path: prefix, value: value.length }];
  if (!value || typeof value !== 'object' || depth >= 3) return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => flattenMetrics(child, prefix ? `${prefix}.${key}` : key, depth + 1));
}

export function metricLabel(path: string) {
  const key = path.split('.').pop() ?? path;
  const prefix = path.split('.').slice(0, -1).map((part) => adminMetricLabels[part] ?? part).join(' / ');
  const label = adminMetricLabels[key] ?? key;
  return prefix ? `${prefix} / ${label}` : label;
}
