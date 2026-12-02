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
                schema: { ack: 'string', errors: '[{type,quote,correction,why_zh,chunk?,evidence}]', improved_answer_en: 'string', role_reply_en: 'string?', followup_question_en: 'string?', star_feedback: '{missing,pending_result}?', next_action: 'reanswer_same_question|answer_followup|next_question|finish_day', mastery: 'shaky|stable?' },
              }) },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Coach HTTP ${response.status}`);
        const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const content = payload.choices?.[0]?.message?.content;
        if (!content) throw new Error('Coach returned no content');
        const turn = coachTurnSchema.parse(JSON.parse(stripJsonFence(content)));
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
