import { describe, expect, it, vi } from 'vitest';
import { chooseRecordingFormat, formatDuration } from '../lib/audio';

describe('chooseRecordingFormat', () => {
  it('优先选择 WebM/Opus', () => {
    const supported = vi.fn((type: string) => type === 'audio/webm;codecs=opus');
    expect(chooseRecordingFormat(supported)).toEqual({ mimeType: 'audio/webm;codecs=opus', extension: 'webm' });
    expect(supported).toHaveBeenCalledTimes(1);
  });

  it('Safari 不支持 WebM 时选择 MP4', () => {
    const supported = (type: string) => type === 'audio/mp4';
    expect(chooseRecordingFormat(supported)).toEqual({ mimeType: 'audio/mp4', extension: 'mp4' });
  });

  it('没有支持格式时明确返回空', () => {
    expect(chooseRecordingFormat(() => false)).toBeNull();
    expect(chooseRecordingFormat()).toBeNull();
  });

  it('格式化录音计时', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65_900)).toBe('01:05');
    expect(formatDuration(-100)).toBe('00:00');
  });
});
