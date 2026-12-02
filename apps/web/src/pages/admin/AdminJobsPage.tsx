import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { normalizeJobs } from './utils';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../../components/Ui';

export function AdminJobsPage() {
  const jobsQuery = useQuery({ queryKey: ['admin', 'jobs'], queryFn: api.admin.jobs, refetchInterval: 5_000 });
  if (jobsQuery.isLoading) return <LoadingState label="正在读取任务状态" />;
  if (jobsQuery.isError || !jobsQuery.data) return <ErrorState error={jobsQuery.error} retry={() => void jobsQuery.refetch()} />;
  const jobs = normalizeJobs(jobsQuery.data);
  return <div><PageHeader eyebrow="BACKGROUND JOBS" title="任务状态" description="每 5 秒刷新。排队、运行、完成与失败均来自 Worker/API 实际状态。" />{jobs.length === 0 ? <EmptyState title="当前没有任务" description="提交语音作答后，异步处理任务会显示在这里。" /> : <section className="card table-card"><div className="table-scroll"><table><caption className="sr-only">异步任务列表</caption><thead><tr><th scope="col">任务 ID</th><th scope="col">类型</th><th scope="col">状态</th><th scope="col">用户</th><th scope="col">作答</th><th scope="col">创建时间</th><th scope="col">错误</th></tr></thead><tbody>{jobs.map((job) => <tr key={job.id}><td><code>{job.id}</code></td><td>{job.type || job.kind || '—'}</td><td><Badge tone={job.status === 'failed' ? 'error' : job.status === 'done' || job.status === 'completed' ? 'success' : job.status === 'running' ? 'info' : 'warning'}>{job.status || '未知'}</Badge></td><td>{job.userId || job.payload?.userId || '—'}</td><td><code>{job.attemptId || job.payload?.attemptId || '—'}</code></td><td>{formatDate(job.createdAt, true)}</td><td className="job-error">{job.error || job.lastError || '—'}</td></tr>)}</tbody></table></div></section>}</div>;
}
