import {
  coachAnalysisSchema, coachTurnSchema,
  type CoachAnalysis, type CoachError, type CoachOutput, type CoachTurn, type Objective, type SessionMode,
} from '@spoken/domain';

export interface CoachRequest {
  mode: SessionMode;
  promptEn: string;
  referenceAnswer?: string;
  objective: Objective;
  transcript: string;
  transcriptSource: 'revised' | 'raw';
  hasAudioAssessment: boolean;
  recentSummaries?: string[];
  questionType?: string;
  scores?: { overall: number | null; accuracy: number | null; fluency: number | null; completeness: number | null } | null;
  fluency?: { wpm: number; pauseCount: number; fillerCount: number } | null;
  lowScoreWords?: string[];
}

export interface CoachProvider {
  readonly name: string;
  coach(request: CoachRequest): Promise<CoachOutput>;
}

export class TemplateCoach implements CoachProvider {
  readonly name = 'template';
  constructor(private readonly fallback = false, private readonly fallbackReason?: CoachOutput['fallbackReason']) {}

  async coach(request: CoachRequest): Promise<CoachOutput> {
    const errors: CoachError[] = [];
    let improved = request.transcript.trim();
    if (/\b(yesterday|last\s+(week|month|year))\b/i.test(improved) && /\bI\s+go\b/i.test(improved)) {
      errors.push({ type: 'tense', quote: 'I go', correction: 'I went', why_zh: '过去时间需要用动词过去式。', chunk: 'I went', evidence: 'text' });
      improved = improved.replace(/\bI\s+go\b/i, 'I went');
    }
    if (/\bdiscuss\s+about\b/i.test(improved)) {
      errors.push({ type: 'collocation', quote: 'discuss about', correction: 'discuss', why_zh: 'discuss 是及物动词，后直接接讨论内容。', chunk: 'discuss the issue', evidence: 'text' });
      improved = improved.replace(/\bdiscuss\s+about\b/gi, 'discuss');
    }
    if (errors.length === 0 && request.mode === 'interview' && !/\b(result|outcome|recovered|improved|reduced|increased)\b/i.test(improved)) {
      errors.push({ type: 'structure', quote: improved.slice(0, 120) || 'Answer', correction: 'Add a confirmed result, or explicitly say that the result is still pending.', why_zh: '面试回答需区分已确认结果与待确认结果，不要虚构数据。', evidence: 'text' });
      if (errors.length > 2) errors.length = 2;
    }
    const errorDimension = errors[0]?.type === 'tense' || errors[0]?.type === 'structure'
      ? 'grammar' as const
      : errors[0]?.type === 'pronunciation' ? 'pronunciation' as const : 'vocabulary' as const;
    const chunkMeanings: Record<string, string> = {
      'I went': '我去了（过去时）',
      'discuss the issue': '讨论这个问题',
    };
    const analysis: CoachAnalysis = {
      ...(errors.length
        ? { dimensions: [{ dimension: errorDimension, level: 'needs_work' as const, note_zh: errors[0]!.why_zh }] }
        : { dimensions: [{ dimension: 'grammar' as const, level: 'strong' as const, note_zh: '未发现明显语法错误。' }] }),
      positives: errors.length ? [] : ['表达完整，回应了题目核心。'],
      chunks: errors.flatMap((error) => error.chunk
        ? [{ chunk: error.chunk, meaning_zh: chunkMeanings[error.chunk] ?? '常用表达，建议在回答中主动使用。', level: 2, used: false, note_zh: '建议练习的固定表达' }]
        : []),
      ...(request.mode === 'conversation'
        ? { communication_goals: [{ goal: 'Respond to the request', goal_zh: '回应对方请求', achieved: true }] }
        : {}),
      ...(request.mode === 'interview'
        ? {
          technical_notes: [{ label_zh: '技术深度', note_zh: '补充具体指标、失败场景与验证方式，避免只描述流程。' }],
          followup_questions: ['Can you explain how you validated the fix?'],
        }
        : {}),
      fluency_tip_zh: '先用短句把核心观点说完，再补充细节。',
      ...(errors[0]?.why_zh ? { rule_explanation_zh: errors[0].why_zh } : {}),
    };
    const turn: CoachTurn = {
      ack: errors.length ? 'Your main idea is clear. Improve one precise point in the next answer.' : 'Your answer is clear and responds to the question.',
      errors: errors.slice(0, 2), improved_answer_en: improved.slice(0, 1000) || 'No transcript was provided.',
      corrected_transcript: request.transcript.trim(),
      ...(request.mode === 'conversation' ? { role_reply_en: 'Thank you for explaining that.' } : {}),
      ...(request.mode === 'interview' ? { star_feedback: { missing: /\b(result|outcome|recovered|improved|reduced|increased)\b/i.test(improved) ? [] : ['result'], pending_result: !/\b(result|outcome|recovered|improved|reduced|increased)\b/i.test(improved) } } : {}),
      next_action: errors.length ? 'reanswer_same_question' : 'next_question', mastery: errors.length ? 'shaky' : 'stable',
      analysis,
    };
    return { ...turn, provider: this.name, fallback: this.fallback, ...(this.fallbackReason ? { fallbackReason: this.fallbackReason } : {}) };
  }
}

const ERROR_TYPES = ['part_of_speech', 'collocation', 'tense', 'structure', 'pronunciation', 'word_choice'];
const NEXT_ACTIONS = ['reanswer_same_question', 'answer_followup', 'next_question', 'finish_day'];
const EVIDENCE = ['text', 'audio', 'unverified'];

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const DIMENSION_ALIASES: Record<string, string> = {
  content: 'content', content_completeness: 'content', completeness: 'content',
  grammar: 'grammar', grammar_accuracy: 'grammar',
  vocabulary: 'vocabulary', vocabulary_naturalness: 'vocabulary', lexical: 'vocabulary', word_choice: 'vocabulary',
  fluency: 'fluency', pronunciation: 'pronunciation', chunk: 'chunks', chunks: 'chunks', chunk_mastery: 'chunks',
  communication: 'communication', communication_skills: 'communication',
  technical: 'technical', technical_accuracy: 'technical', technical_depth: 'technical',
};
const LEVEL_ALIASES: Record<string, 'strong' | 'on_track' | 'needs_work'> = {
  strong: 'strong', good: 'strong', excellent: 'strong', stable: 'strong',
  on_track: 'on_track', ok: 'on_track', fair: 'on_track', basic: 'on_track', acceptable: 'on_track',
  needs_work: 'needs_work', weak: 'needs_work', poor: 'needs_work', shaky: 'needs_work',
};

function clampNumber(value: unknown, minimum: number, maximum: number): number | undefined {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return undefined;
  return Math.min(maximum, Math.max(minimum, Math.round(parsed)));
}

/** 把模型常见的字段漂移归一化为 CoachAnalysis；无法识别时返回 undefined。 */
function normalizeAnalysis(raw: unknown): CoachAnalysis | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const dimensionSource: Array<Record<string, unknown>> = Array.isArray(source.dimensions)
    ? source.dimensions.map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}))
    : source.dimensions && typeof source.dimensions === 'object'
      ? Object.entries(source.dimensions as Record<string, unknown>).map(([dimension, value]) => ({
        dimension, ...(value && typeof value === 'object' ? value as Record<string, unknown> : { note_zh: value }),
      }))
      : [];
  const dimensions = dimensionSource.map((item) => {
    const dimension = DIMENSION_ALIASES[asText(item.dimension).toLowerCase()];
    const level = LEVEL_ALIASES[asText(item.level).toLowerCase()];
    if (!dimension || !level) return undefined;
    return { dimension, level, note_zh: asText(item.note_zh) || asText(item.note) };
  }).filter((item): item is { dimension: string; level: 'strong' | 'on_track' | 'needs_work'; note_zh: string } => Boolean(item));

  const contentPoints = (Array.isArray(source.content_points) ? source.content_points : Array.isArray(source.contentPoints) ? source.contentPoints : [])
    .map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}))
    .map((item) => ({
      label_en: asText(item.label_en) || asText(item.point_en) || asText(item.label),
      ...(asText(item.label_zh) ? { label_zh: asText(item.label_zh) } : {}),
      covered: Boolean(item.covered),
      ...(asText(item.note_zh) ? { note_zh: asText(item.note_zh) } : {}),
    }))
    .filter((item) => item.label_en);

  const chunks = (Array.isArray(source.chunks) ? source.chunks : [])
    .map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}))
    .map((item) => {
      const level = clampNumber(item.level ?? item.mastery_level, 1, 6) ?? 1;
      const meaning = asText(item.meaning_zh) || asText(item.meaning) || asText(item.translation_zh);
      return {
        chunk: asText(item.chunk) || asText(item.text) || asText(item.expression),
        ...(meaning ? { meaning_zh: meaning.slice(0, 120) } : {}),
        level,
        used: Boolean(item.used ?? item.actively_used),
        ...(asText(item.note_zh) ? { note_zh: asText(item.note_zh) } : {}),
      };
    })
    .filter((item) => item.chunk);

  const communicationGoals = (Array.isArray(source.communication_goals) ? source.communication_goals : [])
    .map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}))
    .map((item) => ({
      goal: asText(item.goal) || asText(item.name),
      ...(asText(item.goal_zh) ? { goal_zh: asText(item.goal_zh) } : {}),
      achieved: Boolean(item.achieved),
      ...(asText(item.note_zh) ? { note_zh: asText(item.note_zh) } : {}),
    }))
    .filter((item) => item.goal);

  const technicalNotes = (Array.isArray(source.technical_notes) ? source.technical_notes : [])
    .map((item) => typeof item === 'string'
      ? { label_zh: '技术补充', note_zh: item }
      : item && typeof item === 'object'
        ? { label_zh: asText((item as Record<string, unknown>).label_zh) || '技术补充', note_zh: asText((item as Record<string, unknown>).note_zh) || asText((item as Record<string, unknown>).note) }
        : { label_zh: '', note_zh: '' })
    .filter((item) => item.label_zh && item.note_zh);

  const followupQuestions = (Array.isArray(source.followup_questions) ? source.followup_questions : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, 4);
  const positives = (Array.isArray(source.positives) ? source.positives : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, 3);
  const ruleExplanation = asText(source.rule_explanation_zh) || asText(source.rule_explanation);
  const fluencyTip = asText(source.fluency_tip_zh) || asText(source.fluency_tip);

  const result = {
    ...(dimensions.length ? { dimensions } : {}),
    ...(contentPoints.length ? { content_points: contentPoints } : {}),
    ...(chunks.length ? { chunks } : {}),
    ...(communicationGoals.length ? { communication_goals: communicationGoals } : {}),
    ...(technicalNotes.length ? { technical_notes: technicalNotes } : {}),
    ...(followupQuestions.length ? { followup_questions: followupQuestions } : {}),
    ...(positives.length ? { positives } : {}),
    ...(ruleExplanation ? { rule_explanation_zh: ruleExplanation } : {}),
    ...(fluencyTip ? { fluency_tip_zh: fluencyTip } : {}),
  };
  const parsed = coachAnalysisSchema.safeParse(result);
  return parsed.success && Object.keys(parsed.data).length > 0 ? parsed.data : undefined;
}

/** 参考答案只允许在原文上轻度润色；明显扩写时退回原文，避免生成超出用户表达的范文。 */
function limitAnswerExpansion(candidate: string, transcript: string): string {
  const cleaned = candidate.trim();
  const source = transcript.trim();
  if (!cleaned) return source.slice(0, 1000);
  if (!source) return cleaned.slice(0, 1000);
  const sourceWords = source.split(/\s+/).filter(Boolean).length;
  const candidateWords = cleaned.split(/\s+/).filter(Boolean).length;
  const maxWords = Math.max(sourceWords + 8, Math.round(sourceWords * 1.5));
  return (candidateWords > maxWords ? source : cleaned).slice(0, 1000);
}

/**
 * 校正识别文本的护栏：只接受与原文长度/用词接近的 proofread 版本，
 * 防止模型把用户回答改写成范文或凭空扩写。不达标时退回原文（不做校正）。
 */
function limitTranscriptCorrection(candidate: string, transcript: string): string {
  const cleaned = candidate.trim().slice(0, 3000);
  const source = transcript.trim();
  if (!cleaned || !source) return source;
  const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, ' ').split(/\s+/).filter(Boolean);
  const A = tokens(cleaned);
  const B = tokens(source);
  if (A.length < 2 || B.length < 2) return source;
  const ratio = A.length / B.length;
  if (ratio < 0.55 || ratio > 1.7) return source;
  const setA = new Set(A);
  const setB = new Set(B);
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union ? inter / union : 0;
  return jaccard >= 0.3 ? cleaned : source;
}

/** 模型常漂移字段名与枚举，先归一化再用 schema 校验，避免整段反馈被丢弃。 */
function normalizeTurn(input: unknown, request: CoachRequest): unknown {
  if (!input || typeof input !== 'object') return input;
  const raw = input as Record<string, unknown>;
  const fallbackEvidence = request.hasAudioAssessment ? 'audio' : 'unverified';
  const errors = (Array.isArray(raw.errors) ? raw.errors : [])
    .map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}))
    .map((item) => ({
      type: ERROR_TYPES.includes(asText(item.type)) ? asText(item.type) : 'word_choice',
      quote: asText(item.quote),
      correction: asText(item.correction),
      why_zh: asText(item.why_zh).slice(0, 160),
      ...(asText(item.chunk) ? { chunk: asText(item.chunk) } : {}),
      evidence: EVIDENCE.includes(asText(item.evidence)) ? asText(item.evidence) : fallbackEvidence,
    }))
    .filter((item) => item.quote && item.correction)
    .slice(0, 2);
  const star = raw.star_feedback && typeof raw.star_feedback === 'object' ? raw.star_feedback as Record<string, unknown> : null;
  const analysis = normalizeAnalysis(raw.analysis ?? raw);
  return {
    ack: asText(raw.ack) || asText(raw.summary) || '已收到这次回答，下面给出一个优先改进点。',
    errors,
    improved_answer_en: limitAnswerExpansion(asText(raw.improved_answer_en), request.transcript),
    corrected_transcript: limitTranscriptCorrection(asText(raw.corrected_transcript), request.transcript),
    ...(asText(raw.role_reply_en) ? { role_reply_en: asText(raw.role_reply_en) } : {}),
    ...(asText(raw.followup_question_en) ? { followup_question_en: asText(raw.followup_question_en) } : {}),
    ...(asText(raw.next_question_en) ? { next_question_en: asText(raw.next_question_en) } : {}),
    ...(Array.isArray(raw.next_question_reference_points)
      ? { next_question_reference_points: raw.next_question_reference_points.filter((point) => typeof point === 'string').slice(0, 4) }
      : {}),
    ...(star ? {
      star_feedback: {
        missing: Array.isArray(star.missing)
          ? star.missing.filter((item) => ['situation', 'task', 'action', 'result'].includes(String(item)))
          : [],
        pending_result: Boolean(star.pending_result),
      },
    } : {}),
    next_action: NEXT_ACTIONS.includes(asText(raw.next_action))
      ? asText(raw.next_action)
      : (errors.length ? 'reanswer_same_question' : 'next_question'),
    ...(['shaky', 'stable'].includes(asText(raw.mastery)) ? { mastery: asText(raw.mastery) } : {}),
    ...(analysis ? { analysis } : {}),
  };
}

export class OpenAICompatibleCoach implements CoachProvider {
  readonly name = 'openai';
  constructor(private readonly config: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }) {}

  async coach(request: CoachRequest): Promise<CoachOutput> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
          headers: { authorization: `Bearer ${this.config.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: this.config.model, temperature: 0.2, response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: 'You are an English speaking coach. Return one JSON object only. The server controls flow and objectives. Give at most two errors and exactly one next_action. Never invent interview results. Pronunciation evidence must be audio when assessment exists, otherwise unverified. improved_answer_en must be a lightly polished version of the original answer: keep the same ideas, structure, length and level; fix grammar, word choice and flow only; do not add new information, examples, details or extra sentences, and do not turn it into a model essay. Also return corrected_transcript: a proofread copy of the transcript that fixes only obvious speech-recognition mishearings and grammatical/word-choice problems that make the text nonsensical or ungrammatical. Keep the same meaning, ideas, sentence count and approximate length as the transcript; do not add new ideas, examples or extra sentences; if the transcript is already clear, return it unchanged. When low_score_words are provided, treat them as genuinely mispronounced and leave them as-is. Also fill the analysis object: assess only the dimensions relevant to the question type, mark content points that were covered, list 2-4 genuinely reusable chunks with a Chinese translation in meaning_zh, state communication goals, and add technical notes plus likely follow-up interview questions when relevant.' },
              { role: 'user', content: JSON.stringify({
                mode: request.mode, question_type: request.questionType, objective: request.objective, question: request.promptEn,
                transcript: request.transcript, transcript_source: request.transcriptSource, has_audio_assessment: request.hasAudioAssessment,
                scores: request.scores ?? null, fluency: request.fluency ?? null, low_score_words: request.lowScoreWords ?? [],
                recent_summaries: request.recentSummaries ?? [], correction_note: attempt > 0 ? String(lastError).slice(0, 300) : undefined,
                schema: {
                  ack: 'string (required)', errors: '[{type:part_of_speech|collocation|tense|structure|pronunciation|word_choice, quote, correction, why_zh, chunk?, evidence:text|audio|unverified}]',
                  improved_answer_en: 'string', corrected_transcript: 'string (proofread copy of the transcript; fix ASR mishearings and obvious grammar only, keep same meaning/length, unchanged if already clear)', role_reply_en: 'string?', followup_question_en: 'string?',
                  star_feedback: '{missing: (situation|task|action|result)[], pending_result: boolean}?',
                  next_action: 'reanswer_same_question|answer_followup|next_question|finish_day', mastery: 'shaky|stable?',
                  analysis: {
                    dimensions: '[{dimension:content|grammar|vocabulary|fluency|pronunciation|chunks|communication|technical, level:strong|on_track|needs_work, note_zh}] (only primary/secondary dimensions)',
                    content_points: '[{label_en, label_zh?, covered:boolean}] (for questions with core points)',
                    positives: '[string] (max 3 natural expressions the user actively used)',
                    chunks: '[{chunk, meaning_zh, level:1-6, used:boolean, note_zh?}] (2-4 reusable chunks with Chinese meaning, actively used or worth reviewing)',
                    communication_goals: '[{goal, goal_zh?, achieved:boolean, note_zh?}] (conversation and workplace only)',
                    technical_notes: '[{label_zh, note_zh}] (interview only)',
                    followup_questions: '[string] (interview only, max 4)',
                    rule_explanation_zh: 'string?', fluency_tip_zh: 'string?',
                  },
                },
              }) },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Coach HTTP ${response.status}`);
        const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const content = payload.choices?.[0]?.message?.content;
        if (!content) throw new Error('Coach returned no content');
        const turn = coachTurnSchema.parse(normalizeTurn(JSON.parse(stripJsonFence(content)), request));
        if (!request.hasAudioAssessment) turn.errors = turn.errors.map((error) => error.type === 'pronunciation' ? { ...error, evidence: 'unverified' } : error);
        return { ...turn, provider: this.name, fallback: false };
      } catch (error) { lastError = error; }
    }
    throw lastError instanceof Error ? lastError : new Error('Coach failed');
  }
}

export class FallbackCoach implements CoachProvider {
  readonly name = 'openai';
  constructor(private readonly primary: CoachProvider, private readonly fallbackProvider: TemplateCoach) {}
  async coach(request: CoachRequest): Promise<CoachOutput> {
    try { return await this.primary.coach(request); }
    catch { return { ...(await this.fallbackProvider.coach(request)), provider: 'template', fallback: true }; }
  }
}

export function createCoachProvider(environment: NodeJS.ProcessEnv = process.env): CoachProvider {
  const selection = environment.COACH_PROVIDER || 'template';
  if (selection === 'template' || selection === 'none') return new TemplateCoach();
  if (selection !== 'openai') throw new Error(`Unsupported COACH_PROVIDER: ${selection}; use template or openai`);
  const baseUrl = environment.OPENAI_BASE_URL;
  const apiKey = environment.OPENAI_API_KEY;
  const model = environment.OPENAI_MODEL;
  if (!baseUrl || !apiKey || !model) return new TemplateCoach(true, 'not_configured');
  const timeoutMs = Number(environment.OPENAI_TIMEOUT_MS ?? 30000);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new Error('OPENAI_TIMEOUT_MS must be an integer between 1000 and 120000');
  }
  return new FallbackCoach(new OpenAICompatibleCoach({ baseUrl, apiKey, model, timeoutMs }), new TemplateCoach(true, 'request_failed'));
}

function stripJsonFence(content: string): string {
  const trimmed = content.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1] ?? trimmed;
}
