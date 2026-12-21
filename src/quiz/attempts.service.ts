import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user.js';
import { quizConfig } from '../config/quiz.config.js';
import { PrismaService } from '../db/prisma.service.js';
import {
  assembleQuiz,
  type BankQuestion,
  type PlannedQuestion,
} from '../domain/assembly.js';
import { MAX_POINTS, scoreAttempt } from '../domain/scoring.js';
import { Prisma, type Attempt } from '../generated/prisma/client.js';
import type { AttemptStatus } from '../generated/prisma/enums.js';
import type { SubmitInput } from './attempts.schemas.js';

/** Returns a seed for question selection; injectable so tests can pin it. */
export const QUIZ_SEED = Symbol('QUIZ_SEED');

/** The quiz as a guest sees it: never the answer key or the quote. */
export interface AttemptView {
  token: string;
  buildingId: number;
  attemptNumber: number;
  status: AttemptStatus;
  createdAt: Date;
  submittedAt: Date | null;
  questions: {
    position: number;
    text: string;
    options: string[];
    isMulti: boolean;
  }[];
  result: {
    finalScore: number;
    percentage: number;
    passed: boolean;
    scores: { position: number; score: number }[];
  } | null;
}

/**
 * A guest's attempts. Every lookup is scoped by the token's guestRef, so
 * another guest's attempt is simply not found (404). No LLM and no fetch here.
 */
@Injectable()
export class AttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(QUIZ_SEED) private readonly nextSeed: () => number,
  ) {}

  /**
   * The guest's first attempt for a building. Idempotent while it is pending:
   * the same attempt comes back (created false). 409 once it is submitted.
   */
  async create(
    user: AuthUser,
    buildingId: number,
  ): Promise<{ created: boolean; attempt: AttemptView }> {
    const pending = await this.pendingOrConflict(user, buildingId);
    if (pending) return { created: false, attempt: await this.view(pending) };

    const versionId = await this.activeVersionId(buildingId);
    const bank = await this.bank(versionId);
    const plan = assembleQuiz([{ questions: bank }], this.assemblyOptions());
    if (!plan) {
      throw new ServiceUnavailableException(
        `the question bank has ${bank.length} questions, fewer than the quiz size ${quizConfig.quizSize}`,
      );
    }
    try {
      const attempt = await this.insert(user, buildingId, versionId, 1, plan);
      return { created: true, attempt: await this.view(attempt) };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A parallel request created it first: same answer as a repeat call.
      const winner = await this.pendingOrConflict(user, buildingId);
      if (winner) return { created: false, attempt: await this.view(winner) };
      throw new ConflictException(
        'an attempt for this building was just submitted',
      );
    }
  }

  async get(user: AuthUser, token: string): Promise<AttemptView> {
    return this.view(await this.findOwn(user, token));
  }

  /** Scores and stores the answers once; a second submit gets 409. */
  async submit(
    user: AuthUser,
    token: string,
    input: SubmitInput,
  ): Promise<AttemptView> {
    const attempt = await this.findOwn(user, token);
    if (attempt.status === 'submitted') throw alreadySubmitted();

    const quiz = await this.prisma.attemptQuestion.findMany({
      where: { attemptId: attempt.id },
      orderBy: { position: 'asc' },
      include: {
        question: { select: { correctIndices: true, isMulti: true } },
      },
    });
    const selections = new Map(
      input.answers.map((a) => [a.position, a.selected]),
    );
    for (const position of selections.keys()) {
      if (!quiz.some((q) => q.position === position)) {
        throw new BadRequestException(
          `position ${position} is not in this quiz`,
        );
      }
    }
    const items = quiz.map((q) => {
      const selected = selections.get(q.position) ?? [];
      if (!q.question.isMulti && selected.length > 1) {
        throw new BadRequestException(
          `position ${q.position} is single-answer: select at most 1 option`,
        );
      }
      return { key: q.question, selected, weight: q.weight };
    });
    const result = scoreAttempt(
      items,
      attempt.multiPolicyUsed,
      attempt.thresholdUsed,
    );

    await this.prisma.$transaction(async (tx) => {
      // The conditional update is the guard: of two parallel submits, the
      // second waits for the first, re-checks the status and updates nothing.
      const { count } = await tx.attempt.updateMany({
        where: { id: attempt.id, status: 'pending' },
        data: {
          status: 'submitted',
          finalScore: result.finalScore,
          passed: result.passed,
          submittedAt: new Date(),
        },
      });
      if (count === 0) throw alreadySubmitted();
      await tx.answer.createMany({
        data: quiz.map((q, i) => ({
          attemptId: attempt.id,
          questionId: q.questionId,
          selected: items[i].selected,
          score: result.scores[i],
        })),
      });
    });
    return this.get(user, token);
  }

  /**
   * A new attempt after a failed one, below maxAttempts. Never repeats a
   * question this guest scored 4 on. Missed questions fill at most half the
   * quiz, then unseen ones, then the rest of the missed if still short: a
   * guest who missed everything must not get the same quiz reordered, where
   * the per-question scores would let them pass by elimination.
   */
  async retake(user: AuthUser, token: string): Promise<AttemptView> {
    const { buildingId } = await this.findOwn(user, token);
    const latest = await this.prisma.attempt.findFirstOrThrow({
      where: { guestRef: user.guestRef, buildingId },
      orderBy: { attemptNumber: 'desc' },
    });
    if (latest.status === 'pending') {
      throw new ConflictException(
        'submit your current attempt before a retake',
      );
    }
    if (latest.passed)
      throw new ConflictException('you already passed this quiz');
    if (latest.attemptNumber >= quizConfig.maxAttempts) {
      throw new ConflictException(
        `no attempts left: the maximum is ${quizConfig.maxAttempts}`,
      );
    }

    const versionId = await this.activeVersionId(buildingId);
    const bank = await this.bank(versionId);
    const history = await this.prisma.answer.findMany({
      where: {
        attemptQuestion: { attempt: { guestRef: user.guestRef, buildingId } },
      },
      select: { questionId: true, score: true },
    });
    const mastered = new Set(
      history.filter((a) => a.score >= MAX_POINTS).map((a) => a.questionId),
    );
    const seen = new Set(history.map((a) => a.questionId));
    const missed = bank.filter((q) => seen.has(q.id) && !mastered.has(q.id));
    const unseen = bank.filter((q) => !seen.has(q.id));

    const plan = assembleQuiz(
      [
        { questions: missed, max: Math.floor(quizConfig.quizSize / 2) },
        { questions: unseen },
      ],
      this.assemblyOptions(),
    );
    if (!plan) {
      throw new ConflictException(
        `only ${missed.length + unseen.length} questions are left that you have not answered right; a retake needs ${quizConfig.quizSize}`,
      );
    }
    try {
      const attempt = await this.insert(
        user,
        buildingId,
        versionId,
        latest.attemptNumber + 1,
        plan,
      );
      return this.view(attempt);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException('a retake was just created');
      throw error;
    }
  }

  /** The latest attempt if it is pending; 409 if it is submitted; null if none. */
  private async pendingOrConflict(
    user: AuthUser,
    buildingId: number,
  ): Promise<Attempt | null> {
    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
    });
    if (!building)
      throw new NotFoundException(`building ${buildingId} not found`);
    const latest = await this.prisma.attempt.findFirst({
      where: { guestRef: user.guestRef, buildingId },
      orderBy: { attemptNumber: 'desc' },
    });
    if (latest?.status === 'submitted') {
      throw new ConflictException(
        'your attempt for this building is submitted; use POST /v1/attempts/:token/retakes',
      );
    }
    return latest;
  }

  private async activeVersionId(buildingId: number): Promise<number> {
    const building = await this.prisma.building.findUniqueOrThrow({
      where: { id: buildingId },
    });
    if (building.activeVersionId === null) {
      throw new ServiceUnavailableException(
        'this building has no published quiz yet',
      );
    }
    return building.activeVersionId;
  }

  /** The version's questions, in id order so a seed always gives the same quiz. */
  private async bank(versionId: number): Promise<BankQuestion[]> {
    const links = await this.prisma.versionQuestion.findMany({
      where: { versionId },
      orderBy: { questionId: 'asc' },
      select: {
        question: { select: { id: true, category: true, isMulti: true } },
      },
    });
    return links.map((link) => link.question);
  }

  private assemblyOptions() {
    return {
      size: quizConfig.quizSize,
      risk: quizConfig.categoryRisk,
      seed: this.nextSeed(),
    };
  }

  /** One transaction: the attempt with its frozen threshold, policy, order and weights. */
  private insert(
    user: AuthUser,
    buildingId: number,
    versionId: number,
    attemptNumber: number,
    plan: PlannedQuestion[],
  ): Promise<Attempt> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await tx.attempt.create({
        data: {
          token: randomBytes(32).toString('base64url'),
          guestRef: user.guestRef,
          buildingId,
          versionId,
          attemptNumber,
          thresholdUsed: quizConfig.passThreshold,
          multiPolicyUsed: quizConfig.multiAnswerPolicy,
        },
      });
      await tx.attemptQuestion.createMany({
        data: plan.map((q) => ({ attemptId: attempt.id, ...q })),
      });
      return attempt;
    });
  }

  private async findOwn(user: AuthUser, token: string): Promise<Attempt> {
    const attempt = await this.prisma.attempt.findFirst({
      where: { token, guestRef: user.guestRef },
    });
    if (!attempt) throw new NotFoundException('attempt not found');
    return attempt;
  }

  private async view(attempt: Attempt): Promise<AttemptView> {
    const quiz = await this.prisma.attemptQuestion.findMany({
      where: { attemptId: attempt.id },
      orderBy: { position: 'asc' },
      include: {
        question: { select: { text: true, options: true, isMulti: true } },
        answer: { select: { score: true } },
      },
    });
    const submitted =
      attempt.status === 'submitted' &&
      attempt.finalScore !== null &&
      attempt.passed !== null;
    return {
      token: attempt.token,
      buildingId: attempt.buildingId,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      createdAt: attempt.createdAt,
      submittedAt: attempt.submittedAt,
      questions: quiz.map((q) => ({ position: q.position, ...q.question })),
      result: submitted
        ? {
            finalScore: attempt.finalScore ?? 0,
            percentage: ((attempt.finalScore ?? 0) / MAX_POINTS) * 100,
            passed: attempt.passed ?? false,
            scores: quiz.map((q) => ({
              position: q.position,
              score: q.answer?.score ?? 0,
            })),
          }
        : null,
    };
  }
}

function alreadySubmitted(): ConflictException {
  return new ConflictException('this attempt is already submitted');
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
