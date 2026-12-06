import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import type { ReviewItem } from '../lib/types';
import { formatDate } from '../lib/format';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

export function ReviewPage() {
  const navigate = useNavigate();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const review = useQuery({ queryKey: ['review'], queryFn: api.review.list });
  const complete = useMutation({
    mutationFn: ({ id, result }: { id: string; result: 'remembered' | 'again' }) => api.review.complete(id, result),
    onMutate: ({ id }) => setPendingId(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['review'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onSettled: () => setPendingId(null),
  });
  const startReview = useMutation({
    mutationFn: () => api.sessions.create({ mode: 'daily_mix', kind: 'review' }),
    onSuccess: ({ session }) => navigate(`/sessions/${session.id}`),
  });

  if (review.isLoading) return <LoadingState label="正在加载复习队列" />;
  if (review.isError || !review.data) return <ErrorState error={review.error} retry={() => void review.refetch()} />;
  const items = review.data.items;
  return <div className="page"><PageHeader eyebrow="SPACED REVIEW" title="复习队列" description="根据记忆结果安排下一次复测，而不是当场跟改就算稳定。" action={<button className="button button-primary" type="button" onClick={() => startReview.mutate()} disabled={startReview.isPending}><Icon name="mic" size={18} />{startReview.isPending ? '正在创建…' : '开始复测'}</button>} />{(complete.isError || startReview.isError) && <InlineNotice tone="error">{(complete.error ?? startReview.error) instanceof Error ? (complete.error ?? startReview.error as Error).message : '操作失败，请重试。'}</InlineNotice>}<InlineNotice tone="info">“记住”会按间隔推进；“再来”会缩短下次复习间隔。陌生场景首轮通过才会提升稳定度。</InlineNotice>{items.length === 0 ? <EmptyState title="复习队列已清空" description="当前没有待复习项目。完成训练后，需要巩固的内容会自动进入这里。" /> : <div className="review-list">{items.map((item) => <ReviewCard key={item.id} item={item} pending={pendingId === item.id} onComplete={(result) => complete.mutate({ id: item.id, result })} />)}</div>}</div>;
}

function ReviewCard({ item, pending, onComplete }: { item: ReviewItem; pending: boolean; onComplete: (result: 'remembered' | 'again') => void }) {
  const title = item.label || '复习项目';
  return <article className="card review-item"><div className="review-item-main"><div className="review-item-meta"><Badge tone={item.mastery === 'stable' ? 'success' : 'warning'}>{item.mastery === 'stable' ? '已稳定' : '待巩固'}</Badge>{item.kind && <Badge>{item.kind}</Badge>}<span><Icon name="clock" size={14} />{formatDate(item.dueDate, true)}</span></div><h2>{title}</h2><p>复习阶段 {item.stage + 1} · {item.itemType}</p>{item.lastResult && <small>上次结果：{item.lastResult === 'remembered' ? '记住' : '再来'}</small>}</div><div className="review-actions" aria-label={`${title} 的复习结果`}><button className="button" type="button" disabled={pending} onClick={() => onComplete('again')}>再来</button><button className="button button-primary" type="button" disabled={pending} onClick={() => onComplete('remembered')}><Icon name="check" size={18} />{pending ? '正在保存…' : '记住'}</button></div></article>;
}
