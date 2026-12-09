import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_MATRIX,
  analyzePronunciation,
  analyzeTextFluency,
  buildAttemptAnalysis,
  buildL1Feedback,
  classifyQuestionType,
  compareRounds,
  completionPolicy,
  dimensionsFor,
  reviewTranscript,
  type RoundSnapshot,
} from '../analysis.js';

const baseCoach = {
  ack: 'Good effort.',
  errors: [] as [],
  improved_answer_en: 'I would check the logs.',
  analysis: null,
};

describe('question type strategy', () => {
  it('maps seven question types to the focus matrix', () => {
    expect(ANALYSIS_MATRIX.technical_interview.technical).toBe('primary');
    expect(ANALYSIS_MATRIX.warmup.technical).toBe('not_applicable');
    expect(ANALYSIS_MATRIX.grammar_drill.communication).toBe('not_applicable');
    expect(dimensionsFor('technical_interview')).toHaveLength(8);
    expect(dimensionsFor('grammar_drill').some((item) => item.dimension === 'communication')).toBe(false);
  });

  it('classifies questions from mode, tags and target', () => {
    expect(classifyQuestionType({ mode: 'shadowing', objective: { target: 'pronunciation:x', tags: ['pronunciation'] } })).toBe('warmup');
    expect(classifyQuestionType({ mode: 'daily_mix', objective: { target: 'grammar:past', tags: ['past_tense'] } })).toBe('grammar_drill');
    expect(classifyQuestionType({ mode: 'daily_mix', objective: { target: 'fluency:comparison', tags: ['fluency'] } })).toBe('fluency_drill');
    expect(classifyQuestionType({ mode: 'conversation', objective: { target: 'interaction:delay', tags: ['interaction'] } })).toBe('workplace_dialogue');
    expect(classifyQuestionType({ mode: 'conversation', objective: { target: 'fluency:opinion', tags: ['fluency'] } })).toBe('daily_conversation');
    expect(classifyQuestionType({ mode: 'interview', objective: { target: 'structure:incident', tags: ['structure'] } })).toBe('technical_interview');
  });

  it('sets per-type round limits', () => {
    expect(completionPolicy('warmup').maxRounds).toBe(1);
    expect(completionPolicy('chunk_retest').maxRounds).toBe(2);
    expect(completionPolicy('fluency_drill').maxRounds).toBe(3);
  });
});

describe('text-side fluency analysis', () => {
  it('detects repetitions, restarts, fillers and incomplete endings', () => {
    const result = analyzeTextFluency('I think you should be I think you should check it. Every message, every message is processed, um, but the log is');
    expect(result.repetitions.length).toBeGreaterThan(0);
    expect(result.restarts).toContain('i think');
    expect(result.filler_count).toBeGreaterThan(0);
    expect(result.incomplete_sentences).toBe(1);
    expect(result.coherence).not.toBe('clear');
  });

  it('returns insufficient data for empty input', () => {
    expect(analyzeTextFluency('').coherence).toBe('insufficient_data');
  });
});

describe('pronunciation analysis', () => {
  it('extracts low-score words and technical suspected terms', () => {
    const result = analyzePronunciation([
      { w: 'separate', startMs: 0, durMs: 300, accuracy: 52 },
      { w: 'stride', startMs: 320, durMs: 300, accuracy: 48 },
    ], 'We should use a separate stride.');
    expect(result.available).toBe(true);
    expect(result.low_score_words.map((word) => word.word)).toEqual(['stride', 'separate']);
    expect(result.suspected_words[0]).toMatchObject({ likely: 'separate thread' });
  });
});

describe('transcript review', () => {
  it('corrects likely misheard technical terms when pronunciation is clear', () => {
    const review = reviewTranscript({
      transcript: 'We should use a separate stride to avoid blocking.',
      referenceAnswer: 'We should use a separate thread to avoid blocking.',
      words: [
        { w: 'separate', startMs: 0, durMs: 300, accuracy: 82 },
        { w: 'stride', startMs: 340, durMs: 300, accuracy: 70 },
      ],
    });
    expect(review.corrected).toContain('separate thread');
    expect(review.corrections.some((item) => item.applied)).toBe(true);
    expect(review.note_zh).toContain('自动校正');
  });

  it('keeps the original text when pronunciation deviation is too large', () => {
    const review = reviewTranscript({
      transcript: 'We should use a separate stride to avoid blocking.',
      referenceAnswer: 'We should use a separate thread to avoid blocking.',
      words: [{ w: 'stride', startMs: 0, durMs: 300, accuracy: 28 }],
    });
    expect(review.corrected).toContain('separate stride');
    expect(review.corrections.every((item) => !item.applied)).toBe(true);
    expect(review.note_zh).toContain('发音偏差较大');
  });

  it('uses the reference answer to fix near-miss recognition words', () => {
    const review = reviewTranscript({
      transcript: 'We need to check the mesage queue.',
      referenceAnswer: 'We need to check the message queue.',
      words: [],
    });
    expect(review.corrected).toContain('message queue');
    expect(review.corrected).not.toContain('mesage');
  });

  it('adopts an LLM proofread when it stays close to the original transcript', () => {
    const review = reviewTranscript({
      transcript: 'my spoke to English is not very good and I want to improve.',
      words: [],
      llmCorrected: 'My spoken English is not very good and I want to improve it.',
    });
    expect(review.corrected).toContain('spoken English');
    expect(review.corrections.some((item) => item.heard.includes('spoke'))).toBe(true);
    expect(review.note_zh).toContain('AI');
  });

  it('rejects an LLM proofread that rewrites the answer into a different sentence', () => {
    const review = reviewTranscript({
      transcript: 'my spoke to English is not very good.',
      words: [],
      llmCorrected: 'Effective communication in English requires consistent daily practice and immersion in authentic contexts.',
    });
    expect(review.corrected).toContain('spoke');
    expect(review.corrections.filter((item) => item.applied).length).toBe(0);
  });
});

describe('attempt analysis builder', () => {
  it('marks recurring errors as P0 and stores occurrence history', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'grammar_drill',
      round: 2,
      transcript: 'I would to find that whether the service recovered.',
      scores: { overall: 70, accuracy: null, fluency: 70, completeness: 80 },
      words: [],
      fluency: null,
      coach: {
        ...baseCoach,
        errors: [{ type: 'structure', quote: 'I would to find', correction: 'I would check', why_zh: 'would 后接动词原形。', evidence: 'text' }],
        analysis: { dimensions: [{ dimension: 'grammar', level: 'needs_work', note_zh: '间接疑问句仍需练习。' }] },
      },
      errorHistory: { 'structure:i would check': { occurrences: 2, firstSeen: '2026-01-01T00:00:00.000Z' } },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(analysis.errors[0]).toMatchObject({ severity: 'p0', recurring: true, occurrences: 2 });
    expect(analysis.dimensions.find((item) => item.dimension === 'grammar')?.note_zh).toContain('间接疑问句');
    expect(analysis.completion.max_rounds).toBe(3);
    expect(analysis.next_step).toBe('retry');
  });

  it('finishes a technical interview when coverage and technical quality are met', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'technical_interview',
      round: 1,
      transcript: 'I observed the latency, investigated recent deployments, implemented a fix and verified the recovery with metrics.',
      scores: { overall: 88, accuracy: 90, fluency: 86, completeness: 95 },
      words: [],
      fluency: { wpm: 120, articulationWpm: 130, pauseCount: 1, pauseMs: 200, longestPauseMs: 200, fillerCount: 0, diagnosis: 'within_range' },
      coach: {
        ...baseCoach,
        analysis: {
          content_points: [
            { label_en: 'Observe', covered: true }, { label_en: 'Investigate', covered: true },
            { label_en: 'Resolve', covered: true }, { label_en: 'Verify', covered: true },
          ],
          technical_notes: [{ label_zh: '技术深度', note_zh: '补充并发处理与事务一致性。' }],
          followup_questions: ['How did you verify the fix?'],
        },
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(analysis.content_coverage).toMatchObject({ covered: 4, total: 4 });
    expect(analysis.completion.achieved).toBe(true);
    expect(analysis.next_step).toBe('next');
    expect(analysis.technical.followup_questions).toHaveLength(1);
  });

  it('does not treat correct answers as errors just because they differ from the reference', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'daily_conversation',
      round: 1,
      transcript: "That's absolutely fine. I'll sort it out.",
      scores: { overall: 90, accuracy: 90, fluency: 92, completeness: 100 },
      words: [],
      fluency: null,
      coach: {
        ...baseCoach,
        analysis: { communication_goals: [{ goal: 'Reach an agreement', achieved: true }], positives: ["That's absolutely fine."] },
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(analysis.errors).toHaveLength(0);
    expect(analysis.dimensions.find((item) => item.dimension === 'vocabulary')?.level).toBe('strong');
    expect(analysis.completion.achieved).toBe(true);
  });
});

describe('round comparison and L1 feedback', () => {
  const rounds: RoundSnapshot[] = [
    {
      round: 1, attemptId: 'a1', transcript: 'I would to find that whether the service recovered.', wordCount: 10,
      targetSeconds: 60, contentCovered: 3, contentTotal: 4,
      errors: [{ type: 'structure', quote: 'I would to find', correction: 'I would check', why_zh: 'would 后接动词原形。', evidence: 'text', severity: 'p0', recurring: false, occurrences: 0, first_seen_at: null }],
      fluency: null,
    },
    {
      round: 2, attemptId: 'a2', transcript: 'I would check whether the service recovered.', wordCount: 8,
      targetSeconds: 45, contentCovered: 4, contentTotal: 4, errors: [], fluency: null,
    },
  ];

  it('tracks corrected errors and word count reduction', () => {
    const comparison = compareRounds(rounds);
    expect(comparison.corrections[0]).toMatchObject({ corrected: true, firstRound: 1 });
    expect(comparison.wordCountDeltaPct).toBe(-20);
    expect(comparison.contentRetention).toBe(100);
  });

  it('keeps L1 feedback to at most two errors and shows the next step', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'grammar_drill', round: 1, transcript: 'I would to find that whether it works.', scores: null, words: [], fluency: null,
      coach: {
        ...baseCoach,
        errors: [
          { type: 'structure', quote: 'I would to find', correction: 'I would check', why_zh: 'would 后接动词原形。', evidence: 'text' },
          { type: 'tense', quote: 'it works', correction: 'it worked', why_zh: '过去时需要过去式。', evidence: 'text' },
          { type: 'part_of_speech', quote: 'recently deployments', correction: 'recent deployments', why_zh: '需要形容词修饰名词。', evidence: 'text' },
        ],
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    const feedback = buildL1Feedback({ ack: 'Good effort.', analysis });
    expect(feedback.key_errors.length).toBeLessThanOrEqual(2);
    expect(feedback.next.action).toBe('retry');
    expect(feedback.next.label_zh).toContain('再练一轮');
  });

  it('writes a specific Chinese overall review instead of reusing the English ack', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'daily_conversation', round: 1,
      transcript: 'I usually take the subway to work because it is faster than driving in the city.',
      scores: { overall: 78, accuracy: 80, fluency: 76, completeness: 82 }, words: [], fluency: null,
      coach: {
        ...baseCoach,
        analysis: { positives: ['because it is faster than driving'] },
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    const feedback = buildL1Feedback({ ack: 'Good effort.', analysis });
    expect(feedback.overall_zh).not.toBe('Good effort.');
    expect(feedback.overall_zh).toContain('词');
    expect(feedback.overall_zh).toContain('because it is faster than driving');
  });

  it('keeps bilingual chunk meanings in analysis and L1 feedback', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'workplace_dialogue', round: 1,
      transcript: 'I will follow up with the vendor tomorrow.',
      scores: null, words: [], fluency: null,
      coach: {
        ...baseCoach,
        analysis: { chunks: [{ chunk: 'follow up with', meaning_zh: '与……跟进', level: 4, used: true }] },
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    const feedback = buildL1Feedback({ ack: 'Good effort.', analysis });
    expect(analysis.chunks[0]).toMatchObject({ chunk: 'follow up with', meaning_zh: '与……跟进' });
    expect(feedback.chunks[0]).toMatchObject({ chunk: 'follow up with', meaning_zh: '与……跟进' });
  });

  it('marks off-topic recognition and deducts points from the final score', () => {
    const analysis = buildAttemptAnalysis({
      questionType: 'daily_conversation', round: 1,
      transcript: 'The weather is nice and I like pizza very much.',
      referenceAnswer: 'I usually take the subway to work because it is faster than driving.',
      scores: { overall: 90, accuracy: 90, fluency: 90, completeness: 90 }, words: [], fluency: null,
      coach: {
        ...baseCoach,
        analysis: {
          content_points: [
            { label_en: 'transportation', covered: false },
            { label_en: 'reason', covered: false },
            { label_en: 'comparison', covered: false },
          ],
        },
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(analysis.transcript_review?.topic_relevance).toBe('off_topic');
    expect(analysis.score_summary?.off_topic_penalty).toBe(15);
    expect(analysis.score_summary?.final_overall).toBeLessThan(90);
    expect(analysis.transcript_review?.topic_note_zh).toContain('无重合');
  });

  it('keeps the overall review text complete instead of truncating it', () => {
    const longPositive = '这是一个用于验证整体评价不会被截断的长表达，'.repeat(8);
    const analysis = buildAttemptAnalysis({
      questionType: 'daily_conversation', round: 1,
      transcript: 'I usually take the subway to work because it is faster than driving in the city.',
      scores: { overall: 80, accuracy: 82, fluency: 78, completeness: 80 }, words: [], fluency: null,
      coach: { ...baseCoach, analysis: { positives: [longPositive.slice(0, 190), `${longPositive.slice(0, 190)}二`] } },
      generatedAt: '2026-02-01T00:00:00.000Z',
    });
    const feedback = buildL1Feedback({ ack: 'Good effort.', analysis });
    expect(feedback.overall_zh.length).toBeGreaterThan(300);
    expect(feedback.overall_zh).not.toContain('…');
  });
});
