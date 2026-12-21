import { z } from 'zod';
// A value import, not `import type`: zod needs the category values at runtime.
// The generated file is a plain object and does not load the Prisma client.
import { Category } from '../generated/prisma/enums.js';

const CATEGORY_LIST = Object.values(Category).join(', ');

// Two schemas on purpose. The response schema goes to withStructuredOutput and
// only describes the shape: with includeRaw, LangChain sets `parsed` to null
// when the whole reply fails its schema, so strict rules there would throw away
// a section's good questions along with one bad one. The strict question
// schema then runs on each question, so a bad one is rejected on its own.
// Every field is required (none optional), which Groq's strict mode needs.

export const generationResponseSchema = z
  .object({
    questions: z.array(
      z.object({
        text: z
          .string()
          .describe('The question, answerable from this section alone.'),
        options: z.array(z.string()).describe('Exactly 4 different options.'),
        correct_indices: z
          .array(z.number().int())
          .describe(
            '0-based positions of the correct options: 1 for a single-answer question, 2 or 3 for multi-answer.',
          ),
        is_multi: z
          .boolean()
          .describe('true when 2 or 3 options are correct, false when 1 is.'),
        category: z.string().describe(`Exactly one of: ${CATEGORY_LIST}.`),
        source_quote: z
          .string()
          .describe(
            'A passage copied word for word from the section that contains every fact the correct options use.',
          ),
      }),
    ),
  })
  .describe('Quiz questions generated from one house-rules section.');

export const questionSchema = z
  .object({
    text: z.string().trim().min(1, 'is empty'),
    options: z
      .array(z.string().trim().min(1, 'an option is empty'))
      .length(4, 'needs exactly 4 options')
      .refine(
        (options) =>
          new Set(options.map((o) => o.toLowerCase())).size === options.length,
        'options must be different',
      ),
    correct_indices: z
      .array(z.number().int().min(0).max(3))
      .min(1, 'needs at least 1 correct index')
      .max(3, 'all 4 options cannot be correct')
      .refine(
        (indices) => new Set(indices).size === indices.length,
        'has a repeated index',
      ),
    is_multi: z.boolean(),
    category: z.enum(Category),
    source_quote: z.string().trim().min(20, 'must be at least 20 characters'),
  })
  .refine(
    (q) =>
      q.is_multi
        ? q.correct_indices.length >= 2
        : q.correct_indices.length === 1,
    {
      message: 'single answer needs 1 correct index, multi-answer needs 2 or 3',
      path: ['correct_indices'],
    },
  );

export type ValidQuestion = z.infer<typeof questionSchema>;
