import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function LoadingState({ label = '正在加载' }: { label?: string }) {
  return <div className="state-panel" role="status"><span className="spinner" aria-hidden="true" /><p>{label}</p></div>;
}

export function ErrorState({ error, retry, title = '暂时无法加载' }: { error: unknown; retry?: () => void; title?: string }) {
  const message = error instanceof Error ? error.message : '发生未知错误，请稍后重试。';
  return (
    <div className="state-panel error-state" role="alert">
      <Icon name="errors" size={28} />
      <h2>{title}</h2><p>{message}</p>
      {retry && <button className="button" type="button" onClick={retry}>重新加载</button>}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="state-panel"><Icon name="check" size={28} /><h2>{title}</h2><p>{description}</p>{action}</div>;
}

export function PageHeader({ eyebrow, title, description, action, back }: {
  eyebrow?: string; title: string; description?: string; action?: ReactNode; back?: () => void;
}) {
  return (
    <div className="page-heading">
      <div className="page-heading-main">
        {back && <button type="button" className="icon-button" onClick={back} aria-label="返回"><Icon name="back" /></button>}
        <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>
      </div>
      {action && <div className="page-action">{action}</div>}
    </div>
  );
}

export function ProgressBar({ value, label, tone = 'default' }: { value: number; label: string; tone?: 'default' | 'light' }) {
  const normalized = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  return <div className={`progress ${tone === 'light' ? 'progress-light' : ''}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(normalized)}><span style={{ width: `${normalized}%` }} /></div>;
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'error' | 'info' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function InlineNotice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warning' | 'error' | 'success' }) {
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function QueryError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorState error={error} retry={retry} />;
}
