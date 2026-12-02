import { describe, expect, it } from 'vitest';
import { completeReviewStage, createReviewSchedule } from '../index.js';

describe('review scheduling', () => {
  it('creates the +1/+3/+6/+13 schedule from first_seen in UTC', () => {
    const items = createReviewSchedule('error', 'e1', '2026-12-01');
    expect(items.map((item) => item.dueDate)).toEqual(['2026-12-02', '2026-12-04', '2026-12-07', '2026-12-14']);
    expect(items.map((item) => item.stage)).toEqual([0, 1, 2, 3]);
  });

  it('resets a failed item to tomorrow and finishes remembered stages', () => {
    expect(completeReviewStage({ stage: 2, firstSeen: '2026-12-01' }, 'again', '2026-12-08')).toMatchObject({ stage: 2, dueDate: '2026-12-09', status: 'pending', mastery: 'shaky' });
    expect(completeReviewStage({ stage: 0, firstSeen: '2026-12-01' }, 'remembered', '2026-12-02')).toMatchObject({ status: 'done', dueDate: '2026-12-02' });
    expect(completeReviewStage({ stage: 3, firstSeen: '2026-12-01' }, 'remembered', '2026-12-14')).toMatchObject({ status: 'done' });
    expect(completeReviewStage({ stage: 3, firstSeen: '2026-12-01' }, 'remembered', '2026-12-14').mastery).toBeUndefined();
  });
});
