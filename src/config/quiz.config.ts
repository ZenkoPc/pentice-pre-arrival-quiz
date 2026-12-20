import { z } from 'zod';
import type { Category, MultiPolicy } from '../generated/prisma/enums.js';

// Every tunable quiz rule lives in this one file. Category and MultiPolicy are
// type-only imports from the Prisma schema, so the schema stays the single list
// of categories and policies, and a category missing below fails to compile.
// LLM timeouts join this file in the generation stage.

/** How much a category matters. 3 (high) = money or the stay is at stake. */
export type Risk = 1 | 2 | 3;

export interface QuizConfig {
  /** Share of the maximum score needed to pass, in (0, 1]. */
  passThreshold: number;
  /** Questions per quiz; the brief asks for 5 to 8. */
  quizSize: number;
  /** Attempts a guest gets per building. */
  maxAttempts: number;
  /** How multi-answer questions are scored; each attempt freezes its own copy. */
  multiAnswerPolicy: MultiPolicy;
  /** Higher risk questions go later in the quiz, where they weigh more. */
  categoryRisk: Record<Category, Risk>;
}

// TypeScript checks the shape; zod checks the ranges a type can't express.
const rangesSchema = z.object({
  passThreshold: z.number().gt(0).lte(1),
  quizSize: z.number().int().min(5).max(8),
  maxAttempts: z.number().int().min(1),
});

function checkRanges(config: QuizConfig): QuizConfig {
  const result = rangesSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid quiz config:\n${z.prettifyError(result.error)}`);
  }
  return config;
}

export const quizConfig: QuizConfig = checkRanges({
  passThreshold: 0.75,
  quizSize: 6,
  maxAttempts: 3,
  multiAnswerPolicy: 'penalized',
  categoryRisk: {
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
  },
});
