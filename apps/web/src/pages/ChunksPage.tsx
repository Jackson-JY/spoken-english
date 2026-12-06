import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

const CHUNK_LEVEL_LABELS: Record<number, string> = {
  1: 'A1', 2: 'A2', 3: 'B1', 4: 'B2', 5: 'C1', 6: 'C2',
};

export function ChunksPage() {
  const chunksQuery = useQuery({ queryKey: ['chunks'], queryFn: api.chunks });
  const items = chunksQuery.data?.items ?? [];
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setIndex(0);
    setRevealed(false);
  }, [items.length]);

  if (chunksQuery.isLoading) return <LoadingState label="正在加载核心语块" />;
  if (chunksQuery.isError) return <ErrorState error={chunksQuery.error} retry={() => void chunksQuery.refetch()} />;

  const current = items[index];
  return (
    <div className="page">
      <PageHeader eyebrow="CORE CHUNKS" title="核心语块复习" description="把回答中值得复用的表达按中英对照积累。先看英文回想意思，再翻看中文。" />
      {items.length === 0 || !current
        ? <EmptyState title="还没有积累语块" description="完成一轮口语作答后，反馈中的核心语块会自动保存到这里。" action={<Link className="button button-primary" to="/">开始今日训练</Link>} />
        : <>
          <section className="card chunk-review-card">
            <div className="section-heading"><div><span className="eyebrow">快速复习</span><h2>{index + 1} / {items.length}</h2></div><Badge tone="info">第 {current.level} 级 · {CHUNK_LEVEL_LABELS[current.level] ?? '—'}</Badge></div>
            <p className="chunk-review-en">{current.chunk}</p>
            {revealed
              ? <p className="chunk-review-zh">{current.meaningZh ?? '暂无中文释义'}</p>
              : <p className="muted">先在心里回想它的中文意思，再点击「显示中文」。</p>}
            <div className="button-row">
              <button className="button" type="button" onClick={() => setRevealed((value) => !value)}>{revealed ? '隐藏中文' : '显示中文'}</button>
              <button className="button button-primary" type="button" onClick={() => { setIndex((value) => (value + 1) % items.length); setRevealed(false); }}>下一个<Icon name="arrow" /></button>
            </div>
          </section>
          <section className="card">
            <div className="section-heading"><div><span className="eyebrow">全部语块</span><h2>按掌握等级排序</h2></div><Badge>{items.length} 条</Badge></div>
            <div className="chunk-list">{items.map((item) => <div key={`${item.chunk}-${item.firstSeen}`} className="chunk-item"><div className="chunk-pair"><span className="chunk-en">{item.chunk}</span><span className="chunk-zh">{item.meaningZh ?? '暂无中文释义'}</span></div><div className="chunk-meta"><Badge tone={item.level >= 4 ? 'success' : item.level >= 3 ? 'info' : 'neutral'}>第 {item.level} 级 · {CHUNK_LEVEL_LABELS[item.level] ?? '—'}</Badge><small>主动使用 {item.uses} 次</small></div></div>)}</div>
          </section>
        </>}
    </div>
  );
}
