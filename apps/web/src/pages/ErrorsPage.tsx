import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import type { ErrorItem } from '../lib/types';
import { formatDate } from '../lib/format';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

export function ErrorsPage() {
  const errors = useQuery({ queryKey: ['errors'], queryFn: api.errors });
  const [filter, setFilter] = useState('all');
  const tags = useMemo(() => Array.from(new Set((errors.data?.items ?? []).map((item) => item.kind))), [errors.data]);
  const visible = useMemo(() => (errors.data?.items ?? []).filter((item) => filter === 'all' || item.kind === filter), [errors.data, filter]);
  if (errors.isLoading) return <LoadingState label="正在加载错误库" />;
  if (errors.isError || !errors.data) return <ErrorState error={errors.error} retry={() => void errors.refetch()} />;
  return <div className="page"><PageHeader eyebrow="ERROR NOTEBOOK" title="错误库" description="按考点归并证据，关注是否能在新场景中独立改正。" />{errors.data.items.length === 0 ? <EmptyState title="还没有错误记录" description="完成一次真实作答后，系统会将可巩固的问题归并到这里。" /> : <><div className="filter-tabs" role="group" aria-label="按错误标签筛选"><button className={filter === 'all' ? 'active' : ''} type="button" onClick={() => setFilter('all')}>全部 <span>{errors.data.items.length}</span></button>{tags.map((tag) => <button key={tag} className={filter === tag ? 'active' : ''} type="button" onClick={() => setFilter(tag)}>{tag}</button>)}</div>{visible.length === 0 ? <EmptyState title="这个分类暂无记录" description="切换其他标签查看。" /> : <div className="error-grid">{visible.map((item) => <ErrorCard key={item.id} item={item} />)}</div>}</>}</div>;
}

function ErrorCard({ item }: { item: ErrorItem }) {
  const example = item.examples?.[0];
  return <article className="card error-card"><div className="section-heading"><div className="badge-row"><Badge tone="info">{item.kind}</Badge><Badge tone={item.mastery === 'stable' ? 'success' : 'warning'}>{item.mastery === 'stable' ? '已稳定' : '待巩固'}</Badge></div><Icon name="errors" /></div><h2>{item.label}</h2>{example && <><p className="original-text">{example.quote}</p><p className="corrected-text">{example.correction}</p></>}<div className="error-card-footer"><span>出现 {item.occurrences} 次 · 最近 {formatDate(item.lastSeen)}</span>{example?.attemptId && <Link className="text-link" to={`/attempts/${example.attemptId}`}>查看证据<Icon name="arrow" size={16} /></Link>}</div></article>;
}
