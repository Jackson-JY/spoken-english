import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { normalizeAudits } from './utils';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../../components/Ui';

function detailText(value: unknown) {
  if (value == null) return '—';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return '无法显示'; }
}

export function AdminAuditsPage() {
  const auditsQuery = useQuery({ queryKey: ['admin', 'audits'], queryFn: api.admin.audits });
  if (auditsQuery.isLoading) return <LoadingState label="正在读取审计日志" />;
  if (auditsQuery.isError || !auditsQuery.data) return <ErrorState error={auditsQuery.error} retry={() => void auditsQuery.refetch()} />;
  const audits = normalizeAudits(auditsQuery.data);
  return <div><PageHeader eyebrow="AUDIT TRAIL" title="审计日志" description="追踪管理操作、额度变更、模板编辑与内容访问。" />{audits.length === 0 ? <EmptyState title="还没有审计记录" description="管理员执行操作后，审计记录会显示在这里。" /> : <section className="card table-card"><div className="table-scroll"><table><caption className="sr-only">管理操作审计日志</caption><thead><tr><th scope="col">时间</th><th scope="col">操作者</th><th scope="col">操作</th><th scope="col">对象</th><th scope="col">变更详情</th></tr></thead><tbody>{audits.map((audit) => <tr key={audit.id}><td>{formatDate(audit.createdAt, true)}</td><td>{audit.actor || audit.actorId || audit.adminUserId || '—'}</td><td>{audit.action || '—'}</td><td>{audit.target || audit.targetType || audit.targetId || '—'}</td><td className="audit-detail">{detailText(audit.detail ?? audit.metadata ?? { before: audit.before, after: audit.after })}</td></tr>)}</tbody></table></div></section>}</div>;
}
