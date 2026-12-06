import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAttempt } from '../lib/useAttempt';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import type { Attempt, Correction, L1Feedback, SessionView } from '../lib/types';
import { formatDuration } from '../lib/audio';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

const stageNames: Record<string, string> = {
  queued: '排队等待', uploaded: '录音已上传', transcode: '音频转码', transcoding: '音频转码', transcribe: '语音识别', transcribing: '语音识别', assess: '发音与流利度评估', assessing: '发音与流利度评估', coach: '生成教练反馈', coaching: '生成教练反馈', done: '评测完成', failed: '处理失败',
};

export function AttemptPage() {
  const { attemptId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('sessionId') ?? '';
  const navigate = useNavigate();
  const attemptQuery = useAttempt(attemptId);
  const attempt = attemptQuery.data;
  const sessionQuery = useQuery({
    queryKey: ['sessions', sessionId],
    queryFn: () => api.sessions.get(sessionId).then((result) => result.session),
    enabled: Boolean(sessionId),
  });
  useEffect(() => {
    if (sessionId && attempt && attempt.status !== 'queued' && attempt.status !== 'running') {
      void queryClient.invalidateQueries({ queryKey: ['sessions', sessionId] });
    }
  }, [attempt?.status, sessionId]);
  const action = useMutation({
    mutationFn: (type: 'retry' | 'next') => api.sessions.action(sessionId, type),
    onSuccess: ({ session }) => {
      queryClient.setQueryData(['sessions', sessionId], session);
      navigate(`/sessions/${session.id}`);
    },
  });

  if (attemptQuery.isLoading) return <LoadingState label="正在获取提交状态" />;
  if (attemptQuery.isError || !attempt) return <ErrorState error={attemptQuery.error} retry={() => void attemptQuery.refetch()} title="无法读取这次作答" />;

  return (
    <div className="page attempt-page narrow-page">
      <PageHeader back={() => sessionId ? navigate(`/sessions/${sessionId}`) : navigate('/')} eyebrow="语音训练闭环" title={attempt.status === 'done' ? '本轮反馈' : attempt.status === 'queued' || attempt.status === 'running' ? '正在处理作答' : '评测未完成'} description={attempt.status === 'queued' || attempt.status === 'running' ? '实时事件与每 2 秒轮询同时保障状态更新，可以留在本页等待。' : `作答编号 ${attempt.id}`} />
      <ProviderLabels attempt={attempt} />
      {attempt.status === 'queued' || attempt.status === 'running' ? <ProcessingView attempt={attempt} /> : attempt.status !== 'done' ? <FailedView attempt={attempt} session={sessionQuery.data} sessionId={sessionId} pending={action.isPending} onAction={(type) => action.mutate(type)} /> : <FeedbackView attempt={attempt} session={sessionQuery.data} sessionId={sessionId} actionPending={action.isPending} actionError={action.error} onAction={(type) => action.mutate(type)} />}
    </div>
  );
}

function ProviderLabels({ attempt }: { attempt: Attempt }) {
  const coach = attempt.coach;
  if (attempt.provider !== 'mock' && coach?.provider !== 'template') return null;
  const coachNotice = coach?.provider !== 'template' ? null
    : coach.fallbackReason === 'not_configured'
      ? { tone: 'warning' as const, title: '文本教练未配置', message: '当前环境未配置智能文本教练，本页使用固定模板反馈。' }
      : coach.fallbackReason === 'request_failed'
        ? { tone: 'warning' as const, title: '智能反馈已降级', message: '本次文本教练调用失败或超时，已使用固定模板反馈，不影响继续训练。' }
        : coach.fallback
          ? { tone: 'info' as const, title: '模板反馈', message: '本次智能文本教练不可用，已使用固定模板反馈。' }
          : { tone: 'info' as const, title: '模板反馈', message: '当前环境使用固定模板教练，未调用智能文本模型。' };
  return <div className="provider-notices">{attempt.provider === 'mock' && <InlineNotice tone="warning"><strong>模拟结果，非 Azure 评分</strong><span>当前评估器为 mock，分数仅供流程验证，不计入 Azure 用量。</span></InlineNotice>}{coachNotice && <InlineNotice tone={coachNotice.tone}><strong>{coachNotice.title}</strong><span>{coachNotice.message}</span></InlineNotice>}</div>;
}

function ProcessingView({ attempt }: { attempt: Attempt }) {
  const currentStage = attempt.status;
  const steps = [
    { id: 'uploaded', title: '提交已接收', description: '服务端已接受本次作答，幂等键防止重复提交。' },
    { id: 'transcode', title: '音频转码与识别', description: '语音将转换为评测所需格式并生成原始转写。' },
    { id: 'assess', title: '发音与流利度评估', description: '分析发音、语速、停顿与完整度。' },
    { id: 'coach', title: '生成内容反馈', description: '整理纠错建议与下一轮练习重点。' },
  ];
  const stageOrder = ['queued', 'uploaded', 'transcode', 'transcoding', 'transcribe', 'transcribing', 'assess', 'assessing', 'coach', 'coaching'];
  const currentIndex = Math.max(0, stageOrder.indexOf(currentStage));
  const rank = currentStage === 'queued' ? 0 : 1;
  return <><section className="card processing-card"><div className="processing-heading"><span className="spinner" /><div><Badge tone="info">{attempt.status === 'queued' ? '排队中' : '处理中'}</Badge><h2>{stageNames[currentStage] ?? '正在处理'}</h2></div></div><div className="processing-steps">{steps.map((step, index) => <div key={step.id} className={`processing-step ${index < rank ? 'done' : index === rank ? 'current' : ''}`}><span className="step-dot">{index < rank ? <Icon name="check" size={14} /> : index + 1}</span><div><strong>{step.title}</strong><p>{step.description}</p></div></div>)}</div><small>阶段编号 {currentIndex + 1} · 即使实时事件断开，轮询仍会继续。</small></section>{attempt.rawTranscript && <section className="card"><div className="section-heading"><h2>原始转写已就绪</h2><Badge>可先看</Badge></div><p className="transcript-text">{attempt.rawTranscript}</p></section>}</>;
}

function FailedView({ attempt, session, sessionId, pending, onAction }: { attempt: Attempt; session?: SessionView; sessionId: string; pending: boolean; onAction: (type: 'retry' | 'next') => void }) {
  const canRetry = session?.currentQuestion?.primaryAction === 'retry' && session.currentQuestion.round < session.currentQuestion.maxRounds;
  return <section className="card failure-card"><ErrorState error={attempt.errorMessage || (attempt.status === 'quota_blocked' ? '本月送评额度已用尽，录音已保留，但未调用 Azure。' : '云端处理失败。原始录音和已有转写仍会保留。')} title="这次评测没有完成" /><div className="button-row">{sessionId && canRetry ? <button className="button button-primary" type="button" onClick={() => onAction('retry')} disabled={pending}>{pending ? '正在准备…' : '重试本题'}</button> : sessionId ? <Link className="button button-primary" to={`/sessions/${sessionId}`}>返回本题重试</Link> : <Link className="button button-primary" to="/">返回今日</Link>}<button className="button" type="button" onClick={() => window.location.reload()}>重新获取状态</button></div></section>;
}

function FeedbackView({ attempt, session, sessionId, actionPending, actionError, onAction }: {
  attempt: Attempt;
  session?: SessionView;
  sessionId: string;
  actionPending: boolean;
  actionError: unknown;
  onAction: (type: 'retry' | 'next') => void;
}) {
  const question = session?.currentQuestion;
  const action = question?.primaryAction;
  const canRetry = action === 'retry' && question && question.round < question.maxRounds;
  const primaryAction = canRetry ? 'retry' : action === 'next' ? 'next' : null;
  return <>
    <ScoreCard attempt={attempt} />
    {attempt.feedback
      ? <L1FeedbackCard feedback={attempt.feedback} attemptId={attempt.id} sessionId={sessionId} />
      : attempt.coach && <section className="card feedback-card"><div className="section-heading"><h2>教练总结</h2>{attempt.coach.provider === 'template' && <Badge tone="info">模板反馈</Badge>}</div><p>{attempt.coach.ack}</p>{attempt.coach.role_reply_en && <p className="english-text">{attempt.coach.role_reply_en}</p>}</section>}
    <PlaybackAndTranscript attempt={attempt} />
    {!attempt.feedback && attempt.coach && <section className="card corrections-card"><div className="section-heading"><h2>优先改正这些表达</h2><Badge>{attempt.coach.errors.length} 条</Badge></div>{attempt.coach.errors.length ? <div className="correction-list">{attempt.coach.errors.map((correction, index) => <CorrectionRow key={`${correction.quote}-${index}`} correction={correction} index={index} />)}</div> : <EmptyState title="本轮没有纠错项" description="保留当前表达，继续在新题目中练习。" />}{attempt.coach.improved_answer_en && <div className="improved-answer"><Badge tone="success">保留你的原意</Badge><p>{attempt.coach.improved_answer_en}</p></div>}</section>}
    {actionError && <InlineNotice tone="error">{actionError instanceof Error ? actionError.message : '无法进入下一轮，请重试。'}</InlineNotice>}
    <section className="round-action-card"><p>{question ? `第 ${question.round} / ${question.maxRounds} 轮 · 每轮一个主动作` : '本轮结果已保存'}</p>{primaryAction ? <button className="button button-primary button-block" type="button" onClick={() => onAction(primaryAction)} disabled={actionPending}>{actionPending ? '正在更新会话…' : primaryAction === 'retry' ? '重说本题' : '下一题'}<Icon name="arrow" /></button> : sessionId ? <Link className="button button-primary button-block" to={`/sessions/${sessionId}`}>返回训练<Icon name="arrow" /></Link> : <Link className="button button-primary button-block" to="/">返回今日<Icon name="arrow" /></Link>}</section>
  </>;
}

const levelLabels: Record<string, string> = {
  strong: '稳定', on_track: '基本达成', needs_work: '需加强', not_assessed: '未评估',
};

function L1FeedbackCard({ feedback, attemptId, sessionId }: { feedback: L1Feedback; attemptId: string; sessionId: string }) {
  const reportLink = `/attempts/${attemptId}/report${sessionId ? `?sessionId=${sessionId}` : ''}`;
  return <>
    <section className="card feedback-card">
      <div className="section-heading"><div><span className="eyebrow">01 · 整体评价</span><h2>本轮反馈</h2></div><Badge tone={feedback.next.action === 'retry' ? 'warning' : 'success'}>{feedback.next.action === 'retry' ? '继续本题' : '可以推进'}</Badge></div>
      <p className="english-text">{feedback.overall_en}</p>
      <p>{feedback.overall_zh}</p>
    </section>
    {feedback.dimensions.length > 0 && <section className="card">
      <div className="section-heading"><span className="eyebrow">02 · 维度表现</span></div>
      <div className="dimension-grid">{feedback.dimensions.map((item) => <div key={item.dimension} className={`dimension-item level-${item.level}`}><div><strong>{dimensionLabels[item.dimension] ?? item.dimension}</strong><Badge tone={item.level === 'needs_work' ? 'warning' : item.level === 'strong' ? 'success' : 'info'}>{levelLabels[item.level]}</Badge></div><p>{item.note_zh}</p>{typeof item.score === 'number' && <small>{Math.round(item.score)} 分</small>}</div>)}</div>
    </section>}
    {feedback.positives.length > 0 && <section className="card"><div className="section-heading"><span className="eyebrow">03 · 优秀表达</span></div><ul className="plain-list">{feedback.positives.map((item) => <li key={item}>{item}</li>)}</ul></section>}
    {feedback.key_errors.length > 0 && <section className="card corrections-card"><div className="section-heading"><div><span className="eyebrow">04 · 重点纠正</span><h2>优先改正 1–2 个问题</h2></div><Badge>{feedback.key_errors.length} 条</Badge></div><div className="correction-list">{feedback.key_errors.map((correction, index) => <CorrectionRow key={`${correction.quote}-${index}`} correction={correction} index={index} />)}</div>{feedback.rule_explanation_zh && <div className="rule-note"><strong>05 · 规则说明</strong><p>{feedback.rule_explanation_zh}</p></div>}</section>}
    {feedback.improved_answer_en && <section className="card"><div className="section-heading"><div><span className="eyebrow">06 · 自然参考</span><h2>保留你的原意</h2></div><Badge tone="success">参考答案</Badge></div><p className="english-text">{feedback.improved_answer_en}</p></section>}
    {feedback.chunks.length > 0 && <section className="card"><div className="section-heading"><span className="eyebrow">07 · 核心语块</span></div><div className="chunk-list">{feedback.chunks.map((chunk) => <div key={chunk.chunk} className="chunk-item"><span>{chunk.chunk}</span><Badge tone={chunk.used ? 'success' : 'neutral'}>{chunk.used ? `Level ${chunk.level}` : '待练习'}</Badge>{chunk.note_zh && <small>{chunk.note_zh}</small>}</div>)}</div></section>}
    {feedback.fluency_tip_zh && <section className="card"><div className="section-heading"><span className="eyebrow">08 · 流利度建议</span></div><p>{feedback.fluency_tip_zh}</p></section>}
    {feedback.technical_notes.length > 0 && <section className="card"><div className="section-heading"><span className="eyebrow">09 · 专业内容补充</span></div><div className="technical-list">{feedback.technical_notes.map((note) => <div key={note.label_zh}><strong>{note.label_zh}</strong><p>{note.note_zh}</p></div>)}</div></section>}
    <section className="card next-step-card">
      <div className="section-heading"><div><span className="eyebrow">10 · 后续训练</span><h2>{feedback.next.label_zh}</h2></div><Link className="text-link" to={reportLink}>查看单题报告<Icon name="arrow" size={16} /></Link></div>
      <p className="muted">第 {feedback.next.round} / {feedback.next.max_rounds} 轮 · 后台已保存结构化分析，报告页可查看多轮对比。</p>
    </section>
  </>;
}

const dimensionLabels: Record<string, string> = {
  content: '内容完整性', grammar: '语法准确性', vocabulary: '词汇与搭配', fluency: '流利度',
  pronunciation: '发音', chunks: '语块掌握', communication: '沟通能力', technical: '技术准确性',
};

function ScoreCard({ attempt }: { attempt: Attempt }) {
  const scores = attempt.scores;
  if (!scores) return <InlineNotice tone="info">本轮暂未返回分项分数，请查看文字反馈。</InlineNotice>;
  const metrics = [{ label: '发音', value: scores.accuracy }, { label: '流利度', value: scores.fluency }, { label: '内容完整度', value: scores.completeness }, { label: '韵律', value: scores.prosody }].filter((metric) => typeof metric.value === 'number');
  return <section className="card score-card"><div className="overall-score"><span>整体得分</span><strong>{typeof scores.overall === 'number' ? Math.round(scores.overall) : '—'}</strong><small>满分 100</small></div><div className="score-details">{metrics.map((metric) => <div key={metric.label}><span>{metric.label}</span><strong>{Math.round(metric.value ?? 0)}</strong></div>)}{attempt.fluency && <div className="fluency-facts"><span>语速 <strong>{attempt.fluency.wpm}</strong> wpm</span><span>有效语速 <strong>{attempt.fluency.articulationWpm}</strong> wpm</span><span>停顿 <strong>{attempt.fluency.pauseCount}</strong> 次</span><span>最长停顿 <strong>{attempt.fluency.longestPauseMs}</strong> ms</span><span>填充词 <strong>{attempt.fluency.fillerCount}</strong> 个</span></div>}</div></section>;
}

function CorrectionRow({ correction, index }: { correction: Correction; index: number }) {
  return <div className="correction-item"><span className="correction-number">{String(index + 1).padStart(2, '0')}</span><div><Badge>{correction.type}</Badge><p className="original-text">{correction.quote}</p><p className="corrected-text">{correction.correction}</p><p className="muted">{correction.why_zh}</p><small>证据来源：{correction.evidence === 'audio' ? '音频评测' : correction.evidence === 'text' ? '转写文本' : '未验证'}</small></div></div>;
}

function PlaybackAndTranscript({ attempt }: { attempt: Attempt }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [transcript, setTranscript] = useState(attempt.revisedTranscript ?? attempt.rawTranscript ?? '');
  const [suspected, setSuspected] = useState(Boolean(attempt.suspectedMisjudgement));
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setTranscript(attempt.revisedTranscript ?? attempt.rawTranscript ?? '');
    setSuspected(Boolean(attempt.suspectedMisjudgement));
  }, [attempt.id, attempt.rawTranscript, attempt.revisedTranscript, attempt.suspectedMisjudgement]);
  const revise = useMutation({
    mutationFn: () => api.attempts.revise(attempt.id, transcript, suspected),
    onSuccess: ({ attempt: updated }) => {
      queryClient.setQueryData(['attempts', attempt.id], updated);
      setSaved(true);
    },
  });
  const seek = (startMs: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = startMs / 1000;
    void audio.play().catch(() => undefined);
  };
  return <>
    {(attempt.audioUrl || attempt.words?.length) && <section className="card playback-card"><div className="section-heading"><div><span className="eyebrow">回听定位</span><h2>原音频与词级时间戳</h2></div>{typeof attempt.audioMs === 'number' && <Badge><Icon name="clock" size={14} />{formatDuration(attempt.audioMs)}</Badge>}</div>{attempt.audioUrl ? <audio ref={audioRef} className="audio-player" src={attempt.audioUrl} controls preload="none">你的浏览器不支持音频播放。</audio> : <InlineNotice tone="info">当前作答没有可回听音频。</InlineNotice>}{attempt.words?.length ? <div className="word-list" aria-label="点击单词跳转音频">{attempt.words.map((word, index) => <button type="button" key={`${word.w}-${word.startMs}-${index}`} className={`word-button ${word.errorType && word.errorType !== 'None' ? 'has-error' : ''}`} onClick={() => seek(word.startMs)} disabled={!attempt.audioUrl} title={`${formatDuration(word.startMs)}${word.errorType ? ` · ${word.errorType}` : ''}${typeof word.accuracy === 'number' ? ` · 准确度 ${word.accuracy}` : ''}`}>{word.w}{typeof word.accuracy === 'number' && <small>{Math.round(word.accuracy)}</small>}</button>)}</div> : <p className="muted">本次结果未提供词级时间戳。</p>}</section>}
    <section className="card transcript-edit-card"><div className="section-heading"><div><span className="eyebrow">原始 / 订正转写</span><h2>核对系统识别内容</h2></div><Icon name="edit" /></div>{attempt.rawTranscript ? <details className="raw-transcript"><summary>查看原始转写</summary><p>{attempt.rawTranscript}</p></details> : <p className="muted">服务端未返回原始转写，可手动补充订正文本。</p>}<div className="field"><label htmlFor="revised-transcript">订正后的转写</label><textarea id="revised-transcript" rows={5} value={transcript} onChange={(event) => { setTranscript(event.target.value); setSaved(false); }} placeholder="系统听错时在这里修改；不会重新计算发音分。" /></div><label className="checkbox-label"><input type="checkbox" checked={suspected} onChange={(event) => { setSuspected(event.target.checked); setSaved(false); }} /><span>标记为疑似误判</span></label><p className="form-hint">疑似误判用于人工核查，不会自动删除原始评测证据。</p>{revise.isError && <InlineNotice tone="error">{revise.error instanceof Error ? revise.error.message : '保存失败，请重试。'}</InlineNotice>}{saved && !revise.isPending && <InlineNotice tone="success">转写订正已保存。</InlineNotice>}<button className="button button-primary" type="button" onClick={() => { setSaved(false); revise.mutate(); }} disabled={revise.isPending || !transcript.trim()}>{revise.isPending ? '正在保存…' : '保存订正'}</button></section>
  </>;
}
