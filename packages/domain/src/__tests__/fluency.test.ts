import { describe, expect, it } from 'vitest';
import { computeFluency, type WordTiming } from '../index.js';

const words: WordTiming[] = [
  { w: 'I', startMs: 0, durMs: 500 },
  { w: 'um', startMs: 2000, durMs: 500 },
  { w: 'agree', startMs: 5000, durMs: 500 },
];

describe('fluency decomposition', () => {
  it('separates overall speed, articulation speed, pauses and fillers', () => {
    const result = computeFluency(words, 'I um agree', 10000, 'conversation');
    expect(result.wpm).toBe(18);
    expect(result.articulationWpm).toBe(30);
    expect(result.pauseCount).toBe(2);
    expect(result.pauseMs).toBe(4000);
    expect(result.longestPauseMs).toBe(2500);
    expect(result.longestPauseStartMs).toBe(2500);
    expect(result.fillerCount).toBe(1);
    expect(result.diagnosis).toBe('automation');
  });

  it('distinguishes planning from concentrated automation pauses', () => {
    const evenWords: WordTiming[] = [
      { w: 'um', startMs: 0, durMs: 200 },
      { w: 'like', startMs: 1100, durMs: 200 },
      { w: 'you know', startMs: 2200, durMs: 200 },
      { w: 'yes', startMs: 3300, durMs: 200 },
    ];
    const result = computeFluency(evenWords, 'um like you know yes', 10000, 'conversation');
    expect(result.fillerCount).toBe(3);
    expect(result.diagnosis).toBe('planning');
  });

  it('returns insufficient data instead of dividing by zero', () => {
    expect(computeFluency([], '', 0, 'interview').diagnosis).toBe('insufficient_data');
  });
});
