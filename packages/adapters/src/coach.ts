import { coachTurnSchema, type CoachError, type CoachOutput, type CoachTurn, type Objective, type SessionMode } from '@spoken/domain';

export interface CoachRequest {
  mode: SessionMode;
  promptEn: string;
  referenceAnswer?: string;
  objective: Objective;
  transcript: string;
  transcriptSource: 'revised' | 'raw';
  hasAudioAssessment: boolean;
  recentSummaries?: string[];
}

export interface CoachProvider {
  readonly name: string;
  coach(request: CoachRequest): Promise<CoachOutput>;
}

export class TemplateCoach implements CoachProvider {
  readonly name = 'template';
  constructor(private readonly fallback = false) {}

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
    const turn: CoachTurn = {
      ack: errors.length ? 'Your main idea is clear. Improve one precise point in the next answer.' : 'Your answer is clear and responds to the question.',
      errors: errors.slice(0, 2), improved_answer_en: improved.slice(0, 1000) || 'No transcript was provided.',
      ...(request.mode === 'conversation' ? { role_reply_en: 'Thank you for explaining that.' } : {}),
      ...(request.mode === 'interview' ? { star_feedback: { missing: /\b(result|outcome|recovered|improved|reduced|increased)\b/i.test(improved) ? [] : ['result'], pending_result: !/\b(result|outcome|recovered|improved|reduced|increased)\b/i.test(improved) } } : {}),
      next_action: errors.length ? 'reanswer_same_question' : 'next_question', mastery: errors.length ? 'shaky' : 'stable',
    };
    return { ...turn, provider: this.name, fallback: this.fallback };
  }
}

const ERROR_TYPES = ['part_of_speech', 'collocation', 'tense', 'structure', 'pronunciation', 'word_choice'];
const NEXT_ACTIONS = ['reanswer_same_question', 'answer_followup', 'next_question', 'finish_day'];
const EVIDENCE = ['text', 'audio', 'unverified'];

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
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
  return {
    ack: asText(raw.ack) || asText(raw.summary) || '已收到这次回答，下面给出一个优先改进点。',
    errors,
    improved_answer_en: asText(raw.improved_answer_en) || request.transcript.slice(0, 1000),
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
          method: 'POST', signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
          headers: { authorization: `Bearer ${this.config.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: this.config.model, temperature: 0.2, response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: 'You are an English speaking coach. Return one JSON object only. The server controls flow and objectives. Give at most two errors and exactly one next_action. Never invent interview results. Pronunciation evidence must be audio when assessment exists, otherwise unverified.' },
              { role: 'user', content: JSON.stringify({
                mode: request.mode, objective: request.objective, question: request.promptEn, transcript: request.transcript,
                transcript_source: request.transcriptSource, has_audio_assessment: request.hasAudioAssessment,
                recent_summaries: request.recentSummaries ?? [], correction_note: attempt > 0 ? String(lastError).slice(0, 300) : undefined,
                schema: { ack: 'string (required)', errors: '[{type:part_of_speech|collocation|tense|structure|pronunciation|word_choice, quote, correction, why_zh, chunk?, evidence:text|audio|unverified}]', improved_answer_en: 'string', role_reply_en: 'string?', followup_question_en: 'string?', star_feedback: '{missing: (situation|task|action|result)[], pending_result: boolean}?', next_action: 'reanswer_same_question|answer_followup|next_question|finish_day', mastery: 'shaky|stable?' },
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
  if (!baseUrl || !apiKey || !model) return new TemplateCoach(true);
  return new FallbackCoach(new OpenAICompatibleCoach({ baseUrl, apiKey, model }), new TemplateCoach(true));
}

function stripJsonFence(content: string): string {
  const trimmed = content.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1] ?? trimmed;
}
