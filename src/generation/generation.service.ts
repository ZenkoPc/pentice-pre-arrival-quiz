import { Inject, Injectable } from '@nestjs/common';
import type { Category } from '../generated/prisma/enums.js';
import { splitSections, type Section } from '../domain/sections.js';
import { validateReply, type Rejection } from '../domain/validate-question.js';
import { LlmChainService, type LlmTry } from './llm/llm-chain.service.js';
import { mapWithConcurrency } from './map-with-concurrency.js';
import { buildPrompt } from './prompt.js';

export interface GenerationLimits {
  /** Extra calls for a section whose reply gave 0 accepted questions. */
  maxRegenerations: number;
  sectionConcurrency: number;
  /** Fewer valid questions than this and the bank fails (the quiz size). */
  minQuestions: number;
}

export const GENERATION_LIMITS = Symbol('GENERATION_LIMITS');

/** A validated question, shaped for the `questions` table. */
export interface GeneratedQuestion {
  sectionKey: string;
  sectionHash: string;
  category: Category;
  text: string;
  options: string[];
  correctIndices: number[];
  isMulti: boolean;
  sourceQuote: string;
}

/** One row for `llm_calls`; sync adds the version id. */
export interface LlmCallRecord extends LlmTry {
  sectionKey: string;
  /** 1-based within the section, across retries, fallbacks and regenerations. */
  tryNumber: number;
  acceptedCount: number;
  rejected: Rejection[];
}

export interface SectionReport {
  key: string;
  heading: string;
  accepted: number;
  rejected: Rejection[];
  /** Both providers failed, so the section has no questions. */
  outage: boolean;
}

export interface BankResult {
  /** At least `minQuestions` valid questions survived. */
  ok: boolean;
  failureReason: string | null;
  questions: GeneratedQuestion[];
  sections: SectionReport[];
  llmCalls: LlmCallRecord[];
}

interface SectionResult {
  questions: GeneratedQuestion[];
  report: SectionReport;
  calls: LlmCallRecord[];
}

/**
 * Turns house rules into a validated question bank: one LLM chain call per
 * section, every question checked, a section regenerated only when a reply
 * gives 0 accepted questions. An outage is never regenerated. Never throws.
 */
@Injectable()
export class GenerationService {
  constructor(
    private readonly chain: LlmChainService,
    @Inject(GENERATION_LIMITS) private readonly limits: GenerationLimits,
  ) {}

  async generateBank(markdown: string): Promise<BankResult> {
    const results = await mapWithConcurrency(
      splitSections(markdown),
      this.limits.sectionConcurrency,
      (section) => this.generateSection(section),
    );
    const questions = results.flatMap((result) => result.questions);
    const ok = questions.length >= this.limits.minQuestions;
    return {
      ok,
      failureReason: ok
        ? null
        : `only ${questions.length} valid questions, need ${this.limits.minQuestions}`,
      questions,
      sections: results.map((result) => result.report),
      llmCalls: results.flatMap((result) => result.calls),
    };
  }

  private async generateSection(section: Section): Promise<SectionResult> {
    const calls: LlmCallRecord[] = [];
    const rejected: Rejection[] = [];
    const report = (accepted: number, outage: boolean): SectionReport => ({
      key: section.key,
      heading: section.heading,
      accepted,
      rejected,
      outage,
    });

    for (let round = 0; round <= this.limits.maxRegenerations; round++) {
      const result = await this.chain.run(buildPrompt(section));
      const records: LlmCallRecord[] = result.tries.map((t, i) => ({
        ...t,
        sectionKey: section.key,
        tryNumber: calls.length + i + 1,
        acceptedCount: 0,
        rejected: [],
      }));
      calls.push(...records);

      if (!result.ok) {
        return { questions: [], report: report(0, true), calls };
      }

      const verdict = validateReply(result.parsed, section);
      // The last try is the one that answered; the verdict belongs to it.
      const answered = records.at(-1);
      if (answered) {
        answered.acceptedCount = verdict.accepted.length;
        answered.rejected = verdict.rejected;
      }
      rejected.push(...verdict.rejected);

      if (verdict.accepted.length > 0) {
        const questions = verdict.accepted.map((q) => ({
          sectionKey: section.key,
          sectionHash: section.hash,
          category: q.category,
          text: q.text,
          options: q.options,
          correctIndices: q.correct_indices,
          isMulti: q.is_multi,
          sourceQuote: q.source_quote,
        }));
        return { questions, report: report(questions.length, false), calls };
      }
    }
    return { questions: [], report: report(0, false), calls };
  }
}
