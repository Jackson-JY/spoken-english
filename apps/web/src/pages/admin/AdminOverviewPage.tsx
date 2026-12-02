import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { flattenMetrics, metricLabel } from './utils';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../../components/Ui';
import { Icon } from '../../components/Icon';

export function AdminOverviewPage() {
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: api.admin.overview });
  if (overview.isLoading) return <LoadingState label="正在加载管理总览" />;
  if (overview.isError || !overview.data) return <ErrorState error={overview.error} retry={() => void overview.refetch()} />;
  const { usage, jobs, users, audits, templates } = overview.data;
  const metrics = flattenMetrics(usage).filter((item) => item.path).slice(0, 12);
  const jobCount = Array.isArray(jobs) ? jobs.length : flattenMetrics(jobs).find((item) => /total|count|jobs/i.test(item.path))?.value;
  const userCount = Array.isArray(users) ? users.length : flattenMetrics(users).find((item) => /total|count|users/i.test(item.path))?.value;
  return <div><PageHeader eyebrow="ADMIN OVERVIEW" title="运行总览" description="真实接口数据 · 管理员操作受权限控制" /><section className="admin-summary-grid"><Link to="/admin/users" className="card admin-summary-card"><Icon name="users" /><span>用户</span><strong>{userCount ?? '—'}</strong><small>管理状态与个人额度</small></Link><Link to="/admin/jobs" className="card admin-summary-card"><Icon name="jobs" /><span>任务</span><strong>{jobCount ?? '—'}</strong><small>查看排队与失败状态</small></Link><Link to="/admin/templates" className="card admin-summary-card"><Icon name="template" /><span>模板</span><strong>{templates.length}</strong><small>维护模板内容与启停</small></Link><Link to="/admin/audits" className="card admin-summary-card"><Icon name="audit" /><span>审计</span><strong>{audits.length}</strong><small>追踪近期管理操作</small></Link></section><section className="card admin-usage-preview"><div className="section-heading"><div><span className="eyebrow">ASSESSOR & QUOTA</span><h2>用量与评估器</h2></div><Link className="text-link" to="/admin/usage">调整全局额度<Icon name="arrow" size={16} /></Link></div>{metrics.length ? <div className="admin-metric-grid">{metrics.map((metric) => <div className="admin-metric" key={metric.path}><span>{metricLabel(metric.path)}</span><strong>{String(metric.value)}</strong>{/mock/i.test(metric.path) ? <Badge tone="warning">Mock 模拟</Badge> : /azure|actual|real/i.test(metric.path) ? <Badge tone="success">真实评估</Badge> : <Badge>应用数据</Badge>}</div>)}</div> : <EmptyState title="暂无用量的指标" description="服务端尚未返回可展示的用量数据。" />}</section></div>;
}
