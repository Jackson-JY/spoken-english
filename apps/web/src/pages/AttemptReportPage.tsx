import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import type { AttemptReport, QuestionType } from '../lib/types';
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/Ui';
import { Icon } from '../components/Icon';

const questionTypeLabels: Record<QuestionType, string> = {
  warmup: '快速热身', chunk_retest: '语块复测', grammar_drill: '语法专项', fluency_drill: '流利度专项',
  daily_conversation: '日常对话', workplace_dialogue: '职场交流', technical_interview: '技术面试',
};
const levelLabels: Record<string, string> = { strong: '稳定', on_track: '基本达成', needs_work: '需加强', not_assessed: '未评估' };
const dimensionLabels: Record<string, string> = {
  content: '内容完整性', grammar: '语法准确性', vocabulary: '词汇与搭配', fluency: '流利度',
  pronunciation: '发音', chunks: '语块掌握', communication: '沟通能力', technical: '技术准确性',
};

export function AttemptReportPage() {
  const { attemptId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('sessionId') ?? '';
  const navigate = useNavigate();
  const report = useQuery<AttemptReport>({
    queryKey: ['attempt-report', attemptId],
    queryFn: () => api.attempts.report(attemptId),
    enabled: Boolean(attemptId),
  });
  if (report.isLoading) return <LoadingState label="正在生成单题报告" />;
  if (report.isError || !report.data) return <ErrorState error={report.error} retry={() => void report.refetch()} title="无法读取单题报告" />;
  const data = report.data;
  const analysis = data.attempt.analysis;
  return <div className="page narrow-page">
    <PageHeader
      back={() => sessionId ? navigate(`/sessions/${sessionId}`) : navigate(`/attempts/${attemptId}`)}
      eyebrow="L2 · 单题详细报告"
      title={questionTypeLabels[data.questionType]}
      description={data.question.promptEn}
    />
    <section className="card report-summary">
      <div className="report-stat"><span>完成轮次</span><strong>{data.rounds.length}<small> / {data.maxRounds}</small></strong></div>
      <div className="report-stat"><span>词数变化</span><strong>{data.wordCountDeltaPct === null ? '—' : `${data.wordCountDeltaPct > 0 ? '+' : ''}${data.wordCountDeltaPct}%`}</strong></div>
      <div className="report-stat"><span>最终内容保留</span><strong>{data.contentRetention === null ? '—' : `${data.contentRetention}%`}</strong></div>
      <div className="report-stat"><span>本轮完成</span><strong>{analysis?.completion.achieved ? '是' : '否'}</strong></div>
    </section>

    <section className="card">
      <div className="section-heading"><div><span className="eyebrow">多轮对比</span><h2>同一道题的变化</h2></div><Badge>{data.rounds.length} 轮</Badge></div>
      <div className="table-scroll"><table className="data-table">
        <thead><tr><th>轮次</th><th>目标时长</th><th>词数</th><th>内容覆盖</th><th>语速</th><th>问题数</th></tr></thead>
        <tbody>{data.rounds.map((round) => <tr key={round.attemptId}>
          <td>第 {round.round} 轮</td>
          <td>{round.targetSeconds ? `${round.targetSeconds}s` : '—'}</td>
          <td>{round.wordCount}</td>
          <td>{round.contentTotal ? `${round.contentCovered ?? 0}/${round.contentTotal}` : '—'}</td>
          <td>{round.fluency ? `${Math.round(round.fluency.wpm)} wpm` : '—'}</td>
          <td>{round.errors.length}</td>
        </tr>)}</tbody>
      </table></div>
      {data.corrections.length > 0 && <div className="correction-history">
        <h3>纠错是否改正</h3>
        {data.corrections.map((item) => <div key={`${item.quote}-${item.correction}`} className="correction-history-row">
          <div><p className="original-text">{item.quote}</p><p className="corrected-text">{item.correction}</p></div>
          <div><Badge tone={item.corrected ? 'success' : 'warning'}>{item.corrected ? '已改正' : '仍需练习'}</Badge><small>第 {item.firstRound} 轮首次出现</small></div>
        </div>)}
      </div>}
    </section>

    {analysis ? <>
      <section className="card">
        <div className="section-heading"><span className="eyebrow">维度分析</span></div>
        <div className="dimension-grid">{analysis.dimensions.map((item) => <div key={item.dimension} className={`dimension-item level-${item.level}`}>
          <div><strong>{dimensionLabels[item.dimension]}</strong><Badge tone={item.level === 'needs_work' ? 'warning' : item.level === 'strong' ? 'success' : 'info'}>{levelLabels[item.level]}</Badge></div>
          <p>{item.note_zh}</p>{typeof item.score === 'number' && <small>{Math.round(item.score)} 分</small>}
        </div>)}</div>
      </section>

      <section className="card">
        <div className="section-heading"><div><span className="eyebrow">完整错误列表</span><h2>按优先级排序</h2></div><Badge>{analysis.errors.length} 条</Badge></div>
        {analysis.errors.length === 0 ? <EmptyState title="没有记录到错误" description="继续在新场景中保持自然表达。" /> : <div className="correction-list">{analysis.errors.map((error) => <div key={`${error.quote}-${error.correction}`} className="correction-item">
          <span className={`correction-number severity-${error.severity}`}>{error.severity.toUpperCase()}</span>
          <div><Badge>{error.type}</Badge>{error.recurring && <Badge tone="warning">历史复发 {error.occurrences} 次</Badge>}
            <p className="original-text">{error.quote}</p><p className="corrected-text">{error.correction}</p><p className="muted">{error.why_zh}</p>
          </div>
        </div>)}</div>}
      </section>

      {analysis.text_fluency && <section className="card">
        <div className="section-heading"><div><span className="eyebrow">流利度指标</span><h2>文本侧可量化数据</h2></div></div>
        <div className="metric-chips">
          <span>词数 <strong>{analysis.text_fluency.word_count}</strong></span>
          <span>平均句长 <strong>{analysis.text_fluency.avg_sentence_words}</strong></span>
          <span>重复 <strong>{analysis.text_fluency.repetitions.length}</strong></span>
          <span>重启 <strong>{analysis.text_fluency.restarts.length}</strong></span>
          <span>自我纠错 <strong>{analysis.text_fluency.self_corrections.length}</strong></span>
          <span>填充词 <strong>{analysis.text_fluency.filler_count}</strong></span>
          <span>未完成句 <strong>{analysis.text_fluency.incomplete_sentences}</strong></span>
          <span>连贯性 <strong>{analysis.text_fluency.coherence}</strong></span>
        </div>
        {analysis.text_fluency.repetitions.length > 0 && <p className="muted">重复片段：{analysis.text_fluency.repetitions.join('、')}</p>}
        {analysis.text_fluency.restarts.length > 0 && <p className="muted">句子重启：{analysis.text_fluency.restarts.join('、')}</p>}
      </section>}

      {analysis.pronunciation.available && <section className="card">
        <div className="section-heading"><div><span className="eyebrow">发音</span><h2>低分单词与疑似误听</h2></div></div>
        {analysis.pronunciation.low_score_words.length > 0
          ? <div className="metric-chips">{analysis.pronunciation.low_score_words.map((word) => <span key={`${word.word}-${word.start_ms}`}>{word.word} <strong>{word.accuracy === null ? '—' : Math.round(word.accuracy)}</strong></span>)}</div>
          : <p className="muted">本次没有低于 60 分的单词。</p>}
        {analysis.pronunciation.suspected_words.length > 0 && <ul className="plain-list">{analysis.pronunciation.suspected_words.map((word) => <li key={word.heard}><strong>{word.heard}</strong> → {word.likely}<small>{word.note_zh}</small></li>)}</ul>}
      </section>}

      {analysis.chunks.length > 0 && <section className="card">
        <div className="section-heading"><span className="eyebrow">语块掌握</span></div>
        <div className="chunk-list">{analysis.chunks.map((chunk) => <div key={chunk.chunk} className="chunk-item"><span>{chunk.chunk}</span><Badge tone={chunk.used ? 'success' : 'neutral'}>{chunk.used ? `Level ${chunk.level}` : '待练习'}</Badge>{chunk.note_zh && <small>{chunk.note_zh}</small>}</div>)}</div>
      </section>}

      {analysis.technical.notes.length > 0 && <section className="card">
        <div className="section-heading"><div><span className="eyebrow">专业内容补充</span><h2>技术要点与可能追问</h2></div></div>
        <div className="technical-list">{analysis.technical.notes.map((note) => <div key={note.label_zh}><strong>{note.label_zh}</strong><p>{note.note_zh}</p></div>)}</div>
        {analysis.technical.followup_questions.length > 0 && <ul className="plain-list">{analysis.technical.followup_questions.map((question) => <li key={question}>{question}</li>)}</ul>}
      </section>}
    </> : <EmptyState title="详细分析尚未保存" description="这条记录来自旧版本，重新作答后会生成 L2 分析。" />}

    <div className="button-row">
      <Link className="button" to={`/attempts/${attemptId}${sessionId ? `?sessionId=${sessionId}` : ''}`}>返回本轮反馈</Link>
      {sessionId && <Link className="button button-primary" to={`/sessions/${sessionId}`}>返回训练<Icon name="arrow" size={16} /></Link>}
    </div>
  </div>;
}
