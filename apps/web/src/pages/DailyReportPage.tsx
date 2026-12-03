import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import type { DailyReport, QuestionType } from '../lib/types';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader, ProgressBar } from '../components/Ui';

const questionTypeLabels: Record<QuestionType, string> = {
  warmup: '快速热身', chunk_retest: '语块复测', grammar_drill: '语法专项', fluency_drill: '流利度专项',
  daily_conversation: '日常对话', workplace_dialogue: '职场交流', technical_interview: '技术面试',
};

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

export function DailyReportPage() {
  const [date, setDate] = useState(today);
  const report = useQuery<DailyReport>({
    queryKey: ['daily-report', date],
    queryFn: () => api.reports.daily(date),
  });
  if (report.isLoading) return <LoadingState label="正在汇总每日训练报告" />;
  if (report.isError || !report.data) return <ErrorState error={report.error} retry={() => void report.refetch()} title="无法读取每日报告" />;
  const data = report.data;
  const completion = data.questions.total ? Math.round((data.questions.completed / data.questions.total) * 100) : 0;
  return <div className="page">
    <PageHeader eyebrow="L3 · 每日训练报告" title="今日学习闭环" description="即时反馈负责练习，单题报告负责理解，每日报告负责巩固。" action={<input className="input date-input" type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value || today())} aria-label="选择报告日期" />} />
    <section className="card report-summary">
      <div className="report-stat"><span>训练会话</span><strong>{data.sessions.count}<small> 次</small></strong></div>
      <div className="report-stat"><span>训练时长</span><strong>{data.sessions.minutes}<small> 分钟</small></strong></div>
      <div className="report-stat"><span>完成题目</span><strong>{data.questions.completed}<small> / {data.questions.total}</small></strong></div>
      <div className="report-stat"><span>平均得分</span><strong>{data.averages.score ?? '—'}<small> / 100</small></strong></div>
    </section>
    <section className="card"><div className="section-heading"><div><span className="eyebrow">当日完成情况</span><h2>题目完成度</h2></div><Badge tone={completion >= 80 ? 'success' : 'warning'}>{completion}%</Badge></div><ProgressBar value={completion} label="当日题目完成度" /></section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">当日作答</span><h2>表现与参考答案</h2></div><Badge>{data.attempts.length} 次</Badge></div>
      {data.attempts.length === 0 ? <EmptyState title="这一天还没有完成作答" description="完成训练后，这里会汇总表现、错误与参考答案。" /> : <div className="daily-attempt-list">{data.attempts.map((attempt) => <div key={attempt.id} className="daily-attempt">
        <div className="daily-attempt-head"><div><Badge tone="info">{questionTypeLabels[attempt.questionType]}</Badge><strong>{attempt.question}</strong></div><span>{attempt.score === null ? '—' : Math.round(attempt.score)} 分</span></div>
        <div className="metric-chips">
          <span>词数 <strong>{attempt.wordCount}</strong></span>
          {attempt.contentCoverage && <span>内容覆盖 <strong>{attempt.contentCoverage.covered}/{attempt.contentCoverage.total}</strong></span>}
          {attempt.fluency && <span>语速 <strong>{Math.round(attempt.fluency.wpm)}</strong> wpm</span>}
          {attempt.completed !== null && <span>完成标准 <strong>{attempt.completed ? '达成' : '未达成'}</strong></span>}
        </div>
        {attempt.keyErrors.length > 0 && <ul className="plain-list">{attempt.keyErrors.map((error) => <li key={`${error.quote}-${error.correction}`}><span className={`severity-${error.severity}`}>{error.severity.toUpperCase()}</span> {error.quote} → {error.correction}</li>)}</ul>}
        {attempt.positives.length > 0 && <p className="muted">优秀表达：{attempt.positives.join('；')}</p>}
        {attempt.improvedAnswer && <p className="english-text">{attempt.improvedAnswer}</p>}
        <Link className="text-link" to={`/attempts/${attempt.id}/report`}>查看单题报告</Link>
      </div>)}</div>}
    </section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">个人错误库</span><h2>P0 / P1 优先级</h2></div></div>
      <div className="error-priority-grid">
        <div><h3>P0 · 高频复发</h3>{data.errors.p0.length ? <ul className="plain-list">{data.errors.p0.map((error) => <li key={error.id}><Badge tone="error">P0</Badge> {error.label}<small>{error.occurrences} 次</small></li>)}</ul> : <p className="muted">暂无 P0 错误。</p>}</div>
        <div><h3>P1 · 待巩固</h3>{data.errors.p1.length ? <ul className="plain-list">{data.errors.p1.map((error) => <li key={error.id}><Badge tone="warning">P1</Badge> {error.label}<small>{error.occurrences} 次</small></li>)}</ul> : <p className="muted">暂无 P1 错误。</p>}</div>
        <div><h3>已稳定</h3>{data.errors.mastered.length ? <ul className="plain-list">{data.errors.mastered.map((error) => <li key={error.id}><Badge tone="success">稳定</Badge> {error.label}</li>)}</ul> : <p className="muted">还没有稳定项。</p>}</div>
      </div>
    </section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">语块库</span><h2>核心语块与掌握度</h2></div><Badge>{data.chunks.length} 个</Badge></div>
      {data.chunks.length === 0 ? <p className="muted">完成作答后会自动沉淀语块。</p> : <div className="chunk-list">{data.chunks.map((chunk) => <div key={chunk.chunk} className="chunk-item"><span>{chunk.chunk}</span><Badge>Level {chunk.level}</Badge><small>主动使用 {chunk.uses} 次</small></div>)}</div>}
    </section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">间隔复习</span><h2>到期复习计划</h2></div><Badge>{data.review.length} 项</Badge></div>
      {data.review.length === 0 ? <p className="muted">今天没有到期复习项。</p> : <ul className="plain-list">{data.review.map((item) => <li key={item.id}>{item.label ?? item.itemType} <small>阶段 {item.stage + 1}</small></li>)}</ul>}
      <Link className="text-link" to="/review">进入复习</Link>
    </section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">下一日方案</span><h2>个性化训练建议</h2></div></div>
      <ul className="plain-list">{data.nextDayPlan.map((item) => <li key={item}>{item}</li>)}</ul>
    </section>
  </div>;
}
