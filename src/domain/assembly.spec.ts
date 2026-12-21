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

    const quiz = assembleQuiz([bank], options);

    expect(quiz).toEqual(assembleQuiz([bank], options));
    expect(quiz).not.toEqual(assembleQuiz([bank], { ...options, seed: 7 }));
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

  it('takes missed questions first, then unseen ones, and returns null when too few remain', () => {
    const missed = bank.slice(0, 3);
    const unseen = bank.slice(3, 9);

    const retake = assembleQuiz([missed, unseen], { size: 6, risk, seed: 1 });

    const ids = new Set(retake?.map((q) => q.questionId));
    expect(ids.size).toBe(6);
    for (const question of missed) expect(ids.has(question.id)).toBe(true);
    expect(
      assembleQuiz([missed, bank.slice(3, 5)], { size: 6, risk, seed: 1 }),
    ).toBeNull();
  });
});
