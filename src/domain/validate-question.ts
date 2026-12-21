import { z } from 'zod';
import { missingKeyData, quoteInSection } from './grounding.js';
import { questionSchema, type ValidQuestion } from './question-schema.js';
import type { Section } from './sections.js';

// Runs every check on an LLM reply. Never throws: anything malformed becomes a
// rejection with a reason, which ends up in llm_calls.

export interface Rejection {
  reason: string;
  /** The question text, when there was one to read. */
  text: string | null;
}

export interface ReplyVerdict {
  accepted: ValidQuestion[];
  rejected: Rejection[];
}

const replyShape = z.object({ questions: z.array(z.unknown()) });

/** Splits a reply into accepted questions and rejections with reasons. */
export function validateReply(parsed: unknown, section: Section): ReplyVerdict {
  const reply = replyShape.safeParse(parsed);
  if (!reply.success) {
    return {
      accepted: [],
      rejected: [
        { reason: 'reply is not valid JSON in the expected shape', text: null },
      ],
    };
  }
  if (reply.data.questions.length === 0) {
    return {
      accepted: [],
      rejected: [{ reason: 'reply has no questions', text: null }],
    };
  }

  const verdict: ReplyVerdict = { accepted: [], rejected: [] };
  for (const candidate of reply.data.questions) {
    const result = validateQuestion(candidate, section);
    if (result.ok) verdict.accepted.push(result.question);
    else verdict.rejected.push(result.rejection);
  }
  return verdict;
}

type QuestionResult =
  { ok: true; question: ValidQuestion } | { ok: false; rejection: Rejection };

/** Schema, then quote, then key data; the first failure is the reason. */
export function validateQuestion(
  candidate: unknown,
  section: Section,
): QuestionResult {
  const parsed = questionSchema.safeParse(candidate);
  if (!parsed.success) {
    const reason = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'question'}: ${issue.message}`)
      .join('; ');
    return { ok: false, rejection: { reason, text: textOf(candidate) } };
  }

  const question = parsed.data;
  if (!quoteInSection(question.source_quote, section.body)) {
    return {
      ok: false,
      rejection: {
        reason: 'source_quote is not in the section',
        text: question.text,
      },
    };
  }

  const correctOptions = question.correct_indices.map(
    (index) => question.options[index],
  );
  const missing = missingKeyData(correctOptions, question.source_quote);
  if (missing.length > 0) {
    return {
      ok: false,
      rejection: {
        reason: `key data not in source_quote: ${missing.join(', ')}`,
        text: question.text,
      },
    };
  }
  return { ok: true, question };
}

function textOf(candidate: unknown): string | null {
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    'text' in candidate
  ) {
    return typeof candidate.text === 'string' ? candidate.text : null;
  }
  return null;
}
