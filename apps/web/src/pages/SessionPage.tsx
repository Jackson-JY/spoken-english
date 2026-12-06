import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import type { SessionQuestion, SessionView } from '../lib/types';
import { createAttemptId, formatDuration } from '../lib/audio';
import { useRecorder } from '../lib/useRecorder';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader, ProgressBar } from '../components/Ui';
import { Icon } from '../components/Icon';

const modeNames = { daily_mix: '今日综合', conversation: '日常对话', interview: '技术面试', shadowing: '发音跟读' };
const kindNames = { training: '训练', diagnostic: '基线诊断', review: '复习复测' };
const difficultyLabels: Record<string, string> = { easy: '简单', medium: '中等', hard: '困难' };
const tagLabelsZh: Record<string, string> = {
  past_tense: '过去时', future_forms: '将来时', grammar: '语法', fluency: '流利度',
  comparison: '对比表达', structure: '篇章结构', interaction: '互动沟通',
  collocation: '词语搭配', question_forms: '提问句式', opinion: '观点表达',
  technical_expression: '技术表达', word_choice: '用词', vocabulary: '词汇',
  pronunciation: '发音', completeness: '完整度', chunks: '语块', content: '内容',
  communication: '沟通',
};
const errorKindLabelsZh: Record<string, string> = {
  tense: '时态', structure: '句子结构', part_of_speech: '词性',
  collocation: '词语搭配', word_choice: '用词选择', pronunciation: '发音',
};
function tagLabelZh(tag: string): string {
  return tagLabelsZh[tag] ?? errorKindLabelsZh[tag] ?? tag;
}
function targetLabelZh(target: string): string {
  const prefix = target.split(':')[0] ?? '';
  return errorKindLabelsZh[prefix] ?? tagLabelsZh[prefix] ?? target;
}

export function SessionPage() {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const sessionQuery = useQuery({
    queryKey: ['sessions', sessionId],
    queryFn: () => api.sessions.get(sessionId).then((result) => result.session),
    enabled: Boolean(sessionId),
  });
  const action = useMutation({
    mutationFn: (type: 'hint' | 'retry' | 'next' | 'skip' | 'finish') => api.sessions.action(sessionId, type),
    onSuccess: ({ session }) => {
      queryClient.setQueryData(['sessions', sessionId], session);
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['handbook'] });
    },
  });

  if (sessionQuery.isLoading) return <LoadingState label="正在加载训练题目" />;
  if (sessionQuery.isError || !sessionQuery.data) return <ErrorState error={sessionQuery.error} retry={() => void sessionQuery.refetch()} />;
  const session = sessionQuery.data;
  const question = session.currentQuestion;
  const isComplete = !question || ['completed', 'complete', 'finished'].includes(session.status);
  const summary = session.summary;

  return (
    <div className="page session-page narrow-page">
      <PageHeader back={() => navigate('/')} eyebrow={`Day ${session.dayNo || '—'} · ${kindNames[session.kind]} · ${modeNames[session.mode]}`} title={question ? `第 ${question.seq} / ${session.total} 题` : '本次训练已结束'} description={question ? `第 ${question.round} / ${question.maxRounds} 轮 · 建议 ${question.suggestedSeconds ? `${question.suggestedSeconds} 秒` : '不限时'} · ${question.primaryAction === 'retry' ? '重说本题' : question.primaryAction === 'next' ? '进入下一题' : '独立作答'}` : `计划 ${session.plannedMinutes} 分钟`} />
      <div className="session-progress-label"><span>已完成 {session.completed} / {session.total} 题{session.skipped > 0 ? ` · 已跳过 ${session.skipped} 题` : ''}</span><span>{session.status === 'active' ? <button className="text-link" type="button" onClick={() => action.mutate('finish')} disabled={action.isPending}>结束本次训练</button> : '已结束'}</span></div>
      <ProgressBar value={session.total > 0 ? session.completed / session.total * 100 : 0} label="会话题目完成进度" />
      {action.isError && <InlineNotice tone="error">{action.error instanceof Error ? action.error.message : '操作失败，请重试。'}</InlineNotice>}
      {isComplete ? <section className="card completion-card">
        <EmptyState title="这一组练习已完成" description={`完成 ${summary?.completedQuestions ?? session.completed} 题 · 跳过 ${summary?.skippedQuestions ?? session.skipped} 题 · 共 ${summary?.rounds ?? 0} 轮`} />
        {summary && <div className="session-summary">
          <p className="muted">计划 {summary.plannedMinutes} 分钟 · 实测 {summary.actualMinutes} 分钟</p>
          {summary.stableEvidence.length > 0 && <div><strong>已稳定</strong><ul>{summary.stableEvidence.map((item) => <li key={`stable-${item.question}`}>{item.question}</li>)}</ul></div>}
          {summary.retestEvidence.length > 0 && <div><strong>待换场景复测</strong><ul>{summary.retestEvidence.map((item) => <li key={`retest-${item.question}`}>{item.target ? `${item.target}：` : ''}{item.question}</li>)}</ul></div>}
          {summary.nextPlan.length > 0 && <div><strong>下次训练</strong><ul>{summary.nextPlan.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        </div>}
        <div className="button-row"><Link className="button button-primary" to="/">返回今日</Link><Link className="button" to="/handbook">查看手册</Link></div>
      </section> : <QuestionPanel key={`${question.id}-${question.round}-${question.primaryAction}`} session={session} question={question} actionPending={action.isPending} onHint={() => action.mutateAsync('hint')} onRetry={() => action.mutateAsync('retry')} onNext={() => action.mutate('next')} onSkip={() => action.mutate('skip')} />}
    </div>
  );
}

function QuestionPanel({ session, question, actionPending, onHint, onRetry, onNext, onSkip }: {
  session: SessionView;
  question: SessionQuestion;
  actionPending: boolean;
  onHint: () => Promise<unknown>;
  onRetry: () => Promise<unknown>;
  onNext: () => void;
  onSkip: () => void;
}) {
  const navigate = useNavigate();
  const [answerMode, setAnswerMode] = useState<'audio' | 'text'>('audio');
  const [text, setText] = useState('');
  const hintRequested = Boolean(question.hint);
  const clientAttemptId = useRef<string | null>(null);
  const recorder = useRecorder();
  const previewUrl = useMemo(() => recorder.blob ? URL.createObjectURL(recorder.blob) : null, [recorder.blob]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const submit = useMutation({
    mutationFn: async () => {
      clientAttemptId.current ??= createAttemptId();
      const answerType = question.round === 1
        ? session.kind === 'review' ? 'transfer_retest' : 'first_answer'
        : question.hint ? 'post_hint' : 'reanswer';
      return api.attempts.create(session.id, {
        sessionQuestionId: question.id,
        clientAttemptId: clientAttemptId.current,
        answerType,
        hintRequested,
        ...(answerMode === 'audio' ? { audio: recorder.blob ?? undefined } : { text }),
      });
    },
    onSuccess: ({ attempt }) => {
      queryClient.setQueryData(['attempts', attempt.id], attempt);
      navigate(`/attempts/${attempt.id}?sessionId=${encodeURIComponent(session.id)}`);
    },
  });

  const canSubmit = answerMode === 'audio' ? Boolean(recorder.blob) && recorder.status === 'ready' : Boolean(text.trim());
  const recording = recorder.status === 'requesting' || recorder.status === 'recording' || recorder.status === 'stopping';
  const switchMode = (mode: 'audio' | 'text') => {
    if (recording) return;
    recorder.reset(); clientAttemptId.current = null; setAnswerMode(mode); submit.reset();
  };

  return (
    <>
      <section className="card question-card">
        <div className="question-meta"><Badge tone="info">{modeNames[session.mode] ?? session.mode}</Badge>{question.round > 1 && <Badge tone="warning">第 {question.round} 轮 · 针对上一轮问题</Badge>}{question.round === 1 && <Badge>首答不展示提示</Badge>}{question.suggestedSeconds && <Badge tone="info">建议 {question.suggestedSeconds} 秒</Badge>}</div>
        <h2 className="question-prompt">{question.promptEn}</h2>
        <div className="objective"><span>本轮目标 · {difficultyLabels[question.objective.difficulty] ?? question.objective.difficulty}</span>{question.objective.focus_zh && <p className="focus-line">{question.objective.focus_zh}</p>}<p>{question.objective.reason}</p><small>{question.objective.tags.map(tagLabelZh).join(' · ')}</small></div>
        {question.referenceAnswer && session.mode === 'shadowing' && <details className="reference-answer"><summary>查看参考文本</summary><p>{question.referenceAnswer}</p></details>}
        {question.hint && <InlineNotice tone="info"><strong>提示</strong><p>{question.hint}</p><small>本次作答会标记为使用提示。</small></InlineNotice>}
      </section>

      {question.primaryAction === 'next' ? <section className="card next-question-panel"><h2>{question.round >= question.maxRounds ? '本题已达到三轮上限' : '本题当前轮次已完成'}</h2><p>保留当前结果，进入下一题继续练习。</p><button className="button button-primary button-block" type="button" onClick={onNext} disabled={actionPending}>{actionPending ? '正在更新…' : '下一题'}<Icon name="arrow" /></button></section> : question.primaryAction === 'retry' ? <section className="card next-question-panel"><h2>本轮建议重说</h2><p>先选择一个主动作：直接重说，或查看一次提示后重说。</p><button className="button button-primary button-block" type="button" onClick={() => { void onRetry(); }} disabled={actionPending}>{actionPending ? '正在准备…' : '重说本题'}<Icon name="arrow" /></button>{!question.hint && session.kind !== 'diagnostic' && <button className="button button-block hint-button" type="button" onClick={() => { void onHint().catch(() => undefined); }} disabled={actionPending}><Icon name="book" size={18} />{actionPending ? '正在获取提示…' : '先看提示再重说'}</button>}</section> : <>
        <div className="answer-tabs" role="tablist" aria-label="作答方式"><button type="button" role="tab" aria-selected={answerMode === 'audio'} className={answerMode === 'audio' ? 'active' : ''} onClick={() => switchMode('audio')} disabled={recording}><Icon name="mic" size={18} />语音作答</button><button type="button" role="tab" aria-selected={answerMode === 'text'} className={answerMode === 'text' ? 'active' : ''} onClick={() => switchMode('text')} disabled={recording}><Icon name="text" size={18} />文字作答（降级）</button></div>
        {answerMode === 'audio' ? <section className="card recorder-card">
          <div className="recording-status" aria-live="polite"><span>{recorder.status === 'recording' ? '正在录音' : recorder.status === 'ready' ? '录音已完成' : recorder.status === 'requesting' ? '正在请求麦克风权限' : recorder.status === 'stopping' ? '正在完成录音' : '点击开始作答'}</span><strong>{formatDuration(recorder.elapsedMs)} / {formatDuration(recorder.maxMs)}</strong></div>
          <div className="level-meter" aria-label="麦克风输入电平" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(recorder.level * 100)}>{Array.from({ length: 19 }, (_, index) => <i key={index} style={{ height: `${12 + Math.max(0, recorder.level * 52 - Math.abs(index - 9) * 2)}px`, opacity: recorder.status === 'recording' ? 0.45 + recorder.level * 0.55 : 0.35 }} />)}</div>
          {recorder.status === 'ready' && previewUrl ? <div className="recording-preview"><audio src={previewUrl} controls preload="metadata">你的浏览器不支持音频播放。</audio><button className="text-link" type="button" onClick={() => { recorder.reset(); clientAttemptId.current = null; submit.reset(); }}>重新录音</button></div> : <button className={`record-button ${recorder.status === 'recording' ? 'recording' : ''}`} type="button" onClick={recorder.status === 'recording' ? recorder.stop : recorder.start} disabled={recorder.status === 'requesting' || recorder.status === 'stopping'} aria-label={recorder.status === 'recording' ? '结束录音' : '开始录音'}><Icon name={recorder.status === 'recording' ? 'stop' : 'mic'} size={30} /></button>}
          <p className="record-caption">{recorder.status === 'recording' ? '说完后点击结束，最长 2 分钟' : '录音仅在主动提交后上传'}</p>
          {recorder.error && <InlineNotice tone="error">{recorder.error}<button className="text-link" type="button" onClick={() => switchMode('text')}>改用文字作答</button></InlineNotice>}
        </section> : <section className="card text-answer-card"><InlineNotice tone="warning">文字作答是语音不可用时的降级路径，不代表已完成语音评测。</InlineNotice><div className="field"><label htmlFor="text-answer">你的英文回答</label><textarea id="text-answer" value={text} onChange={(event) => { setText(event.target.value); clientAttemptId.current = null; submit.reset(); }} placeholder="Type your answer in English…" rows={7} /></div><small>{text.trim().length} 个字符</small></section>}
        {submit.isError && <InlineNotice tone="error"><strong>提交未确认</strong><p>{submit.error instanceof Error ? submit.error.message : '上传失败，请重试。'}</p><small>重试会沿用同一幂等键，避免重复创建作答。</small></InlineNotice>}
        <button className="button button-primary button-block submit-answer" type="button" disabled={!canSubmit || submit.isPending} onClick={() => submit.mutate()}>{submit.isPending ? '正在提交，请保持网络连接…' : question.round > 1 ? '提交重说回答' : '提交本题回答'}<Icon name="arrow" /></button>
      </>}
      <div className="question-actions-extra"><button className="text-link" type="button" onClick={onSkip} disabled={actionPending}>跳过本题，进入下一题</button></div>
    </>
  );
}
