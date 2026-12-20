import { describe, expect, it } from 'vitest';
import type { MultiPolicy } from '../generated/prisma/enums.js';
import {
  finalScore,
  isPassed,
  scoreAttempt,
  scoreQuestion,
  weightAt,
  type AnswerKey,
} from './scoring.js';

const single: AnswerKey = { correctIndices: [2], isMulti: false };
const twoCorrect: AnswerKey = { correctIndices: [0, 2], isMulti: true };
const threeCorrect: AnswerKey = { correctIndices: [0, 1, 3], isMulti: true };

describe('scoreQuestion, single answer', () => {
  it.each([
    { name: 'the correct option', selected: [2], expected: 4 },
    { name: 'a wrong option', selected: [1], expected: 0 },
    { name: 'no option (unanswered)', selected: [], expected: 0 },
    { name: 'two options, one correct', selected: [2, 1], expected: 0 },
    { name: 'the correct option twice', selected: [2, 2], expected: 4 },
  ])('$name scores $expected under both policies', ({ selected, expected }) => {
    expect(scoreQuestion(single, selected, 'proportional')).toBe(expected);
    expect(scoreQuestion(single, selected, 'penalized')).toBe(expected);
  });
});

describe('scoreQuestion, multi-answer', () => {
  const cases: {
    name: string;
    key: AnswerKey;
    selected: number[];
    policy: MultiPolicy;
    expected: number;
  }[] = [
    // "Select all 4": penalized cancels it only on a 2-correct question,
    // where the 2 wrong picks equal the 2 right ones. With 3 correct it keeps 8/3.
    {
      name: 'all 4 on a 2-correct question',
      key: twoCorrect,
      selected: [0, 1, 2, 3],
      policy: 'proportional',
      expected: 4,
    },
    {
      name: 'all 4 on a 2-correct question',
      key: twoCorrect,
      selected: [0, 1, 2, 3],
      policy: 'penalized',
      expected: 0,
    },
    {
      name: 'all 4 on a 3-correct question',
      key: threeCorrect,
      selected: [0, 1, 2, 3],
      policy: 'proportional',
      expected: 4,
    },
    {
      name: 'all 4 on a 3-correct question',
      key: threeCorrect,
      selected: [0, 1, 2, 3],
      policy: 'penalized',
      expected: 8 / 3,
    },
    {
      name: 'every correct option',
      key: threeCorrect,
      selected: [3, 0, 1],
      policy: 'penalized',
      expected: 4,
    },
    {
      name: '1 of 2 correct',
      key: twoCorrect,
      selected: [0],
      policy: 'proportional',
      expected: 2,
    },
    {
      name: '1 of 2 correct',
      key: twoCorrect,
      selected: [0],
      policy: 'penalized',
      expected: 2,
    },
    {
      name: '2 of 3 correct',
      key: threeCorrect,
      selected: [0, 1],
      policy: 'proportional',
      expected: 8 / 3,
    },
    {
      name: '1 right and 1 wrong',
      key: twoCorrect,
      selected: [0, 1],
      policy: 'proportional',
      expected: 2,
    },
    {
      name: '1 right and 1 wrong',
      key: twoCorrect,
      selected: [0, 1],
      policy: 'penalized',
      expected: 0,
    },
    {
      name: '2 right and 1 wrong',
      key: threeCorrect,
      selected: [0, 1, 2],
      policy: 'penalized',
      expected: 4 / 3,
    },
    {
      name: 'only wrong options',
      key: twoCorrect,
      selected: [1, 3],
      policy: 'proportional',
      expected: 0,
    },
    {
      name: 'no option (unanswered)',
      key: threeCorrect,
      selected: [],
      policy: 'penalized',
      expected: 0,
    },
    {
      name: 'a correct option twice',
      key: twoCorrect,
      selected: [0, 0],
      policy: 'penalized',
      expected: 2,
    },
    {
      name: 'an index outside 0-3',
      key: twoCorrect,
      selected: [0, 7],
      policy: 'penalized',
      expected: 0,
    },
  ];

  it.each(cases)(
    '$name under $policy scores $expected',
    ({ key, selected, policy, expected }) => {
      expect(scoreQuestion(key, selected, policy)).toBeCloseTo(expected, 12);
    },
  );
});

describe('weights and the weighted average', () => {
  it.each([
    { position: 1, weight: 1 },
    { position: 2, weight: 1.1 },
    { position: 3, weight: 1.21 },
    { position: 8, weight: 1.9487171 },
  ])('position $position weighs $weight', ({ position, weight }) => {
    expect(weightAt(position)).toBeCloseTo(weight, 12);
  });

  it.each([0, -1, 1.5])('rejects position %s', (position) => {
    expect(() => weightAt(position)).toThrow(RangeError);
  });

  it('averages the scores by weight, as worked by hand', () => {
    // (4·1 + 0·1.1 + 4·1.21) / (1 + 1.1 + 1.21) = 8.84 / 3.31
    const items = [4, 0, 4].map((score, i) => ({
      score,
      weight: weightAt(i + 1),
    }));
    expect(finalScore(items)).toBeCloseTo(8.84 / 3.31, 12);
  });

  it('refuses to score an attempt with no questions', () => {
    expect(() => finalScore([])).toThrow(RangeError);
  });
});

describe('pass threshold and scoreAttempt', () => {
  it.each([
    { name: 'exactly 75% passes', final: 3, passed: true },
    // The largest double below 3: how float rounding can show an exact 75%.
    {
      name: '75% minus float rounding still passes',
      final: 2.9999999999999996,
      passed: true,
    },
    { name: '74.9% fails', final: 2.996, passed: false },
  ])('$name', ({ final, passed }) => {
    expect(isPassed(final, 0.75)).toBe(passed);
  });

  // Weights 1, 1.1, 1.21, 1.331, 1.4641, 1.61051; their sum is 7.71561.
  const attempt = [
    { key: { correctIndices: [2], isMulti: false }, selected: [2] },
    { key: { correctIndices: [0], isMulti: false }, selected: [1] },
    { key: twoCorrect, selected: [0] },
    { key: threeCorrect, selected: [0, 1, 2, 3] },
    { key: { correctIndices: [3], isMulti: false }, selected: [3] },
    { key: { correctIndices: [1, 2], isMulti: true }, selected: [0, 1, 2, 3] },
  ].map((item, i) => ({ ...item, weight: weightAt(i + 1) }));

  it('scores a whole attempt under penalized: selecting all 4 does not pay, so it fails', () => {
    const result = scoreAttempt(attempt, 'penalized', 0.75);
    // Questions 2 and 6 score 0, so their weights only count in the divisor.
    const expected =
      (4 * 1 + 2 * 1.21 + (8 / 3) * 1.331 + 4 * 1.4641) / 7.71561;
    expect(result.scores).toEqual([4, 0, 2, 8 / 3, 4, 0]);
    expect(result.finalScore).toBeCloseTo(expected, 10);
    expect(result.percentage).toBeCloseTo((expected / 4) * 100, 10);
    expect(result.passed).toBe(false);
  });

  it('scores the same answers under proportional: selecting all 4 pays, so it passes', () => {
    const result = scoreAttempt(attempt, 'proportional', 0.75);
    // Question 2 scores 0, so its weight only counts in the divisor.
    const expected =
      (4 * 1 + 2 * 1.21 + 4 * 1.331 + 4 * 1.4641 + 4 * 1.61051) / 7.71561;
    expect(result.scores).toEqual([4, 0, 2, 4, 4, 4]);
    expect(result.finalScore).toBeCloseTo(expected, 10);
    expect(result.passed).toBe(true);
  });
});
