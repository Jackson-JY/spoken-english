import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { HandbookItem } from '../lib/types';
import { formatDate } from '../lib/format';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

export function HandbookPage() {
  const handbook = useQuery({ queryKey: ['handbook'], queryFn: api.handbook });
  if (handbook.isLoading) return <LoadingState label="正在加载每日手册" />;
  if (handbook.isError || !handbook.data) return <ErrorState error={handbook.error} retry={() => void handbook.refetch()} />;
  const items = handbook.data.items;
  return <div className="page narrow-page"><PageHeader eyebrow="DAILY HANDBOOK" title="每日手册" description="保存每次训练后的总结快照，复习核心表达与下一次重点。" />{items.length === 0 ? <EmptyState title="还没有训练手册" description="完成训练并生成反馈后，每日总结会显示在这里。" /> : <div className="handbook-list">{items.map((item, index) => <HandbookCard key={item.id} item={item} latest={index === 0} />)}</div>}</div>;
}

function HandbookCard({ item, latest }: { item: HandbookItem; latest: boolean }) {
  return <article className="card handbook-card"><div className="section-heading"><div><span className="eyebrow">{formatDate(item.generatedAt)} · Day {item.dayNo}</span><h2>每日训练总结</h2></div>{latest && <Badge tone="success">最新</Badge>}</div><pre className="handbook-content">{item.markdown}</pre><div className="handbook-footer"><Icon name="book" size={16} /><span>由 {item.model} 生成并保存在服务端 · 来源会话 {item.sourceSessionIds.length} 个</span></div></article>;
}
