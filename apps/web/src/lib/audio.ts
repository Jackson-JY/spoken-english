export interface RecordingFormat {
  mimeType: string;
  extension: 'webm' | 'mp4';
}

const candidates: RecordingFormat[] = [
  { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  { mimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/mp4;codecs=mp4a.40.2', extension: 'mp4' },
  { mimeType: 'audio/mp4', extension: 'mp4' },
];

export function chooseRecordingFormat(
  isTypeSupported?: (mimeType: string) => boolean,
): RecordingFormat | null {
  if (!isTypeSupported) return null;
  return candidates.find((candidate) => isTypeSupported(candidate.mimeType)) ?? null;
}

export function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function createAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  throw new Error('当前浏览器不支持安全幂等键，请升级浏览器后重试。');
}
