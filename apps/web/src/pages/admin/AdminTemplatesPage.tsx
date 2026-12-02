import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import type { TemplateItem } from '../../lib/types';
import { formatDate } from '../../lib/format';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../../components/Ui';

export function AdminTemplatesPage() {
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: api.admin.overview });
  if (overview.isLoading) return <LoadingState label="正在加载反馈模板" />;
  if (overview.isError || !overview.data) return <ErrorState error={overview.error} retry={() => void overview.refetch()} />;
  return <div><PageHeader eyebrow="TEMPLATE MANAGEMENT" title="反馈模板" description="编辑服务端模板内容与启停状态。保存操作会进入审计日志。" />{overview.data.templates.length === 0 ? <EmptyState title="没有模板" description="服务端尚未配置可编辑模板。" /> : <div className="template-list">{overview.data.templates.map((template) => <TemplateEditor key={template.key} template={template} />)}</div>}</div>;
}

function TemplateEditor({ template }: { template: TemplateItem }) {
  const [content, setContent] = useState(template.content);
  const [active, setActive] = useState(template.active ?? true);
  useEffect(() => { setContent(template.content); setActive(template.active ?? true); }, [template]);
  const update = useMutation({
    mutationFn: () => api.admin.updateTemplate(template.key, content, active),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] }),
  });
  return <section className="card template-editor"><div className="section-heading"><div><span className="eyebrow"><code>{template.key}</code></span><h2>{template.title || template.name || template.key}</h2><p>更新于 {formatDate(template.updatedAt, true)}</p></div><Badge tone={active ? 'success' : 'neutral'}>{active ? '已启用' : '已停用'}</Badge></div><div className="field"><label htmlFor={`template-${template.key}`}>模板内容</label><textarea id={`template-${template.key}`} rows={10} value={content} onChange={(event) => setContent(event.target.value)} /></div><label className="checkbox-label"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /><span>启用此模板</span></label>{update.isError && <InlineNotice tone="error">{update.error instanceof Error ? update.error.message : '模板保存失败'}</InlineNotice>}{update.isSuccess && <InlineNotice tone="success">模板已保存。</InlineNotice>}<button className="button button-primary" type="button" disabled={!content.trim() || update.isPending} onClick={() => update.mutate()}>{update.isPending ? '正在保存…' : '保存模板'}</button></section>;
}
