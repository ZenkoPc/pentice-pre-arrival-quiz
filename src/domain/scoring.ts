import type { MultiPolicy } from '../generated/prisma/enums.js';

// Scoring rules from the brief, as pure functions: no clock, no randomness and
// no Nest or Prisma at runtime, so the same answers always give the same score.
// Scores are kept exact; rounding is only for display.

/** Points for a fully correct question. */
export const MAX_POINTS = 4;
/** Each question weighs 10% more than the one before it. */
export const WEIGHT_GROWTH = 1.1;
/** Float slack in the pass check, so an exact 75% never fails as 74.999…%. */
const EPSILON = 1e-9;

/** The correct options of a question, as stored on it. */
export interface AnswerKey {
  correctIndices: readonly number[];
  isMulti: boolean;
}

export interface WeightedScore {
  score: number;
  weight: number;
}

/** One question of an attempt, with the weight frozen when it was created. */
export interface AttemptItem {
  key: AnswerKey;
  selected: readonly number[];
  weight: number;
}

export interface AttemptResult {
  /** Points per question, in quiz order, each 0 to 4. */
  scores: number[];
  /** Weighted average on the 0 to 4 scale. */
  finalScore: number;
  /** finalScore as a share of 4, from 0 to 100. */
  percentage: number;
  passed: boolean;
}

/**
 * Points for one question, 0 to 4.
 * Single answer: 4 for exactly the correct option, otherwise 0 (unanswered or
 * two or more picks score 0). Multi-answer: `proportional` gives
 * 4 × right / correct; `penalized` gives 4 × max(0, right − wrong) / correct.
 * A repeated pick counts once; an index outside the key counts as wrong.
 */
export function scoreQuestion(
  key: AnswerKey,
  selected: readonly number[],
  policy: MultiPolicy,
): number {
  const picked = new Set(selected);
  const correct = new Set(key.correctIndices);
  let right = 0;
  for (const index of picked) {
    if (correct.has(index)) right++;
  }
  const wrong = picked.size - right;

  if (!key.isMulti) {
    return picked.size === 1 && right === 1 ? MAX_POINTS : 0;
  }
  const credit = policy === 'penalized' ? Math.max(0, right - wrong) : right;
  return (MAX_POINTS * credit) / correct.size;
}

/** Weight of the question at a 1-based position: 1, 1.1, 1.21, … */
export function weightAt(position: number): number {
  if (!Number.isInteger(position) || position < 1) {
    throw new RangeError(`position must be an integer from 1, got ${position}`);
  }
  return WEIGHT_GROWTH ** (position - 1);
}

/** Weighted average of the question scores, on the 0 to 4 scale: Σ(w·s) / Σw. */
export function finalScore(items: readonly WeightedScore[]): number {
  if (items.length === 0) {
    throw new RangeError('an attempt needs at least one question to score');
  }
  let weighted = 0;
  let totalWeight = 0;
  for (const { score, weight } of items) {
    weighted += weight * score;
    totalWeight += weight;
  }
  return weighted / totalWeight;
}

/** Passes when the final score reaches the threshold share of 4 points. */
export function isPassed(final: number, threshold: number): boolean {
  return final / MAX_POINTS >= threshold - EPSILON;
}

/**
 * Scores a submitted attempt. The policy and threshold are the ones frozen on
 * the attempt, and each item carries its stored weight, so a later config
 * change never alters how an attempt is scored.
 */
export function scoreAttempt(
  items: readonly AttemptItem[],
  policy: MultiPolicy,
  threshold: number,
): AttemptResult {
  const scored = items.map((item) => ({
    score: scoreQuestion(item.key, item.selected, policy),
    weight: item.weight,
  }));
  const final = finalScore(scored);
  return {
    scores: scored.map((item) => item.score),
    finalScore: final,
    percentage: (final / MAX_POINTS) * 100,
    passed: isPassed(final, threshold),
  };
}
