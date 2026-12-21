import type { Category } from '../generated/prisma/enums.js';
import { weightAt } from './scoring.js';

// Builds a quiz from the question bank. Pure and seeded: the same seed and
// inputs always give the same quiz, so tests can pin it; production passes a
// fresh random seed per attempt and freezes the result in attempt_questions.

export interface BankQuestion {
  id: number;
  category: Category;
  isMulti: boolean;
}

export interface PlannedQuestion {
  questionId: number;
  /** 1-based; higher positions weigh more. */
  position: number;
  weight: number;
}

/** Candidates of one preference level; `max` caps how many come first. */
export interface CandidateGroup {
  questions: readonly BankQuestion[];
  /** Past the cap, the rest go to the end of the line, after every other group. */
  max?: number;
}

export interface AssemblyOptions {
  size: number;
  /** Higher risk goes later in the quiz, where it weighs more. */
  risk: Record<Category, number>;
  seed: number;
}

/** mulberry32: a small deterministic generator of numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Picks `size` questions from `groups`, taken in order of preference, each
 * group shuffled with the seed and cut at its `max`; what a cap leaves out is
 * used only after every group. If no pick is multi-answer but a candidate is,
 * the last pick (the least preferred) is swapped for it. The picks are then
 * ordered by category risk, lowest first, with ties in shuffled order, and
 * get their weights 1.1^(i-1). Null when there are fewer candidates than `size`.
 */
export function assembleQuiz(
  groups: readonly CandidateGroup[],
  options: AssemblyOptions,
): PlannedQuestion[] | null {
  const random = seededRandom(options.seed);
  const preferred: BankQuestion[] = [];
  const overflow: BankQuestion[] = [];
  for (const group of groups) {
    const shuffled = shuffle(group.questions, random);
    const cap = group.max ?? shuffled.length;
    preferred.push(...shuffled.slice(0, cap));
    overflow.push(...shuffled.slice(cap));
  }
  const candidates = [...preferred, ...overflow];
  if (candidates.length < options.size) return null;

  const picked = candidates.slice(0, options.size);
  if (!picked.some((q) => q.isMulti)) {
    const multi = candidates.slice(options.size).find((q) => q.isMulti);
    if (multi) picked[picked.length - 1] = multi;
  }

  return picked
    .map((question, order) => ({ question, order }))
    .sort(
      (a, b) =>
        options.risk[a.question.category] - options.risk[b.question.category] ||
        a.order - b.order,
    )
    .map(({ question }, index) => ({
      questionId: question.id,
      position: index + 1,
      weight: weightAt(index + 1),
    }));
}
