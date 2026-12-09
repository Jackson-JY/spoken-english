import { z } from 'zod';

/**
 * 八维分析、七类题型策略、三层反馈中的领域模型。
 * 本文件刻意不依赖 contracts.ts，避免 schema 循环引用；
 * 结构上兼容 contracts 中的 Scores / WordTiming / FluencyMetrics。
 */

export const analysisDimensionSchema = z.enum([
  'content', 'grammar', 'vocabulary', 'fluency', 'pronunciation', 'chunks', 'communication', 'technical',
]);
export type AnalysisDimension = z.infer<typeof analysisDimensionSchema>;

export const questionTypeSchema = z.enum([
  'warmup', 'chunk_retest', 'grammar_drill', 'fluency_drill', 'daily_conversation', 'workplace_dialogue', 'technical_interview',
]);
export type QuestionType = z.infer<typeof questionTypeSchema>;

export const focusLevelSchema = z.enum(['primary', 'secondary', 'not_applicable']);
export type FocusLevel = z.infer<typeof focusLevelSchema>;

export const analysisLevelSchema = z.enum(['strong', 'on_track', 'needs_work', 'not_assessed']);
export type AnalysisLevel = z.infer<typeof analysisLevelSchema>;

export const DIMENSION_LABELS: Record<AnalysisDimension, string> = {
  content: '内容完整性', grammar: '语法准确性', vocabulary: '词汇与搭配', fluency: '流利度',
  pronunciation: '发音', chunks: '语块掌握', communication: '沟通能力', technical: '技术准确性',
};

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  warmup: '快速热身', chunk_retest: '语块复测', grammar_drill: '语法专项', fluency_drill: '流利度专项',
  daily_conversation: '日常对话', workplace_dialogue: '职场交流', technical_interview: '技术面试',
};

export const ANALYSIS_LEVEL_LABELS: Record<AnalysisLevel, string> = {
  strong: '表现稳定', on_track: '基本达成', needs_work: '需要加强', not_assessed: '本次未评估',
};

/** ● primary　○ secondary　— not_applicable，对应 Day 1-10 总结中的题型侧重表。 */
export const ANALYSIS_MATRIX: Record<QuestionType, Record<AnalysisDimension, FocusLevel>> = {
  warmup: {
    content: 'primary', grammar: 'secondary', vocabulary: 'primary', fluency: 'primary',
    pronunciation: 'secondary', chunks: 'secondary', communication: 'secondary', technical: 'not_applicable',
  },
  chunk_retest: {
    content: 'secondary', grammar: 'primary', vocabulary: 'primary', fluency: 'secondary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'not_applicable', technical: 'secondary',
  },
  grammar_drill: {
    content: 'secondary', grammar: 'primary', vocabulary: 'primary', fluency: 'secondary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'not_applicable', technical: 'not_applicable',
  },
  fluency_drill: {
    content: 'primary', grammar: 'secondary', vocabulary: 'secondary', fluency: 'primary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'secondary', technical: 'secondary',
  },
  daily_conversation: {
    content: 'primary', grammar: 'secondary', vocabulary: 'primary', fluency: 'primary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'primary', technical: 'not_applicable',
  },
  workplace_dialogue: {
    content: 'primary', grammar: 'primary', vocabulary: 'primary', fluency: 'primary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'primary', technical: 'secondary',
  },
  technical_interview: {
    content: 'primary', grammar: 'primary', vocabulary: 'primary', fluency: 'primary',
    pronunciation: 'secondary', chunks: 'primary', communication: 'primary', technical: 'primary',
  },
};

export interface CompletionPolicy { maxRounds: number; labelZh: string }

export function completionPolicy(type: QuestionType): CompletionPolicy {
  switch (type) {
    case 'warmup': return { maxRounds: 1, labelZh: '完成基本表达' };
    case 'chunk_retest': return { maxRounds: 2, labelZh: '主动提取指定语块' };
    case 'grammar_drill': return { maxRounds: 3, labelZh: '目标语法正确' };
    case 'fluency_drill': return { maxRounds: 3, labelZh: '连续表达达到流利度目标' };
    case 'daily_conversation': return { maxRounds: 2, labelZh: '完成场景互动' };
    case 'workplace_dialogue': return { maxRounds: 3, labelZh: '完成沟通闭环' };
    case 'technical_interview': return { maxRounds: 3, labelZh: '完成主问题与技术追问准备' };
  }
}

export function dimensionsFor(type: QuestionType): Array<{ dimension: AnalysisDimension; focus: 'primary' | 'secondary' }> {
  return (Object.keys(ANALYSIS_MATRIX[type]) as AnalysisDimension[])
    .map((dimension) => ({ dimension, focus: ANALYSIS_MATRIX[type][dimension] }))
    .filter((item): item is { dimension: AnalysisDimension; focus: 'primary' | 'secondary' } => item.focus !== 'not_applicable');
}

/** 用目标标签做确定性题型归类；服务端不需要额外维护题型字段。 */
export function classifyQuestionType(input: {
  mode: 'daily_mix' | 'conversation' | 'interview' | 'shadowing';
  objective: { target: string; tags: readonly string[] };
  origin?: string;
}): QuestionType {
  const tags = new Set(input.objective.tags);
  const target = input.objective.target;
  if (input.mode === 'shadowing') return 'warmup';
  if (tags.has('grammar') || target.startsWith('grammar:')) return 'grammar_drill';
  if (input.mode === 'interview' || tags.has('technical_expression')) return 'technical_interview';
  if (input.mode === 'conversation' || tags.has('interaction') || target.startsWith('interaction:')) {
    if (tags.has('interaction') || target.startsWith('interaction:')) return 'workplace_dialogue';
    return 'daily_conversation';
  }
  if (target.startsWith('fluency:')) return 'fluency_drill';
  if (input.origin === 'retest' || tags.has('chunk') || tags.has('collocation')) return 'chunk_retest';
  // 针对薄弱点生成的题：用错误类型前缀推断题型，确保拿到多轮上限（warmup 只有 1 轮）。
  if (input.origin === 'generated' || input.origin === 'retest') {
    const kindPrefix = target.split(':')[0];
    switch (kindPrefix) {
      case 'tense': case 'structure': case 'part_of_speech':
      case 'collocation': case 'word_choice':
        return 'grammar_drill';
      case 'pronunciation':
        return 'fluency_drill';
      default:
        break;
    }
  }
  return 'warmup';
}

/* ------------------------------------------------------------------ */
/* Coach structured analysis payload                                   */
/* ------------------------------------------------------------------ */

const coachDimensionSchema = z.object({
  dimension: analysisDimensionSchema,
  level: z.enum(['strong', 'on_track', 'needs_work']),
  note_zh: z.string().max(200).default(''),
});

const contentPointSchema = z.object({
  label_en: z.string().min(1).max(160),
  label_zh: z.string().max(80).optional(),
  covered: z.boolean(),
  note_zh: z.string().max(200).optional(),
});

const chunkUsageSchema = z.object({
  chunk: z.string().min(1).max(160),
  meaning_zh: z.string().max(120).optional(),
  level: z.number().int().min(1).max(6).default(1),
  used: z.boolean().default(false),
  note_zh: z.string().max(200).optional(),
});

const communicationCheckSchema = z.object({
  goal: z.string().min(1).max(160),
  goal_zh: z.string().max(80).optional(),
  achieved: z.boolean(),
  note_zh: z.string().max(200).optional(),
});

const technicalNoteSchema = z.object({
  label_zh: z.string().min(1).max(80),
  note_zh: z.string().min(1).max(300),
});

export const coachAnalysisSchema = z.object({
  dimensions: z.array(coachDimensionSchema).max(8).optional(),
  content_points: z.array(contentPointSchema).max(6).optional(),
  positives: z.array(z.string().min(1).max(200)).max(3).optional(),
  chunks: z.array(chunkUsageSchema).max(6).optional(),
  communication_goals: z.array(communicationCheckSchema).max(6).optional(),
  technical_notes: z.array(technicalNoteSchema).max(6).optional(),
  followup_questions: z.array(z.string().min(1).max(240)).max(4).optional(),
  rule_explanation_zh: z.string().max(300).optional(),
  fluency_tip_zh: z.string().max(200).optional(),
});
export type CoachAnalysis = z.infer<typeof coachAnalysisSchema>;

/* ------------------------------------------------------------------ */
/* Deterministic analysis                                              */
/* ------------------------------------------------------------------ */

export const analysisErrorSchema = z.object({
  type: z.enum(['part_of_speech', 'collocation', 'tense', 'structure', 'pronunciation', 'word_choice']),
  quote: z.string().min(1),
  correction: z.string().min(1),
  why_zh: z.string().max(160),
  chunk: z.string().optional(),
  evidence: z.enum(['text', 'audio', 'unverified']),
  severity: z.enum(['p0', 'p1']),
  recurring: z.boolean(),
  occurrences: z.number().int().nonnegative(),
  first_seen_at: z.string().nullable(),
});
export type AnalysisError = z.infer<typeof analysisErrorSchema>;

export const textFluencySchema = z.object({
  repetitions: z.array(z.string()).max(10),
  restarts: z.array(z.string()).max(10),
  self_corrections: z.array(z.string()).max(10),
  filler_count: z.number().int().nonnegative(),
  incomplete_sentences: z.number().int().nonnegative(),
  overused_connectors: z.array(z.string()).max(10),
  word_count: z.number().int().nonnegative(),
  avg_sentence_words: z.number().nonnegative(),
  coherence: z.enum(['clear', 'partly_clear', 'unclear', 'insufficient_data']),
});
export type TextFluency = z.infer<typeof textFluencySchema>;

const pronunciationWordSchema = z.object({
  word: z.string().min(1),
  accuracy: z.number().min(0).max(100).nullable(),
  start_ms: z.number().int().nonnegative(),
  phonemes: z.array(z.object({ p: z.string(), accuracy: z.number() })).optional(),
});

const suspectedWordSchema = z.object({
  heard: z.string().min(1),
  likely: z.string().min(1),
  note_zh: z.string().min(1).max(200),
});

export const pronunciationAnalysisSchema = z.object({
  available: z.boolean(),
  low_score_words: z.array(pronunciationWordSchema).max(12),
  suspected_words: z.array(suspectedWordSchema).max(8),
  note_zh: z.string().max(240).optional(),
});
export type PronunciationAnalysis = z.infer<typeof pronunciationAnalysisSchema>;

export const transcriptCorrectionSchema = z.object({
  heard: z.string().min(1),
  corrected: z.string().min(1),
  reason_zh: z.string().min(1).max(160),
  applied: z.boolean(),
});
export type TranscriptCorrection = z.infer<typeof transcriptCorrectionSchema>;

export const transcriptReviewSchema = z.object({
  original: z.string(),
  corrected: z.string(),
  corrections: z.array(transcriptCorrectionSchema).max(8),
  note_zh: z.string().max(300),
  topic_relevance: z.enum(['relevant', 'unclear', 'off_topic']).default('unclear'),
  topic_note_zh: z.string().max(200).optional(),
});
export type TranscriptReview = z.infer<typeof transcriptReviewSchema>;

export const scoreSummarySchema = z.object({
  speech_overall: z.number().min(0).max(100).nullable(),
  expression_score: z.number().min(0).max(100).nullable(),
  final_overall: z.number().min(0).max(100).nullable(),
  off_topic_penalty: z.number().min(0).max(100),
  note_zh: z.string().max(300),
});
export type ScoreSummary = z.infer<typeof scoreSummarySchema>;

export const dimensionAssessmentSchema = z.object({
  dimension: analysisDimensionSchema,
  focus: z.enum(['primary', 'secondary']),
  level: analysisLevelSchema,
  score: z.number().min(0).max(100).nullable(),
  note_zh: z.string().max(240),
});
export type DimensionAssessment = z.infer<typeof dimensionAssessmentSchema>;

export const contentCoverageSchema = z.object({
  covered: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  points: z.array(contentPointSchema).max(6),
});
export type ContentCoverage = z.infer<typeof contentCoverageSchema>;

export const attemptAnalysisSchema = z.object({
  version: z.literal(1),
  question_type: questionTypeSchema,
  dimensions: z.array(dimensionAssessmentSchema).max(8),
  content_coverage: contentCoverageSchema.nullable(),
  errors: z.array(analysisErrorSchema).max(6),
  chunks: z.array(chunkUsageSchema).max(8),
  text_fluency: textFluencySchema,
  pronunciation: pronunciationAnalysisSchema,
  transcript_review: transcriptReviewSchema.optional(),
  score_summary: scoreSummarySchema.optional(),
  communication: z.array(communicationCheckSchema).max(6),
  technical: z.object({
    notes: z.array(technicalNoteSchema).max(6),
    followup_questions: z.array(z.string()).max(4),
  }),
  positives: z.array(z.string()).max(3),
  rule_explanation_zh: z.string().nullable(),
  fluency_tip_zh: z.string().nullable(),
  improved_answer_en: z.string().max(1000),
  completion: z.object({
    achieved: z.boolean(),
    reason_zh: z.string().max(300),
    round: z.number().int().positive(),
    max_rounds: z.number().int().positive(),
    policy_zh: z.string().max(120),
  }),
  next_step: z.enum(['retry', 'next']),
  generated_at: z.string(),
});
export type AttemptAnalysis = z.infer<typeof attemptAnalysisSchema>;

export const l1FeedbackSchema = z.object({
  overall_en: z.string().max(300),
  overall_zh: z.string().max(1000),
  dimensions: z.array(dimensionAssessmentSchema).max(4),
  positives: z.array(z.string()).max(3),
  key_errors: z.array(analysisErrorSchema).max(2),
  rule_explanation_zh: z.string().nullable(),
  improved_answer_en: z.string().max(1000),
  chunks: z.array(chunkUsageSchema).max(4),
  fluency_tip_zh: z.string().nullable(),
  technical_notes: z.array(technicalNoteSchema).max(3),
  next: z.object({
    action: z.enum(['retry', 'next']),
    label_zh: z.string().max(120),
    round: z.number().int().positive(),
    max_rounds: z.number().int().positive(),
  }),
});
export type L1Feedback = z.infer<typeof l1FeedbackSchema>;

/* ------------------------------------------------------------------ */
/* Text-side fluency                                                   */
/* ------------------------------------------------------------------ */

const FILLERS = new Set(['um', 'uh', 'er', 'erm', 'ah']);
const CONNECTORS = ['and', 'then', 'so', 'but', 'because', 'also'];

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function tokenize(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9'\- ]/g, ' ').split(/\s+/).filter(Boolean);
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function analyzeTextFluency(transcript: string): TextFluency {
  const trimmed = transcript.trim();
  const tokens = tokenize(trimmed);
  const wordCount = tokens.length;
  if (wordCount === 0) {
    return {
      repetitions: [], restarts: [], self_corrections: [], filler_count: 0, incomplete_sentences: 0,
      overused_connectors: [], word_count: 0, avg_sentence_words: 0, coherence: 'insufficient_data',
    };
  }
  const repetitions: string[] = [];
  for (let size = 2; size <= 4; size += 1) {
    for (let index = 0; index + size * 2 <= tokens.length; index += 1) {
      const first = tokens.slice(index, index + size).join(' ');
      const second = tokens.slice(index + size, index + size * 2).join(' ');
      if (first === second && first.length > 5) repetitions.push(first);
    }
  }
  for (let index = 1; index < tokens.length; index += 1) {
    if (tokens[index] === tokens[index - 1] && (tokens[index]?.length ?? 0) > 1) repetitions.push(tokens[index]!);
  }
  const restarts: string[] = [];
  for (const match of trimmed.matchAll(/\b(i think|i would|i'd like to|i want to|we should|you should|i can)\b[^.!?]{0,32}\b\1\b/gi)) {
    if (match[1]) restarts.push(match[1].toLowerCase());
  }
  const selfCorrections = dedupe([...trimmed.matchAll(/\b(i mean|or rather|rather|sorry,?\s+i meant|actually)\b/gi)].map((match) => match[1]!.toLowerCase()));
  const fillerCount = tokens.filter((token) => FILLERS.has(token)).length
    + (trimmed.match(/\byou\s+know\b/gi) ?? []).length;
  const sentences = trimmed.split(/[.!?]+/).map((sentence) => sentence.trim()).filter(Boolean);
  const endsWithPunctuation = /[.!?]\s*$/.test(trimmed);
  const lastSentence = sentences.at(-1) ?? '';
  const incompleteSentences = !endsWithPunctuation && countWords(lastSentence) >= 3 ? 1 : 0;
  const averageSentenceWords = sentences.length ? Math.round((wordCount / sentences.length) * 10) / 10 : wordCount;
  const overusedConnectors = CONNECTORS.filter((connector) => tokens.filter((token) => token === connector).length >= 4);
  const coherence: TextFluency['coherence'] = wordCount < 8 ? 'insufficient_data'
    : averageSentenceWords < 4 || (incompleteSentences > 0 && repetitions.length >= 2) ? 'unclear'
      : averageSentenceWords < 7 || repetitions.length > 0 || incompleteSentences > 0 || overusedConnectors.length > 0 ? 'partly_clear'
        : 'clear';
  return {
    repetitions: dedupe(repetitions).slice(0, 10),
    restarts: dedupe(restarts).slice(0, 10),
    self_corrections: selfCorrections.slice(0, 10),
    filler_count: fillerCount,
    incomplete_sentences: incompleteSentences,
    overused_connectors: overusedConnectors,
    word_count: wordCount,
    avg_sentence_words: averageSentenceWords,
    coherence,
  };
}

/* ------------------------------------------------------------------ */
/* Pronunciation                                                       */
/* ------------------------------------------------------------------ */

const SUSPECTED_TERMS: Array<{ pattern: RegExp; likely: string; note: string }> = [
  { pattern: /\bseparate stride\b/i, likely: 'separate thread', note: 'stride 与 thread 读音接近，技术语境通常是 separate thread。' },
  { pattern: /\bsafety nice\b/i, likely: 'safety net', note: 'nice 与 net 尾音接近，常见搭配是 safety net。' },
  { pattern: /\bnon[- ]status action\b/i, likely: 'asynchronous operation', note: '连读较快时可能被识别成非技术词，注意 asynchronous 的重音。' },
  { pattern: /\bverify weather\b/i, likely: 'verify whether', note: 'weather 与 whether 同音，这里需要 whether 引导间接疑问句。' },
  { pattern: /\bmaintains system reliable\b/i, likely: 'maintaining system reliability', note: '检查 -ing 形式与名词形式的发音是否清晰。' },
];

export interface WordTimingInput {
  w: string;
  startMs: number;
  durMs: number;
  accuracy?: number | null;
  errorType?: string;
  phonemes?: Array<{ p: string; accuracy: number }>;
}

export function analyzePronunciation(words: readonly WordTimingInput[], transcript: string): PronunciationAnalysis {
  const available = words.length > 0;
  const lowScoreWords = [...words]
    .filter((word) => typeof word.accuracy === 'number' && word.accuracy < 60)
    .sort((left, right) => (left.accuracy ?? 100) - (right.accuracy ?? 100))
    .slice(0, 12)
    .map((word) => ({
      word: word.w,
      accuracy: word.accuracy ?? null,
      start_ms: word.startMs,
      ...(word.phonemes?.length ? { phonemes: word.phonemes.map((item) => ({ p: item.p, accuracy: item.accuracy })) } : {}),
    }));
  const suspectedWords = SUSPECTED_TERMS
    .filter((term) => term.pattern.test(transcript))
    .slice(0, 8)
    .map((term) => ({ heard: transcript.match(term.pattern)?.[0] ?? term.pattern.source, likely: term.likely, note_zh: term.note }));
  const note = !available
    ? '本次没有可用的语音时间戳，发音结论仅依据转写文本推测。'
    : lowScoreWords.length > 0
      ? `有 ${lowScoreWords.length} 个单词低于 60 分，可优先跟读这些词。`
      : '词级发音没有明显低分项。';
  return { available, low_score_words: lowScoreWords, suspected_words: suspectedWords, note_zh: note };
}

/* ------------------------------------------------------------------ */
/* Transcript review                                                   */
/* ------------------------------------------------------------------ */

const CORRECTION_MIN_ACCURACY = 45;
const REFERENCE_STOPWORDS = new Set([
  'about', 'after', 'again', 'also', 'because', 'before', 'being', 'between', 'could', 'every',
  'first', 'from', 'have', 'into', 'just', 'like', 'make', 'many', 'more', 'most', 'much', 'need',
  'only', 'other', 'over', 'should', 'some', 'such', 'than', 'that', 'their', 'them', 'then', 'there',
  'these', 'they', 'thing', 'think', 'this', 'those', 'very', 'want', 'well', 'what', 'when', 'where',
  'which', 'while', 'with', 'would', 'your',
]);

function normalizeTranscriptToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9']/g, '');
}

function wordAccuracy(words: readonly WordTimingInput[], token: string): number | null {
  const needle = normalizeTranscriptToken(token);
  if (!needle) return null;
  const match = words.find((word) => normalizeTranscriptToken(word.w) === needle);
  return typeof match?.accuracy === 'number' ? match.accuracy : null;
}

function phraseAccuracy(words: readonly WordTimingInput[], phrase: string): number | null {
  const tokens = phrase.split(/\s+/).map(normalizeTranscriptToken).filter(Boolean);
  let minimum: number | null = null;
  for (const token of tokens) {
    const accuracy = wordAccuracy(words, token);
    if (typeof accuracy !== 'number') continue;
    minimum = minimum === null ? accuracy : Math.min(minimum, accuracy);
  }
  return minimum;
}

function matchCase(original: string, replacement: string): string {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (original.charAt(0) === original.charAt(0).toUpperCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function levenshtein(left: string, right: string): number {
  const matrix = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0));
  for (let row = 0; row <= left.length; row += 1) matrix[row]![0] = row;
  for (let column = 0; column <= right.length; column += 1) matrix[0]![column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    for (let column = 1; column <= right.length; column += 1) {
      matrix[row]![column] = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
  }
  return matrix[left.length]![right.length]!;
}

function sameStem(left: string, right: string): boolean {
  const stem = (value: string) => value.replace(/(ing|ed|es|s)$/i, '');
  return stem(left) === stem(right);
}

function referenceVocabulary(referenceAnswer?: string): string[] {
  if (!referenceAnswer) return [];
  return dedupe(referenceAnswer.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/)
    .filter((token) => token.length >= 5 && !REFERENCE_STOPWORDS.has(token)));
}

function closestReferenceWord(token: string, vocabulary: readonly string[]): string | undefined {
  const maxDistance = token.length >= 7 ? 2 : 1;
  let best: string | undefined;
  let bestDistance = maxDistance + 1;
  let tied = false;
  for (const candidate of vocabulary) {
    if (candidate === token) return undefined;
    if (Math.abs(candidate.length - token.length) > maxDistance) continue;
    if (sameStem(candidate, token)) continue;
    const distance = levenshtein(token, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      tied = false;
    } else if (distance === bestDistance) {
      tied = true;
    }
  }
  return best && !tied && bestDistance <= maxDistance ? best : undefined;
}

/** LLM 给出的校正文本是否可信：长度与用词与原文足够接近，排除整段改写/凭空扩写。 */
function isPlausibleCorrection(candidate: string, original: string): boolean {
  const a = candidate.trim();
  const b = original.trim();
  if (!a || !b) return false;
  const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, ' ').split(/\s+/).filter(Boolean);
  const A = tokens(a);
  const B = tokens(b);
  if (A.length < 2 || B.length < 2) return false;
  const ratio = A.length / B.length;
  if (ratio < 0.55 || ratio > 1.7) return false;
  const setA = new Set(A);
  const setB = new Set(B);
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union ? inter / union : 0;
  return jaccard >= 0.3;
}

/** 基于 LCS 的词级 diff，只输出“替换”对（heard→corrected），用于透明展示自动校正。 */
function diffTranscriptPairs(original: string, corrected: string): Array<{ heard: string; corrected: string }> {
  const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, ' ').split(/\s+/).filter(Boolean);
  const A = tokens(original);
  const B = tokens(corrected);
  const n = A.length;
  const m = B.length;
  if (n === 0 || m === 0) return [];
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = A[i] === B[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: Array<{ heard: string; corrected: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { i += 1; j += 1; continue; }
    let di = i;
    let dj = j;
    while (di < n && dj < m && A[di] !== B[dj]) {
      if (dp[di + 1]![dj]! >= dp[di]![dj + 1]!) di += 1; else dj += 1;
    }
    const heard = A.slice(i, di).join(' ');
    const correctedPart = B.slice(j, dj).join(' ');
    if (heard && correctedPart && heard !== correctedPart) out.push({ heard, corrected: correctedPart });
    i = di;
    j = dj;
  }
  return out.slice(0, 8);
}

/**
 * 结合题目参考答案与词级发音准确度核对语音识别结果。
 * 发音准确度过低说明可能确实是发音偏差，保留原文不做“纠正”。
 */
export function reviewTranscript(input: {
  transcript: string;
  words: readonly WordTimingInput[];
  referenceAnswer?: string;
  coverage?: ContentCoverage | null;
  llmCorrected?: string;
}): TranscriptReview {
  const original = input.transcript.trim();
  const corrections: TranscriptCorrection[] = [];
  if (!original) {
    return { original, corrected: original, corrections, note_zh: '没有可核对的识别文本。', topic_relevance: 'unclear' };
  }
  const llmCandidate = input.llmCorrected?.trim();
  const llmOk = Boolean(llmCandidate) && llmCandidate !== original && isPlausibleCorrection(llmCandidate!, original);
  let corrected = llmOk ? llmCandidate! : original;
  let applied = 0;

  for (const term of SUSPECTED_TERMS) {
    const match = corrected.match(term.pattern);
    const heard = match?.[0];
    if (!heard || applied >= 3) continue;
    const accuracy = phraseAccuracy(input.words, heard);
    if (typeof accuracy === 'number' && accuracy < CORRECTION_MIN_ACCURACY) {
      corrections.push({ heard, corrected: term.likely, reason_zh: `${term.note} 但该词发音准确度仅 ${Math.round(accuracy)}，为避免误改保留原样。`, applied: false });
      continue;
    }
    corrected = corrected.replace(term.pattern, matchCase(heard, term.likely));
    corrections.push({ heard, corrected: term.likely, reason_zh: term.note, applied: true });
    applied += 1;
  }

  const vocabulary = referenceVocabulary(input.referenceAnswer);
  if (vocabulary.length > 0 && applied < 3) {
    const candidates = corrected.match(/[A-Za-z][A-Za-z'-]{3,}/g) ?? [];
    for (const raw of candidates) {
      if (applied >= 3) break;
      const token = normalizeTranscriptToken(raw);
      if (!token || vocabulary.includes(token)) continue;
      const likely = closestReferenceWord(token, vocabulary);
      if (!likely) continue;
      const pattern = new RegExp(`\\b${escapeRegExp(raw)}\\b`);
      if (!pattern.test(corrected)) continue;
      const accuracy = wordAccuracy(input.words, token);
      if (typeof accuracy === 'number' && accuracy < CORRECTION_MIN_ACCURACY) {
        corrections.push({ heard: raw, corrected: likely, reason_zh: `参考答案中更可能是 ${likely}，但该词发音准确度仅 ${Math.round(accuracy)}，保留原样。`, applied: false });
        continue;
      }
      corrected = corrected.replace(pattern, matchCase(raw, likely));
      corrections.push({ heard: raw, corrected: likely, reason_zh: '结合题目与参考答案，原词疑似语音识别错误，已按语境更正。', applied: true });
      applied += 1;
    }
  }

  if (llmOk) {
    for (const pair of diffTranscriptPairs(original, corrected)) {
      if (corrections.length >= 8) break;
      corrections.push({ heard: pair.heard, corrected: pair.corrected, reason_zh: 'AI 按语境校正疑似语音识别误听。', applied: true });
    }
  }

  const skipped = corrections.filter((item) => !item.applied).length;
  const note = llmOk
    ? `已由 AI 按语境校对识别文本，修正不通顺的疑似误听${applied > 0 ? `，并结合题目核对调整 ${applied} 处` : ''}${skipped > 0 ? `；${skipped} 处因发音偏差较大保留原样` : ''}。`
    : applied > 0
      ? `已结合题目与参考答案核对识别结果，自动校正 ${applied} 处疑似误听${skipped > 0 ? `，${skipped} 处因发音偏差较大保留原样` : ''}。`
      : skipped > 0
        ? `已核对识别结果，${skipped} 处疑似误听因发音偏差较大保留原样。`
        : '已结合题目与参考答案核对识别结果，未发现需要调整的误听。';

  const spoken = new Set((corrected.match(/[A-Za-z][A-Za-z'-]{2,}/g) ?? []).map(normalizeTranscriptToken));
  const overlapCount = vocabulary.filter((word) => spoken.has(word)).length;
  const overlapRatio = vocabulary.length > 0 ? overlapCount / vocabulary.length : null;
  const hasCoverage = Boolean(input.coverage && input.coverage.total > 0);
  const offByCoverage = Boolean(input.coverage && input.coverage.total >= 2 && input.coverage.covered === 0);
  const offByKeywords = !hasCoverage && Boolean(overlapRatio !== null && vocabulary.length >= 4 && overlapRatio <= 0.08);
  const offTopic = offByCoverage || offByKeywords;
  const topicRelevance: TranscriptReview['topic_relevance'] = offTopic
    ? 'off_topic'
    : hasCoverage || overlapRatio !== null ? 'relevant' : 'unclear';
  const topicNote = offTopic
    ? '识别内容与本题参考答案或核心要点几乎无重合，可能为严重误听或答非所问，已按未完成内容处理。'
    : undefined;
  return {
    original, corrected, corrections: corrections.slice(0, 8), note_zh: note.slice(0, 280),
    topic_relevance: topicRelevance,
    ...(topicNote ? { topic_note_zh: topicNote } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Error fingerprints                                                  */
/* ------------------------------------------------------------------ */

export function errorFingerprint(type: string, correction: string): string {
  const normalized = correction.toLowerCase().replace(/[^a-z0-9+#]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${type}:${normalized}`;
}

/* ------------------------------------------------------------------ */
/* Analysis builder                                                    */
/* ------------------------------------------------------------------ */

export interface ScoresInput {
  overall: number | null;
  accuracy: number | null;
  fluency: number | null;
  completeness: number | null;
  prosody?: number | null;
}

export interface FluencyInput {
  wpm: number;
  articulationWpm: number;
  pauseCount: number;
  pauseMs: number;
  longestPauseMs: number;
  fillerCount: number;
  diagnosis: string;
}

export interface CoachErrorInput {
  type: 'part_of_speech' | 'collocation' | 'tense' | 'structure' | 'pronunciation' | 'word_choice';
  quote: string;
  correction: string;
  why_zh: string;
  chunk?: string;
  evidence: 'text' | 'audio' | 'unverified';
}

export interface ErrorHistoryEntry { occurrences: number; firstSeen: string | null }

export interface BuildAnalysisInput {
  questionType: QuestionType;
  round: number;
  transcript: string;
  referenceAnswer?: string;
  scores: ScoresInput | null;
  words: readonly WordTimingInput[];
  fluency: FluencyInput | null;
  coach: {
    ack: string;
    errors: readonly CoachErrorInput[];
    improved_answer_en: string;
    corrected_transcript?: string;
    analysis?: CoachAnalysis | null;
  };
  errorHistory?: Record<string, ErrorHistoryEntry>;
  generatedAt?: string;
}

const GRAMMAR_ERROR_TYPES = new Set(['tense', 'structure', 'part_of_speech']);
const VOCAB_ERROR_TYPES = new Set(['collocation', 'word_choice', 'part_of_speech']);
const LEVEL_TO_SCORE: Record<AnalysisLevel, number | null> = { strong: 90, on_track: 72, needs_work: 55, not_assessed: null };

function levelFromScore(score: number | null | undefined): AnalysisLevel {
  if (typeof score !== 'number') return 'not_assessed';
  if (score >= 85) return 'strong';
  if (score >= 70) return 'on_track';
  return 'needs_work';
}

function levelFromErrors(count: number): AnalysisLevel {
  if (count === 0) return 'strong';
  if (count === 1) return 'on_track';
  return 'needs_work';
}

interface DimensionEvidence {
  coverage: ContentCoverage | null;
  errors: AnalysisError[];
  scores: ScoresInput | null;
  fluency: FluencyInput | null;
  textFluency: TextFluency;
  words: readonly WordTimingInput[];
  chunks: Array<z.infer<typeof chunkUsageSchema>>;
  communication: Array<z.infer<typeof communicationCheckSchema>>;
  technicalNotes: number;
  coachLevels: Map<AnalysisDimension, { level: 'strong' | 'on_track' | 'needs_work'; note: string }>;
}

function assessDimension(dimension: AnalysisDimension, focus: 'primary' | 'secondary', evidence: DimensionEvidence): DimensionAssessment {
  const coach = evidence.coachLevels.get(dimension);
  const grammarCount = evidence.errors.filter((error) => GRAMMAR_ERROR_TYPES.has(error.type)).length;
  const vocabCount = evidence.errors.filter((error) => VOCAB_ERROR_TYPES.has(error.type)).length;
  const coverageRatio = evidence.coverage && evidence.coverage.total > 0
    ? evidence.coverage.covered / evidence.coverage.total
    : null;
  const usedChunks = evidence.chunks.filter((chunk) => chunk.used);
  const achievedGoals = evidence.communication.filter((goal) => goal.achieved).length;

  let level: AnalysisLevel = 'not_assessed';
  let note = '';
  switch (dimension) {
    case 'content': {
      const score = evidence.scores?.completeness ?? (coverageRatio === null ? null : coverageRatio * 100);
      level = levelFromScore(score);
      note = coverageRatio === null
        ? (score === null ? '本次内容信息不足，未做完整度判断。' : `内容完整度得分 ${Math.round(score)}。`)
        : `核心观点覆盖 ${evidence.coverage!.covered}/${evidence.coverage!.total}。`;
      break;
    }
    case 'grammar':
      level = levelFromErrors(grammarCount);
      note = grammarCount === 0 ? '未发现明显语法错误。' : `发现 ${grammarCount} 个语法问题，优先修正高频项。`;
      break;
    case 'vocabulary':
      level = levelFromErrors(vocabCount);
      note = vocabCount === 0 ? '词汇与搭配基本自然。' : `有 ${vocabCount} 处词汇或搭配可更自然。`;
      break;
    case 'fluency': {
      const score = evidence.scores?.fluency ?? null;
      if (typeof score === 'number' && score > 0) level = levelFromScore(score);
      else if (evidence.fluency && evidence.fluency.diagnosis !== 'insufficient_data') {
        level = evidence.fluency.wpm >= 110 ? 'strong' : evidence.fluency.wpm >= 80 ? 'on_track' : 'needs_work';
      } else {
        const text = evidence.textFluency;
        if (text.word_count >= 8) {
          const issues = text.repetitions.length + text.restarts.length + text.incomplete_sentences
            + (text.filler_count >= 2 ? 1 : 0) + text.overused_connectors.length;
          level = text.coherence === 'clear' && issues === 0 ? 'strong' : issues <= 2 ? 'on_track' : 'needs_work';
          note = `文本侧：${text.word_count} 词，重复 ${text.repetitions.length} 处，重启 ${text.restarts.length} 处，填充词 ${text.filler_count} 个。`;
        }
      }
      if (!note) {
        note = evidence.fluency && evidence.fluency.wpm > 0
          ? `语速 ${Math.round(evidence.fluency.wpm)} wpm，停顿 ${evidence.fluency.pauseCount} 次，填充词 ${evidence.fluency.fillerCount} 个。`
          : '缺少可量化的语音流利度数据。';
      }
      break;
    }
    case 'pronunciation': {
      if (!evidence.words.length) {
        level = 'not_assessed';
        note = '暂无语音评估数据，仅能标记疑似误听词。';
      } else if (typeof evidence.scores?.accuracy === 'number') {
        level = levelFromScore(evidence.scores.accuracy);
        const low = evidence.words.filter((word) => typeof word.accuracy === 'number' && word.accuracy < 60).length;
        note = low > 0 ? `发音得分 ${Math.round(evidence.scores.accuracy)}，${low} 个单词低于 60 分。` : `发音得分 ${Math.round(evidence.scores.accuracy)}。`;
      } else {
        level = 'not_assessed';
        note = '本次没有音素级评分。';
      }
      break;
    }
    case 'chunks':
      if (usedChunks.length > 0) {
        level = usedChunks.every((chunk) => chunk.level >= 4) ? 'strong' : usedChunks.some((chunk) => chunk.level >= 3) ? 'on_track' : 'needs_work';
        note = `主动使用 ${usedChunks.length} 个语块。`;
      } else if (evidence.chunks.length > 0) {
        level = 'needs_work';
        note = '本轮没有主动复现目标语块。';
      } else {
        level = 'not_assessed';
        note = '本轮没有可跟踪的语块。';
      }
      break;
    case 'communication':
      if (evidence.communication.length > 0) {
        const ratio = achievedGoals / evidence.communication.length;
        level = ratio === 1 ? 'strong' : ratio >= 0.5 ? 'on_track' : 'needs_work';
        note = `沟通目标完成 ${achievedGoals}/${evidence.communication.length}。`;
      } else {
        level = 'not_assessed';
        note = '本题没有设置沟通目标检查。';
      }
      break;
    case 'technical': {
      const technicalLevel = coach?.level ?? (coverageRatio === null ? 'not_assessed' : coverageRatio >= 0.75 ? 'strong' : coverageRatio >= 0.5 ? 'on_track' : 'needs_work');
      level = technicalLevel;
      note = evidence.technicalNotes > 0 ? `补充了 ${evidence.technicalNotes} 条技术要点。` : '本轮没有额外的技术内容反馈。';
      break;
    }
  }
  if (coach) {
    level = coach.level;
    note = coach.note || note;
  }
  return {
    dimension, focus, level,
    score: level === 'not_assessed' ? (dimension === 'content' && typeof evidence.scores?.completeness === 'number' ? Math.round(evidence.scores.completeness) : null) : LEVEL_TO_SCORE[level],
    note_zh: note,
  };
}

function completionAchieved(type: QuestionType, input: {
  wordCount: number;
  errors: AnalysisError[];
  dimensions: DimensionAssessment[];
  coverage: ContentCoverage | null;
  chunks: Array<z.infer<typeof chunkUsageSchema>>;
  communication: Array<z.infer<typeof communicationCheckSchema>>;
}): boolean {
  if (type === 'warmup') return input.wordCount > 0;
  // 只要教练标出了需要改正的错误，就判定本轮未完成，触发再练一轮（warmup 为单轮题型除外）。
  if (input.errors.length > 0) return false;
  const levelOf = (dimension: AnalysisDimension) => input.dimensions.find((item) => item.dimension === dimension)?.level ?? 'not_assessed';
  switch (type) {
    case 'chunk_retest': {
      const used = input.chunks.filter((chunk) => chunk.used);
      if (used.length === 0) return input.errors.length === 0;
      return used.every((chunk) => chunk.level >= 3);
    }
    case 'grammar_drill':
      return input.errors.every((error) => !GRAMMAR_ERROR_TYPES.has(error.type));
    case 'fluency_drill':
      return levelOf('fluency') !== 'needs_work';
    case 'daily_conversation':
    case 'workplace_dialogue':
      return input.communication.length > 0
        ? input.communication.every((goal) => goal.achieved)
        : input.errors.length === 0;
    case 'technical_interview': {
      const coverageRatio = input.coverage && input.coverage.total > 0 ? input.coverage.covered / input.coverage.total : 1;
      return coverageRatio >= 0.75 && levelOf('technical') !== 'needs_work';
    }
  }
}

function buildScoreSummary(
  scores: ScoresInput | null,
  dimensions: DimensionAssessment[],
  review: TranscriptReview,
): ScoreSummary | null {
  const speech = typeof scores?.overall === 'number' ? Math.round(scores.overall) : null;
  const expressionValues = dimensions
    .filter((item) => item.dimension !== 'pronunciation' && item.dimension !== 'fluency')
    .map((item) => item.score)
    .filter((value): value is number => typeof value === 'number');
  const expression = expressionValues.length > 0
    ? Math.round(expressionValues.reduce((sum, value) => sum + value, 0) / expressionValues.length)
    : null;
  const offTopic = review.topic_relevance === 'off_topic';
  const penalty = offTopic ? 15 : 0;
  const base = speech !== null && expression !== null
    ? Math.round(speech * 0.5 + expression * 0.5)
    : speech ?? expression;
  if (base === null) return null;
  const notes: string[] = [];
  if (speech !== null && expression !== null) {
    notes.push(`综合得分 = 语音表现 ${speech} × 50% + 内容与表达 ${expression} × 50%。`);
  } else if (speech !== null) {
    notes.push('本次仅返回语音评测分，未计入内容与表达。');
  } else {
    notes.push('本次没有语音评测分，仅按内容与表达计算。');
  }
  if (offTopic) notes.push(`识别内容与题目相关性过低，已扣 ${penalty} 分。`);
  return {
    speech_overall: speech,
    expression_score: expression,
    final_overall: Math.max(0, Math.min(100, base - penalty)),
    off_topic_penalty: penalty,
    note_zh: notes.join(''),
  };
}

export function buildAttemptAnalysis(input: BuildAnalysisInput): AttemptAnalysis {
  const history = input.errorHistory ?? {};
  const errors: AnalysisError[] = input.coach.errors.map((error) => {
    const fingerprint = errorFingerprint(error.type, error.correction);
    const prior = history[fingerprint];
    const recurring = Boolean(prior && prior.occurrences > 0);
    return {
      type: error.type, quote: error.quote, correction: error.correction, why_zh: error.why_zh,
      ...(error.chunk ? { chunk: error.chunk } : {}),
      evidence: error.evidence,
      severity: recurring || error.type === 'structure' || error.type === 'tense' ? 'p0' : 'p1',
      recurring,
      occurrences: prior?.occurrences ?? 0,
      first_seen_at: prior?.firstSeen ?? null,
    };
  });
  const coachAnalysis = input.coach.analysis ?? null;
  const coverage: ContentCoverage | null = coachAnalysis?.content_points?.length
    ? {
      covered: coachAnalysis.content_points.filter((point) => point.covered).length,
      total: coachAnalysis.content_points.length,
      points: coachAnalysis.content_points,
    }
    : null;
  const transcriptReview = reviewTranscript({
    transcript: input.transcript, words: input.words, referenceAnswer: input.referenceAnswer, coverage,
    llmCorrected: input.coach.corrected_transcript,
  });
  // 下游文本分析以校正后的文本为准，避免把 ASR 误听当成用户的真实表达。
  const displayTranscript = transcriptReview.corrected || input.transcript;
  const textFluency = analyzeTextFluency(displayTranscript);
  const pronunciation = analyzePronunciation(input.words, displayTranscript);
  const chunks = new Map<string, { chunk: string; meaning_zh?: string; level: number; used: boolean; note_zh?: string }>();
  for (const chunk of coachAnalysis?.chunks ?? []) {
    chunks.set(chunk.chunk.toLowerCase(), chunk);
  }
  for (const error of errors) {
    if (!error.chunk) continue;
    const key = error.chunk.toLowerCase();
    if (!chunks.has(key)) chunks.set(key, { chunk: error.chunk, level: 2, used: false, note_zh: '建议练习的固定表达' });
  }
  const chunkList = [...chunks.values()].slice(0, 8);
  const communication = coachAnalysis?.communication_goals ?? [];
  const technicalNotes = coachAnalysis?.technical_notes ?? [];
  const followupQuestions = coachAnalysis?.followup_questions ?? [];
  const coachLevels = new Map<AnalysisDimension, { level: 'strong' | 'on_track' | 'needs_work'; note: string }>();
  for (const item of coachAnalysis?.dimensions ?? []) {
    coachLevels.set(item.dimension, { level: item.level, note: item.note_zh });
  }
  const evidence: DimensionEvidence = {
    coverage, errors, scores: input.scores, fluency: input.fluency, textFluency,
    words: input.words, chunks: chunkList, communication, technicalNotes: technicalNotes.length, coachLevels,
  };
  const dimensions = dimensionsFor(input.questionType).map(({ dimension, focus }) => assessDimension(dimension, focus, evidence));
  const policy = completionPolicy(input.questionType);
  const achieved = completionAchieved(input.questionType, {
    wordCount: textFluency.word_count, errors, dimensions, coverage, chunks: chunkList, communication,
  });
  const nextStep: 'retry' | 'next' = achieved || input.round >= policy.maxRounds ? 'next' : 'retry';
  const focusLabel = dimensions.find((item) => item.focus === 'primary')?.dimension;
  const reason = achieved ? `${QUESTION_TYPE_LABELS[input.questionType]}达到本轮完成标准。`
    : input.round >= policy.maxRounds ? `${QUESTION_TYPE_LABELS[input.questionType]}已到 ${policy.maxRounds} 轮上限，未掌握内容会进入复习。`
      : `${QUESTION_TYPE_LABELS[input.questionType]}还需针对${focusLabel ? DIMENSION_LABELS[focusLabel] : '核心目标'}再练一轮。`;

  return attemptAnalysisSchema.parse({
    version: 1,
    question_type: input.questionType,
    dimensions,
    content_coverage: coverage,
    errors,
    chunks: chunkList,
    text_fluency: textFluency,
    pronunciation,
    transcript_review: transcriptReview,
    score_summary: buildScoreSummary(input.scores, dimensions, transcriptReview) ?? undefined,
    communication,
    technical: { notes: technicalNotes, followup_questions: followupQuestions },
    positives: coachAnalysis?.positives ?? [],
    rule_explanation_zh: coachAnalysis?.rule_explanation_zh ?? errors[0]?.why_zh ?? null,
    fluency_tip_zh: coachAnalysis?.fluency_tip_zh ?? null,
    improved_answer_en: input.coach.improved_answer_en,
    completion: {
      achieved, reason_zh: reason, round: input.round,
      max_rounds: policy.maxRounds, policy_zh: policy.labelZh,
    },
    next_step: nextStep,
    generated_at: input.generatedAt ?? new Date().toISOString(),
  });
}

/* ------------------------------------------------------------------ */
/* L1 feedback & L2 round comparison                                   */
/* ------------------------------------------------------------------ */

/** 用具体证据（词数、错误、发音低分词、亮点）生成中文整体评价，避免空泛的英文套话。 */
export function composeOverallZh(analysis: AttemptAnalysis): string {
  const parts: string[] = [analysis.completion.reason_zh];
  const scoreSummary = analysis.score_summary;
  if (scoreSummary?.final_overall !== null && scoreSummary?.final_overall !== undefined) {
    const breakdown = scoreSummary.speech_overall !== null && scoreSummary.expression_score !== null
      ? `（语音 ${scoreSummary.speech_overall} / 内容与表达 ${scoreSummary.expression_score}）`
      : '';
    parts.push(`综合得分 ${scoreSummary.final_overall} 分${breakdown}。`);
    if (scoreSummary.off_topic_penalty > 0) parts.push(`识别内容与题目相关性过低，已扣 ${scoreSummary.off_topic_penalty} 分。`);
  }
  const text = analysis.text_fluency;
  if (text.word_count > 0) {
    const facts = [`共 ${text.word_count} 词`, `平均每句 ${text.avg_sentence_words} 词`];
    if (text.filler_count > 0) facts.push(`填充词 ${text.filler_count} 个`);
    if (text.repetitions.length > 0) facts.push(`重复 ${text.repetitions.length} 处`);
    if (text.restarts.length > 0) facts.push(`重启 ${text.restarts.length} 处`);
    parts.push(`本次回答${facts.join('，')}。`);
  }
  if (analysis.positives.length > 0) {
    parts.push(`值得保留的表达：${analysis.positives.slice(0, 2).join('；')}。`);
  }
  const topError = [...analysis.errors]
    .sort((left, right) => (left.severity === right.severity ? 0 : left.severity === 'p0' ? -1 : 1))[0];
  if (topError) {
    parts.push(`最优先修正「${topError.quote}」→「${topError.correction}」：${topError.why_zh}`);
  } else {
    const primary = analysis.dimensions.filter((item) => item.focus === 'primary');
    const nextFocus = primary.find((item) => item.level === 'needs_work') ?? primary.find((item) => item.level === 'on_track');
    if (nextFocus?.note_zh) parts.push(`下一步重点：${nextFocus.note_zh}`);
  }
  if (analysis.pronunciation.available) {
    const lowWords = analysis.pronunciation.low_score_words.slice(0, 3).map((item) => item.word);
    if (lowWords.length > 0) parts.push(`发音上可先跟读 ${lowWords.join('、')}。`);
  }
  return parts.join('');
}

export function buildL1Feedback(input: { ack: string; analysis: AttemptAnalysis }): L1Feedback {
  const { analysis } = input;
  const nextLabel = analysis.next_step === 'next'
    ? '进入下一题或场景追问'
    : `再练一轮（第 ${Math.min(analysis.completion.round + 1, analysis.completion.max_rounds)}/${analysis.completion.max_rounds} 轮）`;
  return {
    overall_en: input.ack || 'Answer received.',
    overall_zh: composeOverallZh(analysis),
    dimensions: analysis.dimensions.slice(0, 4),
    positives: analysis.positives.slice(0, 3),
    key_errors: [...analysis.errors]
      .sort((left, right) => (left.severity === right.severity ? 0 : left.severity === 'p0' ? -1 : 1))
      .slice(0, 2),
    rule_explanation_zh: analysis.rule_explanation_zh,
    improved_answer_en: analysis.improved_answer_en,
    chunks: analysis.chunks.filter((chunk) => chunk.used || chunk.level >= 3).slice(0, 4),
    fluency_tip_zh: analysis.fluency_tip_zh,
    technical_notes: analysis.technical.notes.slice(0, 3),
    next: {
      action: analysis.next_step,
      label_zh: nextLabel,
      round: analysis.completion.round,
      max_rounds: analysis.completion.max_rounds,
    },
  };
}

export function targetSecondsForRound(type: QuestionType, attemptNo: number): number | null {
  if (type !== 'fluency_drill' && type !== 'technical_interview') return null;
  return [60, 45, 30][attemptNo - 1] ?? null;
}

/** 每题每一轮的建议作答时长；流利度与技术题按 60–45–30 压缩。 */
export function suggestedSecondsForRound(type: QuestionType, round: number): number | null {
  if (!Number.isInteger(round) || round < 1) return null;
  const table: Record<QuestionType, number[]> = {
    fluency_drill: [60, 45, 30],
    technical_interview: [60, 45, 30],
    workplace_dialogue: [90, 60, 45],
    grammar_drill: [90, 60, 45],
    daily_conversation: [60, 45],
    chunk_retest: [45, 35],
    warmup: [45],
  };
  return table[type][round - 1] ?? null;
}

export interface RoundSnapshot {
  round: number;
  attemptId: string;
  transcript: string;
  wordCount: number;
  targetSeconds: number | null;
  contentCovered: number | null;
  contentTotal: number | null;
  errors: readonly AnalysisError[];
  fluency: FluencyInput | null;
}

export interface RoundComparisonView {
  rounds: RoundSnapshot[];
  corrections: Array<{ quote: string; correction: string; firstRound: number; lastRound: number; corrected: boolean }>;
  wordCountDeltaPct: number | null;
  contentRetention: number | null;
}

function containsQuote(transcript: string, quote: string): boolean {
  const normalized = quote.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return false;
  return transcript.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').includes(normalized);
}

export function compareRounds(rounds: readonly RoundSnapshot[]): RoundComparisonView {
  const ordered = [...rounds].sort((left, right) => left.round - right.round);
  const corrections = new Map<string, { quote: string; correction: string; firstRound: number; lastRound: number; corrected: boolean }>();
  for (const round of ordered) {
    for (const error of round.errors) {
      const key = errorFingerprint(error.type, error.correction);
      const existing = corrections.get(key);
      if (existing) existing.lastRound = Math.max(existing.lastRound, round.round);
      else corrections.set(key, { quote: error.quote, correction: error.correction, firstRound: round.round, lastRound: round.round, corrected: false });
    }
  }
  for (const [key, item] of corrections) {
    const later = ordered.filter((round) => round.round > item.firstRound);
    item.corrected = later.length > 0
      && item.lastRound === item.firstRound
      && later.every((round) => !round.errors.some((error) => errorFingerprint(error.type, error.correction) === key) && !containsQuote(round.transcript, item.quote));
  }
  const first = ordered[0];
  const last = ordered.at(-1);
  const wordCountDeltaPct = first && last && first.wordCount > 0
    ? Math.round(((last.wordCount - first.wordCount) / first.wordCount) * 1000) / 10
    : null;
  const contentRetention = last && last.contentTotal && last.contentTotal > 0 && typeof last.contentCovered === 'number'
    ? Math.round((last.contentCovered / last.contentTotal) * 100)
    : null;
  return { rounds: ordered, corrections: [...corrections.values()], wordCountDeltaPct, contentRetention };
}
