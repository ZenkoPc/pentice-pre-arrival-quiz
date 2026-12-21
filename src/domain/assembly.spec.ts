import { describe, expect, it } from 'vitest';
import type { Category } from '../generated/prisma/enums.js';
import { assembleQuiz, type BankQuestion } from './assembly.js';

const risk: Record<Category, number> = {
  check_in_out: 3,
  parking: 3,
  noise: 3,
  deposits_damages: 3,
  smoking: 3,
  guests_visitors: 2,
  pets: 2,
  emergencies: 2,
  trash: 1,
  amenities: 1,
};

const categories: Category[] = [
  'parking',
  'amenities',
  'pets',
  'noise',
  'trash',
  'emergencies',
];
// 12 questions, only one of them (id 12) multi-answer.
const bank: BankQuestion[] = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1,
  category: categories[i % categories.length],
  isMulti: i === 11,
}));

describe('assembleQuiz (seeded)', () => {
  it('gives the same quiz for the same seed, with a multi-answer question and risk ascending', () => {
    const options = { size: 6, risk, seed: 42 };

    const quiz = assembleQuiz([{ questions: bank }], options);

    expect(quiz).toEqual(assembleQuiz([{ questions: bank }], options));
    expect(quiz).not.toEqual(
      assembleQuiz([{ questions: bank }], { ...options, seed: 7 }),
    );
    expect(quiz?.map((q) => q.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(quiz?.map((q) => q.weight)).toEqual([
      1,
      1.1,
      1.1 ** 2,
      1.1 ** 3,
      1.1 ** 4,
      1.1 ** 5,
    ]);
    expect(quiz?.some((q) => q.questionId === 12)).toBe(true);
    const risks = (quiz ?? []).map(
      (q) => risk[bank[q.questionId - 1].category],
    );
    expect(risks).toEqual([...risks].sort((a, b) => a - b));
  });

  it('caps missed questions at half the quiz, then unseen ones, then the rest of the missed', () => {
    const missed = bank.slice(0, 5);
    const options = { size: 6, risk, seed: 1 };
    const isMissed = (id: number) => missed.some((q) => q.id === id);
    const missedIn = (quiz: ReturnType<typeof assembleQuiz>) =>
      (quiz ?? []).filter((q) => isMissed(q.questionId)).length;

    // Enough unseen: exactly floor(6 / 2) = 3 missed questions.
    const plenty = assembleQuiz(
      [{ questions: missed, max: 3 }, { questions: bank.slice(5, 11) }],
      options,
    );
    expect(plenty).toHaveLength(6);
    expect(missedIn(plenty)).toBe(3);

    // Only 2 unseen: 3 missed, 2 unseen, then 1 more missed.
    const short = assembleQuiz(
      [{ questions: missed, max: 3 }, { questions: bank.slice(5, 7) }],
      options,
    );
    expect(missedIn(short)).toBe(4);
    expect(new Set(short?.map((q) => q.questionId)).size).toBe(6);

    // Fewer candidates than the quiz size: null.
    expect(
      assembleQuiz(
        [
          { questions: missed.slice(0, 2), max: 3 },
          { questions: bank.slice(5, 7) },
        ],
        options,
      ),
    ).toBeNull();
  });
});
