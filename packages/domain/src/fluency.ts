import type { FluencyMetrics, SessionMode, WordTiming } from './contracts.js';

const fillers = new Set(['um', 'uh', 'er', 'erm', 'like']);

export function computeFluency(
  words: readonly WordTiming[],
  transcript: string,
  audioMs: number,
  mode: SessionMode,
): FluencyMetrics {
  if (audioMs <= 0 || words.length === 0) {
    return {
      wpm: 0, articulationWpm: 0, pauseCount: 0, pauseMs: 0, longestPauseMs: 0,
      longestPauseStartMs: null, fillerCount: 0, diagnosis: 'insufficient_data',
    };
  }
  const ordered = [...words].sort((a, b) => a.startMs - b.startMs);
  let pauseMs = 0;
  let pauseCount = 0;
  let longestPauseMs = 0;
  let longestPauseStartMs: number | null = null;
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    const gap = Math.max(0, current.startMs - previous.startMs - previous.durMs);
    if (gap > 500) {
      pauseCount += 1;
      pauseMs += gap;
      if (gap > longestPauseMs) {
        longestPauseMs = gap;
        longestPauseStartMs = previous.startMs + previous.durMs;
      }
    }
  }
  const articulationMs = Math.max(1, audioMs - pauseMs);
  const wpm = (words.length * 60000) / audioMs;
  const articulationWpm = (words.length * 60000) / articulationMs;
  const normalizedTokens = transcript.toLowerCase().replace(/[.,!?;:()[\]{}"']/g, ' ').split(/\s+/).filter(Boolean);
  let fillerCount = normalizedTokens.filter((token) => fillers.has(token)).length;
  fillerCount += (transcript.toLowerCase().match(/\byou\s+know\b/g) ?? []).length;

  const baseline = mode === 'shadowing' ? 120 : mode === 'interview' ? 85 : mode === 'conversation' ? 100 : 100;
  let diagnosis: FluencyMetrics['diagnosis'] = 'within_range';
  if (wpm < baseline) {
    const concentratedPause = pauseMs > 0 && longestPauseMs / pauseMs >= 0.5;
    diagnosis = !concentratedPause && fillerCount >= 2 ? 'planning' : 'automation';
  }
  return {
    wpm: round(wpm), articulationWpm: round(articulationWpm), pauseCount, pauseMs,
    longestPauseMs, longestPauseStartMs, fillerCount, diagnosis,
  };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
