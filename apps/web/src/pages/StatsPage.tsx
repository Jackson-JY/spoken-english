import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { StatsData } from '../lib/types';
import { formatNumber } from '../lib/format';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/Ui';

export function StatsPage() {
  const stats = useQuery<StatsData>({ queryKey: ['stats'], queryFn: api.stats });
  if (stats.isLoading) return <LoadingState label="正在汇总学习统计" />;
  if (stats.isError || !stats.data) return <ErrorState error={stats.error} retry={() => void stats.refetch()} />;
  const { summary, byDay, errors } = stats.data;
  return <div className="page"><PageHeader eyebrow="YOUR PROGRESS" title="学习统计" description="统计来自已保存的训练记录，样本不足时不外推结论。" /><section className="summary-grid"><div className="card metric-card"><span>训练时长</span><strong>{formatNumber(summary.minutes)}<small> 分钟</small></strong></div><div className="card metric-card"><span>训练会话</span><strong>{formatNumber(summary.sessions)}<small> 次</small></strong></div><div className="card metric-card"><span>作答次数</span><strong>{formatNumber(summary.attempts)}<small> 次</small></strong></div><div className="card metric-card"><span>平均得分</span><strong>{formatNumber(summary.averageScore)}<small> / 100</small></strong></div></section>{byDay.length === 0 ? <EmptyState title="还没有趋势数据" description="完成训练后，这里会展示每日训练分钟与得分变化。" /> : <div className="charts-grid"><section className="card chart-card"><div className="section-heading"><div><span className="eyebrow">每日得分</span><h2>得分趋势</h2></div><span className="chart-legend"><i />平均分</span></div><ScoreLineChart data={byDay} /></section><section className="card chart-card"><div className="section-heading"><div><span className="eyebrow">每日投入</span><h2>训练分钟</h2></div></div><MinutesBarChart data={byDay} /></section></div>}<section className="card distribution-card"><div className="section-heading"><div><span className="eyebrow">错误标签</span><h2>问题分布</h2></div><span className="muted">按归并数量</span></div>{errors.length === 0 ? <EmptyState title="暂无标签分布" description="产生纠错记录后，这里会按标签汇总。" /> : <div className="distribution-list">{errors.map((item) => { const max = Math.max(...errors.map((entry) => entry.count), 1); return <div className="distribution-row" key={item.tag}><span>{item.tag}</span><div className="distribution-track" role="img" aria-label={`${item.tag} ${item.count} 次`}><i style={{ width: `${Math.max(2, item.count / max * 100)}%` }} /></div><strong>{item.count}</strong></div>; })}</div>}</section></div>;
}

function ScoreLineChart({ data }: { data: StatsData['byDay'] }) {
  const id = useId();
  const width = Math.max(360, data.length * 76);
  const height = 230;
  const left = 38, right = 18, top = 28, bottom = 44;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const points = data.map((item, index) => ({ ...item, x: left + (data.length === 1 ? plotWidth / 2 : index / (data.length - 1) * plotWidth), y: top + (1 - Math.min(100, Math.max(0, item.score)) / 100) * plotHeight }));
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  return <div className="svg-chart-scroll"><svg className="svg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-title ${id}-desc`} style={{ minWidth: width }}><title id={`${id}-title`}>每日平均得分折线图</title><desc id={`${id}-desc`}>{data.map((item) => `${item.date} ${item.score} 分`).join('，')}</desc>{[0, 25, 50, 75, 100].map((tick) => { const y = top + (1 - tick / 100) * plotHeight; return <g key={tick}><line x1={left} x2={width - right} y1={y} y2={y} className="chart-grid-line"/><text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis-label">{tick}</text></g>; })}<path d={path} className="chart-line" />{points.map((point) => <g key={point.date}><circle cx={point.x} cy={point.y} r="5" className="chart-point"><title>{point.date}：{point.score} 分</title></circle><text x={point.x} y={point.y - 12} textAnchor="middle" className="chart-value-label">{point.score}</text><text x={point.x} y={height - 16} textAnchor="middle" className="chart-axis-label">{point.date.slice(5) || point.date}</text></g>)}</svg></div>;
}

function MinutesBarChart({ data }: { data: StatsData['byDay'] }) {
  const id = useId();
  const width = Math.max(360, data.length * 76), height = 230;
  const left = 38, right = 18, top = 28, bottom = 44;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const max = Math.max(...data.map((item) => item.minutes), 1);
  const slot = plotWidth / data.length;
  return <div className="svg-chart-scroll"><svg className="svg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-title ${id}-desc`} style={{ minWidth: width }}><title id={`${id}-title`}>每日训练分钟柱状图</title><desc id={`${id}-desc`}>{data.map((item) => `${item.date} ${item.minutes} 分钟`).join('，')}</desc>{[0, 0.5, 1].map((ratio) => { const y = top + (1 - ratio) * plotHeight; return <g key={ratio}><line x1={left} x2={width - right} y1={y} y2={y} className="chart-grid-line"/><text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis-label">{Math.round(max * ratio)}</text></g>; })}{data.map((item, index) => { const barHeight = item.minutes / max * plotHeight; const x = left + index * slot + slot * 0.22; return <g key={item.date}><rect x={x} y={top + plotHeight - barHeight} width={slot * 0.56} height={Math.max(0, barHeight)} rx="5" className="chart-bar"><title>{item.date}：{item.minutes} 分钟</title></rect><text x={x + slot * 0.28} y={top + plotHeight - barHeight - 8} textAnchor="middle" className="chart-value-label">{item.minutes}</text><text x={x + slot * 0.28} y={height - 16} textAnchor="middle" className="chart-axis-label">{item.date.slice(5) || item.date}</text></g>; })}</svg></div>;
}
