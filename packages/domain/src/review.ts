export const REVIEW_INTERVALS_DAYS = [1, 3, 6, 13] as const;

export interface ReviewPlanItem {
  itemType: 'error' | 'chunk' | 'question' | 'pronunciation';
  itemId: string;
  stage: number;
  dueDate: string;
  status: 'pending';
}

export interface ReviewCompletion {
  stage: number;
  dueDate: string;
  status: 'pending' | 'done';
  lastResult: 'remembered' | 'again';
  mastery?: 'stable' | 'shaky';
}

function toUtcDate(value: Date | string): Date {
  const date = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : value;
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid review date');
  return date;
}

export function addUtcDays(value: Date | string, days: number): string {
  const date = toUtcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function createReviewSchedule(
  itemType: ReviewPlanItem['itemType'],
  itemId: string,
  firstSeen: Date | string,
): ReviewPlanItem[] {
  return REVIEW_INTERVALS_DAYS.map((days, stage) => ({
    itemType,
    itemId,
    stage,
    dueDate: addUtcDays(firstSeen, days),
    status: 'pending' as const,
  }));
}

export function completeReviewStage(
  input: { stage: number; firstSeen: Date | string },
  result: 'remembered' | 'again',
  completedAt: Date | string,
): ReviewCompletion {
  if (!Number.isInteger(input.stage) || input.stage < 0 || input.stage >= REVIEW_INTERVALS_DAYS.length) {
    throw new RangeError('Review stage must be between 0 and 3');
  }
  if (result === 'again') {
    return { stage: input.stage, dueDate: addUtcDays(completedAt, 1), status: 'pending', lastResult: result, mastery: 'shaky' };
  }
  return {
    stage: input.stage,
    dueDate: addUtcDays(input.firstSeen, REVIEW_INTERVALS_DAYS[input.stage]!),
    status: 'done',
    lastResult: result,
  };
}
