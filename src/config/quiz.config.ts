import { z } from 'zod';
import type { Category, MultiPolicy } from '../generated/prisma/enums.js';
import { env } from './env.js';

// Every tunable quiz rule lives in this one file. Category and MultiPolicy are
// type-only imports from the Prisma schema, so the schema stays the single list
// of categories and policies, and a category missing below fails to compile.
// The LLM timeout comes from env (LLM_TIMEOUT_MS) so it can change per deploy.

/** How much a category matters. 3 (high) = money or the stay is at stake. */
export type Risk = 1 | 2 | 3;

export interface GenerationSettings {
  /** Timeout for each LLM call, in ms (env LLM_TIMEOUT_MS). */
  llmTimeoutMs: number;
  /** Wait before the one retry of a transient Groq failure, in ms. */
  retryBackoffMs: number;
  /** Extra calls for a section whose reply gave 0 accepted questions. */
  maxRegenerations: number;
  /** Sections generated at the same time, to respect free-tier rate limits. */
  sectionConcurrency: number;
  /** Timeout for fetching a building's house rules, in ms. */
  fetchTimeoutMs: number;
  /** A version still `generating` after this long can be claimed again (crash, restart). */
  staleClaimMinutes: number;
  /** Largest rules file a fetch accepts, in bytes; it is stored and sent to the LLM. */
  maxRulesBytes: number;
}

export interface NotificationSettings {
  /**
   * Lowest category risk whose rules change sends a guest an update during
   * their stay. 3 = only money or the stay at stake.
   */
  minRisk: Risk;
}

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
  generation: GenerationSettings;
  notifications: NotificationSettings;
}

// TypeScript checks the shape; zod checks the ranges a type can't express.
const rangesSchema = z.object({
  passThreshold: z.number().gt(0).lte(1),
  quizSize: z.number().int().min(5).max(8),
  maxAttempts: z.number().int().min(1),
  generation: z.object({
    llmTimeoutMs: z.number().int().positive(),
    retryBackoffMs: z.number().int().min(0),
    maxRegenerations: z.number().int().min(0),
    sectionConcurrency: z.number().int().min(1),
    fetchTimeoutMs: z.number().int().positive(),
    staleClaimMinutes: z.number().int().positive(),
    maxRulesBytes: z.number().int().positive(),
  }),
  notifications: z.object({
    minRisk: z.number().int().min(1).max(3),
  }),
});

function checkRanges(config: QuizConfig): QuizConfig {
  const result = rangesSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid quiz config:\n${z.prettifyError(result.error)}`);
  }
  return config;
}

/**
 * Valid questions a version needs to publish: enough for a first attempt and
 * every retake without repeating a question the guest answered right.
 */
export function bankMinimum(config: QuizConfig): number {
  return config.quizSize * config.maxAttempts;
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
  generation: {
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
    // Groq free tier: 8,000 tokens a minute, about 1,500 per section call;
    // its 429 asks to wait 2-12 s, so the one retry waits 10 s, one call at a time.
    retryBackoffMs: 10000,
    maxRegenerations: 2,
    sectionConcurrency: 1,
    fetchTimeoutMs: 10000,
    staleClaimMinutes: 10,
    maxRulesBytes: 256 * 1024,
  },
  notifications: {
    minRisk: 3,
  },
});
