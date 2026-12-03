import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalStorageDriver, MockAssessor, OpenAICompatibleCoach, OssStorageDriver, TemplateCoach } from '../index.js';

describe('storage and local providers', () => {
  it('writes private local objects and prevents path traversal', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'spoken-storage-'));
    const storage = new LocalStorageDriver(directory);
    await storage.put('user/attempt/audio.webm', Buffer.from('audio'), 'audio/webm');
    expect((await storage.get('user/attempt/audio.webm')).buffer.toString()).toBe('audio');
    expect((await stat(join(directory, 'user/attempt/audio.webm'))).mode & 0o077).toBe(0);
    expect((await readFile(join(directory, 'user/attempt/audio.webm'))).toString()).toBe('audio');
    await expect(storage.get('../outside')).rejects.toThrow('escapes');
  });

  it('fails clearly when OSS is selected without credentials', async () => {
    await expect(OssStorageDriver.create({})).rejects.toThrow('OSS storage requires');
  });

  it('labels mock results explicitly and never bills them to Azure', async () => {
    const result = await new MockAssessor().assess({ audioPath: 'unused.wav', audioMs: 1200, mode: 'conversation', textAnswer: 'I went home' });
    expect(result.provider).toBe('mock');
    expect(result.billingStatus).toBe('not_billed');
    expect(result.words).toHaveLength(3);
    expect(result.rawResult).toMatchObject({ mock: true });
  });

  it('provides template coaching that remains within the one-action contract', async () => {
    const result = await new TemplateCoach().coach({
      mode: 'conversation', promptEn: 'What did you do yesterday?', transcript: 'I go home yesterday',
      transcriptSource: 'raw', hasAudioAssessment: false,
      objective: { target: 'tense:past', tags: ['tense'], reason: 'test', difficulty: 'easy' },
    });
    expect(result.errors[0]?.correction).toBe('I went');
    expect(result.next_action).toBe('reanswer_same_question');
    expect(result.provider).toBe('template');
  });

  it('normalizes drifted model output instead of discarding the response', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        summary: 'Good effort.',
        errors: [{ type: 'topic_deviation', quote: 'discuss about', correction: 'discuss', why_zh: 'discuss 是及物动词。' }],
        improved_answer_en: 'I discussed the budget.',
        next_action: 'next_question',
        analysis: {
          dimensions: [{ dimension: 'grammar_accuracy', level: 'good', note_zh: '时态正确。' }],
          content_points: [{ point_en: 'Explain the risk', covered: true }],
          chunks: [{ text: 'verify whether', mastery_level: 4, actively_used: true }],
          communication_goals: [{ name: 'Reach an agreement', achieved: true }],
          positives: ['That works for me.'],
          fluency_tip: '减少 I would like to。',
        },
      }) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    try {
      const coach = new OpenAICompatibleCoach({ baseUrl: 'https://example.test/v1', apiKey: 'test', model: 'test' });
      const result = await coach.coach({
        mode: 'conversation', promptEn: 'What did you discuss?', transcript: 'I discuss about the budget.',
        transcriptSource: 'raw', hasAudioAssessment: false,
        objective: { target: 'collocation:discuss', tags: ['collocation'], reason: 'test', difficulty: 'easy' },
      });
      expect(result.provider).toBe('openai');
      expect(result.fallback).toBe(false);
      expect(result.ack).toBe('Good effort.');
      expect(result.errors[0]).toMatchObject({ type: 'word_choice', evidence: 'unverified' });
      expect(result.analysis?.dimensions?.[0]).toMatchObject({ dimension: 'grammar', level: 'strong' });
      expect(result.analysis?.content_points?.[0]).toMatchObject({ label_en: 'Explain the risk', covered: true });
      expect(result.analysis?.chunks?.[0]).toMatchObject({ chunk: 'verify whether', level: 4, used: true });
      expect(result.analysis?.communication_goals?.[0]).toMatchObject({ goal: 'Reach an agreement', achieved: true });
      expect(result.analysis?.fluency_tip_zh).toBe('减少 I would like to。');
    } finally {
      globalThis.fetch = original;
    }
  });
});
