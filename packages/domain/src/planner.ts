import type { Objective, QuestionSnapshot, SessionKind, SessionMode } from './contracts.js';

export interface PlannerError {
  kind: string;
  target: string;
  mastery: 'shaky' | 'stable';
  occurrences: number;
  lastSeenAt: string;
  communicationBlocking?: boolean;
}

export interface PlannerInput {
  mode: SessionMode;
  kind?: SessionKind;
  sequence: number;
  seed?: string;
  errors?: readonly PlannerError[];
  coveredTags?: readonly string[];
  dueTargets?: readonly string[];
}

export interface PlannedQuestion extends QuestionSnapshot {
  origin: 'generated' | 'retest' | 'seed';
}

const dailyPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'daily:past', promptEn: 'Describe a small problem you solved yesterday and explain the steps you took.', objective: objective('grammar:past_tense', ['past_tense'], 'medium') },
  { key: 'daily:preference', promptEn: 'Compare two ways of organizing your workday and explain which one suits you better.', objective: objective('fluency:comparison', ['fluency', 'comparison'], 'medium') },
  { key: 'daily:plan', promptEn: 'Explain a plan for learning a new skill, including one obstacle and how you will handle it.', objective: objective('structure:plan', ['structure', 'future_forms'], 'medium') },
];

const conversationPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'conversation:delay', promptEn: 'Your delivery is late. Contact the shop, explain the problem, and agree on a practical solution.', objective: objective('interaction:service_problem', ['interaction', 'collocation'], 'easy') },
  { key: 'conversation:plans', promptEn: 'A friend wants to change your weekend plans. Ask one clarifying question and suggest an alternative.', objective: objective('interaction:clarification', ['interaction', 'question_forms'], 'easy') },
  { key: 'conversation:opinion', promptEn: 'Discuss whether remote work improves communication. Give one example from your experience.', objective: objective('fluency:opinion', ['fluency', 'opinion'], 'hard') },
];

const interviewPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'interview:incident', promptEn: 'Describe a production issue you investigated. Focus on your diagnosis, rollback decision, and verification.', objective: objective('structure:incident_star', ['structure', 'technical_expression'], 'medium') },
  { key: 'interview:tradeoff', promptEn: 'Describe a technical trade-off you made and explain how you evaluated the alternatives.', objective: objective('structure:tradeoff', ['structure', 'word_choice', 'technical_expression'], 'medium') },
  { key: 'interview:conflict', promptEn: 'Tell me about a disagreement with a teammate. Explain how you reached a decision without inventing a result.', objective: objective('interaction:conflict', ['interaction', 'structure'], 'hard') },
];

const shadowingPool: Array<Omit<PlannedQuestion, 'origin'>> = [
  { key: 'shadowing:receipt', promptEn: 'Repeat: Please keep the receipt until the refund has been completed.', referenceAnswer: 'Please keep the receipt until the refund has been completed.', objective: objective('pronunciation:receipt_refund', ['pronunciation', 'completeness'], 'easy') },
  { key: 'shadowing:redis', promptEn: 'Repeat: We used Redis to reduce latency, but Kafka preserved the event stream.', referenceAnswer: 'We used Redis to reduce latency, but Kafka preserved the event stream.', objective: objective('pronunciation:technical_terms', ['pronunciation', 'technical_expression'], 'medium') },
  { key: 'shadowing:rollback', promptEn: 'Repeat: After the rollback, we verified that the service had recovered.', referenceAnswer: 'After the rollback, we verified that the service had recovered.', objective: objective('fluency:thought_groups', ['fluency', 'pronunciation'], 'medium') },
];

const pools: Record<SessionMode, Array<Omit<PlannedQuestion, 'origin'>>> = {
  // 默认训练在一场中混合日常、职场沟通与技术面试题型。
  daily_mix: [...dailyPool, ...conversationPool, ...interviewPool],
  conversation: conversationPool,
  interview: interviewPool,
  shadowing: shadowingPool,
};

function objective(target: string, tags: string[], difficulty: Objective['difficulty'], reason = 'Deterministic target selected by the planner'): Objective {
  return { target, tags, reason, difficulty };
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function planNextQuestion(input: PlannerInput): PlannedQuestion {
  const covered = new Set(input.coveredTags ?? []);
  const due = new Set(input.dueTargets ?? []);
  const rankedErrors = [...(input.errors ?? [])].sort((a, b) => {
    const priority = (error: PlannerError) =>
      (error.communicationBlocking ? 1000 : 0) + (due.has(error.target) ? 500 : 0) +
      (error.mastery === 'shaky' ? 200 : 0) + error.occurrences * 10;
    return priority(b) - priority(a) || b.lastSeenAt.localeCompare(a.lastSeenAt) || a.target.localeCompare(b.target);
  });
  const selectedError = rankedErrors.find((error) => error.mastery === 'shaky' || due.has(error.target));
  const pool = pools[input.mode];
  const candidates = pool.map((question, index) => ({ question, index })).filter(({ question }) =>
    !question.objective.tags.every((tag) => covered.has(tag)),
  );
  const available = candidates.length > 0 ? candidates : pool.map((question, index) => ({ question, index }));
  const selectedIndex = stableHash(`${input.seed ?? 'spoken'}:${input.sequence}`) % available.length;
  const selected = available[selectedIndex]!.question;
  const target = selectedError?.target ?? selected.objective.target;
  const tags = selectedError ? [selectedError.kind, ...selected.objective.tags].filter((tag, index, all) => all.indexOf(tag) === index) : selected.objective.tags;
  return {
    ...selected,
    objective: {
      ...selected.objective,
      target,
      tags,
      reason: selectedError
        ? `Prioritize ${target}: ${selectedError.communicationBlocking ? 'communication blocking' : 'shaky or due for retest'}`
        : selected.objective.reason,
      difficulty: selectedError && !selectedError.communicationBlocking ? 'hard' : selected.objective.difficulty,
    },
    origin: selectedError ? (due.has(selectedError.target) ? 'retest' : 'generated') : 'seed',
  };
}

export function buildTrainingPlan(input: Omit<PlannerInput, 'sequence'>, count = 6): PlannedQuestion[] {
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new RangeError('Plan size must be between 1 and 50');
  const coveredTags: string[] = [...(input.coveredTags ?? [])];
  return Array.from({ length: count }, (_, index) => {
    const planned = planNextQuestion({ ...input, coveredTags, sequence: index + 1 });
    coveredTags.push(...planned.objective.tags);
    return planned;
  });
}
