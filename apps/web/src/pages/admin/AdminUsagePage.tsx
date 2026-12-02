import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import { flattenMetrics, metricLabel } from './utils';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../../components/Ui';

export function AdminUsagePage() {
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: api.admin.overview });
  const metrics = useMemo(() => flattenMetrics(overview.data?.usage).filter((item) => item.path), [overview.data]);
  const capMetric = metrics.find((item) => /(^|\.)(globalMonthlyCapMinutes|globalCapMinutes)$/.test(item.path));
  const [cap, setCap] = useState('');
  useEffect(() => { if (typeof capMetric?.value === 'number') setCap(String(capMetric.value)); }, [capMetric]);
  const update = useMutation({
    mutationFn: () => api.admin.updateSettings(Number(cap)),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] }),
  });
  if (overview.isLoading) return <LoadingState label="正在加载额度与评估器用量" />;
  if (overview.isError || !overview.data) return <ErrorState error={overview.error} retry={() => void overview.refetch()} />;
  const actual = metrics.filter((item) => /azure|actual|real/i.test(item.path) && !/mock/i.test(item.path));
  const mock = metrics.filter((item) => /mock|simulation/i.test(item.path));
  const other = metrics.filter((item) => !actual.includes(item) && !mock.includes(item));
  const numericCap = Number(cap);
  return <div><PageHeader eyebrow="QUOTA & ASSESSOR" title="额度与评估器用量" description="Azure 真实用量与 Mock 模拟结果分开呈现，避免把流程验证计入真实服务用量。" /><div className="admin-two-column"><section className="card"><div className="section-heading"><h2>全局月度额度</h2><Badge>所有用户共享</Badge></div>{capMetric ? <><div className="field"><label htmlFor="global-cap">全局每月送评分钟数</label><input id="global-cap" type="number" min="0" step="1" value={cap} onChange={(event) => setCap(event.target.value)} /></div><p className="muted">个人额度与全局额度任一达到上限，服务端都应阻止新的送评。</p>{update.isError && <InlineNotice tone="error">{update.error instanceof Error ? update.error.message : '保存失败'}</InlineNotice>}{update.isSuccess && <InlineNotice tone="success">全局额度已保存。</InlineNotice>}<button className="button button-primary" type="button" disabled={!cap.trim() || !Number.isFinite(numericCap) || numericCap < 0 || update.isPending} onClick={() => update.mutate()}>{update.isPending ? '正在保存…' : '保存全局设置'}</button></> : <EmptyState title="未返回全局额度字段" description="请确认 overview.usage 中包含 globalMonthlyCapMinutes。" />}</section><section className="card"><div className="section-heading"><h2>数据边界</h2></div><p>“真实评估”只包含路径明确标记为 Azure、actual 或 real 的指标。</p><p>“Mock 模拟”单独汇总，不计入 Azure 实际用量。</p><p>应用估算与服务商账单不是同一概念，不在这里伪造对账结果。</p></section></div><UsageGroup title="Azure / 真实评估" tone="success" metrics={actual} empty="服务端未返回真实评估器用量。" /><UsageGroup title="Mock / 模拟评估" tone="warning" metrics={mock} empty="服务端未返回 Mock 用量。" /><UsageGroup title="应用与全局指标" tone="neutral" metrics={other} empty="暂无其他用量指标。" /></div>;
}

function UsageGroup({ title, metrics, empty, tone }: { title: string; metrics: ReturnType<typeof flattenMetrics>; empty: string; tone: 'success' | 'warning' | 'neutral' }) {
  return <section className="card usage-group"><div className="section-heading"><h2>{title}</h2><Badge tone={tone}>{metrics.length} 项</Badge></div>{metrics.length ? <div className="admin-metric-grid">{metrics.map((metric) => <div className="admin-metric" key={metric.path}><span>{metricLabel(metric.path)}</span><strong>{String(metric.value)}</strong><code>{metric.path}</code></div>)}</div> : <p className="muted empty-inline">{empty}</p>}</section>;
}
