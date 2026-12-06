import type { Objective, QuestionSnapshot, SessionKind, SessionMode } from './contracts.js';

export interface PlannerError {
  kind: string;
  target: string;
  mastery: 'shaky' | 'stable';
  occurrences: number;
  lastSeenAt: string;
  communicationBlocking?: boolean;
}

export interface PlannerInput {
  mode: SessionMode;
  kind?: SessionKind;
  sequence: number;
  seed?: string;
  errors?: readonly PlannerError[];
  coveredTags?: readonly string[];
  dueTargets?: readonly string[];
}

export interface PlannedQuestion extends QuestionSnapshot {
  origin: 'generated' | 'retest' | 'seed';
}

const dailyPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'daily:past', promptEn: 'Describe a small problem you solved yesterday and explain the steps you took.', objective: objective('grammar:past_tense', ['past_tense'], 'medium') },
  { key: 'daily:preference', promptEn: 'Compare two ways of organizing your workday and explain which one suits you better.', objective: objective('fluency:comparison', ['fluency', 'comparison'], 'medium') },
  { key: 'daily:plan', promptEn: 'Explain a plan for learning a new skill, including one obstacle and how you will handle it.', objective: objective('structure:plan', ['structure', 'future_forms'], 'medium') },
];

const conversationPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'conversation:delay', promptEn: 'Your delivery is late. Contact the shop, explain the problem, and agree on a practical solution.', objective: objective('interaction:service_problem', ['interaction', 'collocation'], 'easy') },
  { key: 'conversation:plans', promptEn: 'A friend wants to change your weekend plans. Ask one clarifying question and suggest an alternative.', objective: objective('interaction:clarification', ['interaction', 'question_forms'], 'easy') },
  { key: 'conversation:opinion', promptEn: 'Discuss whether remote work improves communication. Give one example from your experience.', objective: objective('fluency:opinion', ['fluency', 'opinion'], 'hard') },
];

const interviewPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'interview:incident', promptEn: 'Describe a production issue you investigated. Focus on your diagnosis, rollback decision, and verification.', objective: objective('structure:incident_star', ['structure', 'technical_expression'], 'medium') },
  { key: 'interview:tradeoff', promptEn: 'Describe a technical trade-off you made and explain how you evaluated the alternatives.', objective: objective('structure:tradeoff', ['structure', 'word_choice', 'technical_expression'], 'medium') },
  { key: 'interview:conflict', promptEn: 'Tell me about a disagreement with a teammate. Explain how you reached a decision without inventing a result.', objective: objective('interaction:conflict', ['interaction', 'structure'], 'hard') },
];

const shadowingPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'shadowing:receipt', promptEn: 'Repeat: Please keep the receipt until the refund has been completed.', referenceAnswer: 'Please keep the receipt until the refund has been completed.', objective: objective('pronunciation:receipt_refund', ['pronunciation', 'completeness'], 'easy') },
  { key: 'shadowing:redis', promptEn: 'Repeat: We used Redis to reduce latency, but Kafka preserved the event stream.', referenceAnswer: 'We used Redis to reduce latency, but Kafka preserved the event stream.', objective: objective('pronunciation:technical_terms', ['pronunciation', 'technical_expression'], 'medium') },
  { key: 'shadowing:rollback', promptEn: 'Repeat: After the rollback, we verified that the service had recovered.', referenceAnswer: 'After the rollback, we verified that the service had recovered.', objective: objective('fluency:thought_groups', ['fluency', 'pronunciation'], 'medium') },
];

const pools: Record<SessionMode, Array<Omit<PlannedQuestion, 'origin'>>> = {
  // 默认训练在一场中混合日常、职场沟通与技术面试题型。
  daily_mix: [...dailyPool, ...conversationPool, ...interviewPool],
  conversation: conversationPool,
  interview: interviewPool,
  shadowing: shadowingPool,
};

function objective(target: string, tags: string[], difficulty: Objective['difficulty'], reason = 'Deterministic target selected by the planner'): Objective {
  return { target, tags, reason, difficulty };
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 教练错误类型 → 中文标签、用于匹配题库的相关标签。 */
const ERROR_KIND_META: Record<string, { zh: string; tags: readonly string[] }> = {
  tense: { zh: '时态', tags: ['past_tense', 'future_forms', 'grammar'] },
  structure: { zh: '句子结构', tags: ['structure', 'grammar'] },
  part_of_speech: { zh: '词性', tags: ['grammar'] },
  collocation: { zh: '词语搭配', tags: ['collocation', 'vocabulary'] },
  word_choice: { zh: '用词选择', tags: ['word_choice', 'vocabulary'] },
  pronunciation: { zh: '发音', tags: ['pronunciation', 'completeness'] },
};

/** 标签 → 中文展示名，用于题面「重点考察」和标签行。 */
export const TAG_LABELS_ZH: Record<string, string> = {
  past_tense: '过去时', future_forms: '将来时', grammar: '语法', fluency: '流利度',
  comparison: '对比表达', structure: '篇章结构', interaction: '互动沟通',
  collocation: '词语搭配', question_forms: '提问句式', opinion: '观点表达',
  technical_expression: '技术表达', word_choice: '用词', vocabulary: '词汇',
  pronunciation: '发音', completeness: '完整度', chunks: '语块', content: '内容',
  communication: '沟通',
};

export function tagLabelZh(tag: string): string {
  return TAG_LABELS_ZH[tag] ?? tag;
}

export function planNextQuestion(input: PlannerInput): PlannedQuestion {
  const covered = new Set(input.coveredTags ?? []);
  const due = new Set(input.dueTargets ?? []);
  const rankedErrors = [...(input.errors ?? [])].sort((a, b) => {
    const priority = (error: PlannerError) =>
      (error.communicationBlocking ? 1000 : 0) + (due.has(error.target) ? 500 : 0) +
      (error.mastery === 'shaky' ? 200 : 0) + error.occurrences * 10;
    return priority(b) - priority(a) || b.lastSeenAt.localeCompare(a.lastSeenAt) || a.target.localeCompare(b.target);
  });
  const selectedError = rankedErrors.find((error) => error.mastery === 'shaky' || due.has(error.target));
  const errorMeta = selectedError ? ERROR_KIND_META[selectedError.kind] : undefined;
  const pool = pools[input.mode];
  const all = pool.map((question, index) => ({ question, index }));
  // 先排除已覆盖标签的题；若有薄弱点，再优先选择标签相关的题，做到针对性出题。
  let candidates = all.filter(({ question }) => !question.objective.tags.every((tag) => covered.has(tag)));
  if (errorMeta) {
    const matched = candidates.filter(({ question }) => question.objective.tags.some((tag) => errorMeta.tags.includes(tag)));
    if (matched.length > 0) candidates = matched;
  }
  const available = candidates.length > 0 ? candidates : all;
  const selectedIndex = stableHash(`${input.seed ?? 'spoken'}:${input.sequence}`) % available.length;
  const selected = available[selectedIndex]!.question;
  const target = selectedError?.target ?? selected.objective.target;
  const extraTags = errorMeta ? [selectedError!.kind, ...errorMeta.tags] : [];
  const tags = [...extraTags, ...selected.objective.tags].filter((tag, index, all) => all.indexOf(tag) === index);
  const focusTags = (errorMeta ? errorMeta.tags : selected.objective.tags)
    .filter((tag, index, all) => all.indexOf(tag) === index).slice(0, 2);
  const focusLabels = focusTags.map(tagLabelZh).join('、');
  const reason = selectedError
    ? `针对你的薄弱项「${errorMeta?.zh ?? selectedError.kind}」出题：${selectedError.communicationBlocking ? '该问题会影响沟通，需优先解决。' : '近期仍不稳定，换个场景巩固。'}`
    : `本轮聚焦${focusLabels}。`;
  const focus_zh = selectedError
    ? `重点考察：${errorMeta?.zh ?? selectedError.kind}（已出现 ${selectedError.occurrences} 次，仍需加强）`
    : `重点考察：${focusLabels}`;
  return {
    ...selected,
    objective: {
      ...selected.objective,
      target,
      tags,
      reason,
      focus_zh,
      difficulty: selectedError && !selectedError.communicationBlocking ? 'hard' : selected.objective.difficulty,
    },
    origin: selectedError ? (due.has(selectedError.target) ? 'retest' : 'generated') : 'seed',
  };
}

export function buildTrainingPlan(input: Omit<PlannerInput, 'sequence'>, count = 6): PlannedQuestion[] {
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new RangeError('Plan size must be between 1 and 50');
  const coveredTags: string[] = [...(input.coveredTags ?? [])];
  return Array.from({ length: count }, (_, index) => {
    const planned = planNextQuestion({ ...input, coveredTags, sequence: index + 1 });
    coveredTags.push(...planned.objective.tags);
    return planned;
  });
}
