export function displayName(user: { displayName?: string | null; name?: string; username: string }) {
  return user.displayName || user.name || user.username;
}

export function formatDate(value?: string, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', withTime
    ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { month: 'short', day: 'numeric' }).format(date);
}

export function clampPercent(used: number, cap: number) {
  if (cap <= 0) return 100;
  return Math.min(100, Math.max(0, (used / cap) * 100));
}

export function formatNumber(value: unknown, suffix = '') {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value)}${suffix}`
    : '—';
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}
