import { readFile } from 'node:fs/promises';
import type { Scores, SessionMode, WordTiming } from '@spoken/domain';

export interface AssessmentRequest {
  audioPath: string;
  audioMs: number;
  referenceAnswer?: string;
  mode: SessionMode;
  locale?: string;
  textAnswer?: string | null;
}

export interface AssessmentResult {
  rawTranscript: string;
  scores: Scores | null;
  words: WordTiming[];
  provider: 'mock' | 'azure';
  billingStatus: 'not_billed' | 'billable';
  rawResult: unknown;
  azureRequestId?: string;
}

export interface Assessor {
  readonly name: 'mock' | 'azure';
  assess(request: AssessmentRequest): Promise<AssessmentResult>;
}

export class AssessmentError extends Error {
  constructor(message: string, public readonly options: { retryable: boolean; billingStatus: 'not_billed' | 'unknown'; quotaBlocked?: boolean }) {
    super(message);
    this.name = 'AssessmentError';
  }
}

export class MockAssessor implements Assessor {
  readonly name = 'mock' as const;

  async assess(request: AssessmentRequest): Promise<AssessmentResult> {
    const rawTranscript = request.textAnswer?.trim() || 'Mock transcript: audio received; no real speech recognition was performed.';
    const tokens = rawTranscript.split(/\s+/).filter(Boolean);
    const defaultDuration = tokens.length > 0 ? Math.max(1, Math.floor((request.audioMs || tokens.length * 400) / tokens.length)) : 400;
    const words: WordTiming[] = tokens.map((word, index) => ({
      w: word.replace(/^[.,!?;:"']+|[.,!?;:"']+$/g, ''), startMs: index * defaultDuration,
      durMs: Math.max(1, defaultDuration - 40), accuracy: 85, align: request.referenceAnswer ? 'matched' : undefined,
    }));
    const fillerPenalty = (rawTranscript.toLowerCase().match(/\b(um|uh|er)\b/g) ?? []).length * 5;
    const score = Math.max(40, 85 - fillerPenalty);
    return {
      rawTranscript,
      scores: { overall: score, accuracy: score, fluency: Math.max(40, score - 3), completeness: request.referenceAnswer ? score : null },
      words, provider: 'mock', billingStatus: 'not_billed',
      rawResult: { mock: true, message: 'Synthetic result for local development; no Azure request or usage was generated.' },
    };
  }
}

interface AzureJsonWord {
  Word?: string;
  Offset?: number;
  Duration?: number;
  PronunciationAssessment?: { AccuracyScore?: number; ErrorType?: string };
  Syllables?: Array<{ Syllable?: string; PronunciationAssessment?: { AccuracyScore?: number } }>;
  Phonemes?: Array<{ Phoneme?: string; PronunciationAssessment?: { AccuracyScore?: number } }>;
}

export class AzureSpeechAssessor implements Assessor {
  readonly name = 'azure' as const;
  constructor(private readonly key: string, private readonly region: string, private readonly locale = 'en-US') {}

  async assess(request: AssessmentRequest): Promise<AssessmentResult> {
    if (!request.audioPath) throw new AssessmentError('Azure assessment requires an audio file', { retryable: false, billingStatus: 'not_billed' });
    const sdk = await import('microsoft-cognitiveservices-speech-sdk');
    const speechConfig = sdk.SpeechConfig.fromSubscription(this.key, this.region);
    speechConfig.speechRecognitionLanguage = request.locale || this.locale;
    const audioConfig = sdk.AudioConfig.fromWavFileInput(await readFile(request.audioPath));
    const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig);
    const reference = request.mode === 'shadowing' ? request.referenceAnswer : undefined;
    if (request.mode === 'shadowing' && !reference) {
      recognizer.close();
      throw new AssessmentError('Scripted assessment requires reference text', { retryable: false, billingStatus: 'not_billed' });
    }
    const pronunciation = new sdk.PronunciationAssessmentConfig(
      reference ?? '', sdk.PronunciationAssessmentGradingSystem.HundredMark,
      sdk.PronunciationAssessmentGranularity.Phoneme, request.mode === 'shadowing',
    );
    pronunciation.phonemeAlphabet = 'IPA';
    pronunciation.applyTo(recognizer);

    const transcripts: string[] = [];
    const words: WordTiming[] = [];
    const rawResults: unknown[] = [];
    // 连续识别会按长停顿把音频切成多段，每段各返回一份评分。
    // 只保留最后一段会把整段作答判成末尾那句，因此这里按每段词数加权聚合成整段成绩。
    const weighted = new Map<keyof Scores, { total: number; weight: number }>();
    let lastRequestId: string | undefined;
    let terminalError: AssessmentError | undefined;
    const timeoutMs = Math.min(300000, Math.max(30000, request.audioMs * 3));

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          terminalError = new AssessmentError('Azure assessment timed out; billing must be reconciled before retrying', { retryable: false, billingStatus: 'unknown' });
          recognizer.stopContinuousRecognitionAsync(() => undefined, () => undefined);
          reject(terminalError);
        }, timeoutMs);
        const finish = (error?: Error) => {
          clearTimeout(timer);
          if (error) reject(error); else resolve();
        };
        recognizer.recognized = (_sender, event) => {
          if (event.result.reason !== sdk.ResultReason.RecognizedSpeech) return;
          transcripts.push(event.result.text);
          lastRequestId = event.result.resultId || lastRequestId;
          const jsonText = event.result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult);
          let parsed: Record<string, unknown> = {};
          try { parsed = jsonText ? JSON.parse(jsonText) as Record<string, unknown> : {}; } catch { parsed = { rawJson: jsonText }; }
          rawResults.push(parsed);
          const best = Array.isArray(parsed.NBest) ? parsed.NBest[0] as Record<string, unknown> : undefined;
          if (best) {
            const assessment = best.PronunciationAssessment as Record<string, number | undefined> | undefined;
            const segmentWords = Array.isArray(best.Words) ? best.Words.length : 0;
            const weight = Math.max(1, segmentWords);
            if (assessment) {
              accumulate(weighted, 'overall', assessment.PronScore, weight);
              accumulate(weighted, 'accuracy', assessment.AccuracyScore, weight);
              accumulate(weighted, 'fluency', assessment.FluencyScore, weight);
              accumulate(weighted, 'completeness', assessment.CompletenessScore, weight);
              accumulate(weighted, 'prosody', assessment.ProsodyScore, weight);
            }
            for (const word of (Array.isArray(best.Words) ? best.Words : []) as AzureJsonWord[]) {
              words.push({
                w: word.Word ?? '', startMs: Math.round((word.Offset ?? 0) / 10000), durMs: Math.round((word.Duration ?? 0) / 10000),
                accuracy: numberOrNull(word.PronunciationAssessment?.AccuracyScore), errorType: word.PronunciationAssessment?.ErrorType,
                syllables: word.Syllables?.map((item) => ({ s: item.Syllable ?? '', accuracy: item.PronunciationAssessment?.AccuracyScore ?? 0 })),
                phonemes: word.Phonemes?.map((item) => ({ p: item.Phoneme ?? '', accuracy: item.PronunciationAssessment?.AccuracyScore ?? 0 })),
              });
            }
          }
        };
        recognizer.canceled = (_sender, event) => {
          if (event.reason === sdk.CancellationReason.Error) {
            const details = event.errorDetails.toLowerCase();
            const quota = event.errorCode === sdk.CancellationErrorCode.TooManyRequests || details.includes('quota') || details.includes('429');
            terminalError = new AssessmentError(quota ? 'Azure Speech quota was exceeded' : 'Azure Speech canceled the assessment', {
              retryable: !quota, billingStatus: quota ? 'not_billed' : 'unknown', quotaBlocked: quota,
            });
            finish(terminalError);
          }
        };
        recognizer.sessionStopped = () => finish();
        recognizer.startContinuousRecognitionAsync(() => undefined, (error) => finish(new AssessmentError('Azure Speech could not start assessment', { retryable: true, billingStatus: 'not_billed' })));
      });
    } finally {
      await new Promise<void>((resolve) => recognizer.stopContinuousRecognitionAsync(() => resolve(), () => resolve()));
      recognizer.close();
    }
    if (terminalError) throw terminalError;
    return {
      rawTranscript: transcripts.join(' ').trim(), scores: aggregateScores(weighted, request.mode), words,
      provider: 'azure', billingStatus: 'billable', rawResult: rawResults,
      ...(lastRequestId ? { azureRequestId: lastRequestId } : {}),
    };
  }
}

export function createAssessor(environment: NodeJS.ProcessEnv = process.env): Assessor {
  const selection = environment.ASSESSOR || (environment.AZURE_SPEECH_KEY ? 'azure' : 'mock');
  if (selection === 'mock') return new MockAssessor();
  if (selection !== 'azure') throw new Error(`Unsupported ASSESSOR: ${selection}; use mock or azure`);
  if (!environment.AZURE_SPEECH_KEY || !environment.AZURE_SPEECH_REGION) {
    throw new Error('Azure assessor requires AZURE_SPEECH_KEY and AZURE_SPEECH_REGION; use ASSESSOR=mock for local development');
  }
  return new AzureSpeechAssessor(environment.AZURE_SPEECH_KEY, environment.AZURE_SPEECH_REGION, environment.AZURE_SPEECH_VOICE_LOCALE || 'en-US');
}

function numberOrNull(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function accumulate(
  weighted: Map<keyof Scores, { total: number; weight: number }>,
  key: keyof Scores,
  value: number | undefined,
  weight: number,
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  const bucket = weighted.get(key) ?? { total: 0, weight: 0 };
  bucket.total += value * weight;
  bucket.weight += weight;
  weighted.set(key, bucket);
}

function aggregateScores(
  weighted: Map<keyof Scores, { total: number; weight: number }>,
  mode: SessionMode,
): Scores | null {
  if (weighted.size === 0) return null;
  const average = (key: keyof Scores): number | null => {
    const bucket = weighted.get(key);
    return bucket && bucket.weight > 0 ? Math.round((bucket.total / bucket.weight) * 10) / 10 : null;
  };
  return {
    overall: average('overall'),
    accuracy: average('accuracy'),
    fluency: average('fluency'),
    // 非跟读模式没有参考文本，CompletenessScore 恒为 100，不能当内容完整度使用。
    completeness: mode === 'shadowing' ? average('completeness') : null,
    ...(weighted.has('prosody') ? { prosody: average('prosody') } : {}),
  };
}
