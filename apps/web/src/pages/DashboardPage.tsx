import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../lib/api';
import type { SessionKind, TrainingMode } from '../lib/types';
import { clampPercent, displayName, formatNumber } from '../lib/format';
import { Icon, type IconName } from '../components/Icon';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, ProgressBar } from '../components/Ui';

const modes: Array<{ mode: TrainingMode; title: string; description: string; icon: IconName }> = [
  { mode: 'daily_mix', title: '今日综合', description: '按当前目标混合练习', icon: 'home' },
  { mode: 'conversation', title: '日常对话', description: '在真实场景中清楚回应', icon: 'review' },
  { mode: 'interview', title: '技术面试', description: '讲清根因、行动与结果', icon: 'users' },
  { mode: 'shadowing', title: '发音跟读', description: '参考文本与逐词反馈', icon: 'mic' },
];

export function DashboardPage() {
  const navigate = useNavigate();
  const [pendingMode, setPendingMode] = useState<string | null>(null);
  const [questionCount, setQuestionCount] = useState(8);
  const [plannedMinutes, setPlannedMinutes] = useState(30);
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard });
  const start = useMutation({
    mutationFn: ({ mode, kind }: { mode: TrainingMode; kind: SessionKind }) =>
      api.sessions.create({ mode, kind, ...(kind === 'training' ? { total: questionCount, plannedMinutes } : {}) }),
    onMutate: ({ mode, kind }) => setPendingMode(`${mode}-${kind}`),
    onSuccess: ({ session }) => navigate(`/sessions/${session.id}`),
    onSettled: () => setPendingMode(null),
  });

  if (dashboard.isLoading) return <LoadingState label="正在准备今日训练" />;
  if (dashboard.isError || !dashboard.data) return <ErrorState error={dashboard.error} retry={() => void dashboard.refetch()} />;
  const { user, quota, today, dueReviews, chunks, latestSession, nextDayNo } = dashboard.data;
  const canContinue = latestSession && latestSession.currentQuestion && !['completed', 'complete', 'finished'].includes(latestSession.status);
  const startSession = (mode: TrainingMode, kind: SessionKind = 'training') => {
    if (!start.isPending) start.mutate({ mode, kind });
  };

  return (
    <div className="page dashboard-page">
      <div className="dashboard-greeting"><div><span className="eyebrow">{new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date())}</span><h1>你好，{displayName(user)}</h1><p>今天也从一次真实表达开始。</p></div><Badge tone="success">Day {nextDayNo ?? 1}</Badge></div>
      {start.isError && <InlineNotice tone="error">{start.error instanceof Error ? start.error.message : '无法创建训练，请重试。'}</InlineNotice>}

      <section className="hero-card">
        <div className="hero-top"><div><span className="eyebrow">TODAY · 今日进度</span><h2>{today.minutes > 0 ? `已专注 ${today.minutes} 分钟` : '开启今天第一段练习'}</h2><p>一次一题，首答不看提示，每题最多三轮。</p></div><span className="hero-symbol"><Icon name="mic" size={28} /></span></div>
        <div className="hero-metrics"><span><strong>{today.minutes}</strong> 分钟</span><span><strong>{today.sessions}</strong> 个会话</span><span><strong>{dueReviews}</strong> 项复习到期</span></div>
        <div className="plan-config">
          <label>题量<select value={questionCount} onChange={(event) => setQuestionCount(Number(event.target.value))} aria-label="本次训练题量">{[4, 6, 8, 12].map((count) => <option key={count} value={count}>{count} 题</option>)}</select></label>
          <label>时长<select value={plannedMinutes} onChange={(event) => setPlannedMinutes(Number(event.target.value))} aria-label="计划训练时长">{[15, 30, 45, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes} 分钟</option>)}</select></label>
          <small>默认混合日常、职场与技术面试题型</small>
        </div>
        {canContinue ? <Link className="button hero-button" to={`/sessions/${latestSession.id}`}>继续 Day {latestSession.dayNo || '—'} 未完成训练<Icon name="arrow" /></Link> : <button className="button hero-button" type="button" onClick={() => startSession('daily_mix')} disabled={start.isPending}>{pendingMode === 'daily_mix-training' ? '正在创建…' : `开始 Day ${nextDayNo ?? 1} 训练`}<Icon name="arrow" /></button>}
      </section>

      <div className="dashboard-grid">
        <section className="card quota-card"><div className="section-heading"><div><span className="eyebrow">本月额度</span><h2>个人与全局用量</h2></div><Icon name="stats" /></div><div className="quota-item"><div><span>个人送评</span><strong>{formatNumber(quota.usedMinutes)} / {formatNumber(quota.monthlyCapMinutes)} 分钟</strong></div><ProgressBar value={clampPercent(quota.usedMinutes, quota.monthlyCapMinutes)} label="个人本月额度使用率" /><small>剩余 {formatNumber(Math.max(0, quota.monthlyCapMinutes - quota.usedMinutes))} 分钟</small></div><div className="quota-item"><div><span>全局送评</span><strong>{formatNumber(quota.globalUsedMinutes)} / {formatNumber(quota.globalCapMinutes)} 分钟</strong></div><ProgressBar value={clampPercent(quota.globalUsedMinutes, quota.globalCapMinutes)} label="全局本月额度使用率" /><small>任一额度用尽后，服务端会停止新的送评。</small></div></section>
        <section className="card review-callout"><div className="section-heading"><div><span className="eyebrow">间隔复习</span><h2>让掌握经得起换场景</h2></div><span className="large-count">{dueReviews}</span></div><p>{dueReviews > 0 ? '已有项目到达复习时间，完成记住或再来反馈。' : '当前没有到期项目，新的错误会按计划进入队列。'}</p><Link className="button button-block" to="/review">查看复习队列<Icon name="arrow" /></Link><Link className="text-link centered-link" to="/errors">打开错误库</Link></section>
        <section className="card review-callout"><div className="section-heading"><div><span className="eyebrow">核心语块</span><h2>把好表达练成自己的</h2></div><span className="large-count">{chunks?.count ?? 0}</span></div><p>{chunks?.count ? '反馈中值得复用的中英表达已保存，随时可以快速复习。' : '完成一次作答后，反馈里的核心语块会自动积累到这里。'}</p><Link className="button button-block" to="/chunks">复习核心语块<Icon name="arrow" /></Link></section>
      </div>

      <section className="training-modes"><div className="section-heading"><div><span className="eyebrow">选择模式</span><h2>今天想练什么？</h2></div></div><div className="mode-grid">{modes.map((item) => <button key={item.mode} className="mode-card" type="button" onClick={() => startSession(item.mode)} disabled={start.isPending}><span className="mode-icon"><Icon name={item.icon} /></span><span><strong>{item.title}</strong><small>{item.description}</small></span><Icon name="arrow" size={18} /><span className="sr-only">{pendingMode === `${item.mode}-training` ? '正在创建' : ''}</span></button>)}</div></section>

      <section className="diagnostic-banner"><div><Badge tone="info">固定题组 · 约 10 分钟</Badge><h2>基线诊断</h2><p>通过固定问题记录当前起点。诊断不提供提示，结果用于后续训练目标。</p></div><button className="button" type="button" onClick={() => startSession('daily_mix', 'diagnostic')} disabled={start.isPending}>{pendingMode === 'daily_mix-diagnostic' ? '正在创建…' : '开始基线诊断'}<Icon name="arrow" /></button></section>

      {!canContinue && today.sessions === 0 && <EmptyState title="准备好就开口" description="选择上方任一模式即可创建真实训练会话；系统不会用演示结果替代评测。" />}
    </div>
  );
}
