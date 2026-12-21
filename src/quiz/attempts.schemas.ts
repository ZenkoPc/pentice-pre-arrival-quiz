import { z } from 'zod';

export const createAttemptSchema = z.object({
  buildingId: z.number().int().positive(),
});

export type CreateAttemptInput = z.infer<typeof createAttemptSchema>;

const unique = (values: number[]) => new Set(values).size === values.length;

/**
 * Answers by quiz position. A position left out (or with no selection) is
 * unanswered and scores 0. "At most 1 selection on a single-answer question"
 * needs the quiz, so the service checks it.
 */
export const submitSchema = z.object({
  answers: z
    .array(
      z.object({
        position: z.number().int().min(1),
        selected: z
          .array(z.number().int().min(0).max(3))
          .refine(unique, 'an option is selected twice'),
      }),
    )
    .refine(
      (answers) => unique(answers.map((a) => a.position)),
      'a position is answered twice',
    ),
});

export type SubmitInput = z.infer<typeof submitSchema>;
