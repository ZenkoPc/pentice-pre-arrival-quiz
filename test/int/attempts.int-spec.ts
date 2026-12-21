import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../src/auth/auth-user.js';
import type { PrismaService } from '../../src/db/prisma.service.js';
import type { Category } from '../../src/generated/prisma/enums.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OpsService } from '../../src/ops/ops.service.js';
import { AttemptsService } from '../../src/quiz/attempts.service.js';
import { setupTestDatabase, truncateAll } from './test-db.js';

// The real AttemptsService against Postgres, with a published bank of 18
// synthetic questions seeded directly (no sync, no LLM).
const guestA: AuthUser = { guestRef: 'guest-a', role: 'guest' };
const guestB: AuthUser = { guestRef: 'guest-b', role: 'guest' };
const guestC: AuthUser = { guestRef: 'guest-c', role: 'guest' };
const categories: Category[] = [
  'parking',
  'noise',
  'amenities',
  'pets',
  'trash',
  'check_in_out',
];

describe('AttemptsService (Postgres)', () => {
  let prisma: PrismaClient;
  let attempts: AttemptsService;
  let buildingId: number;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
    attempts = new AttemptsService(
      prisma as unknown as PrismaService,
      () => 42,
    );
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    const building = await prisma.building.create({
      data: {
        name: 'Harbor Lofts',
        rulesUrl: 'https://example.test/harbor.md',
      },
    });
    const version = await prisma.rulesetVersion.create({
      data: {
        buildingId: building.id,
        contentHash: 'hash-1',
        rawMarkdown: '# House rules',
        sectionHashes: {},
        status: 'published',
        publishedAt: new Date(),
      },
    });
    const questions = await prisma.question.createManyAndReturn({
      data: Array.from({ length: 18 }, (_, i) => ({
        originVersionId: version.id,
        sectionKey: `section-${i % 6}`,
        sectionHash: `hash-${i % 6}`,
        category: categories[i % 6],
        text: `Synthetic question ${i + 1}?`,
        options: ['A', 'B', 'C', 'D'],
        correctIndices: i % 4 === 0 ? [0, 1] : [0],
        isMulti: i % 4 === 0,
        sourceQuote: `Synthetic rule number ${i + 1} for the test bank.`,
      })),
      select: { id: true },
    });
    await prisma.versionQuestion.createMany({
      data: questions.map((q) => ({ versionId: version.id, questionId: q.id })),
    });
    await prisma.building.update({
      where: { id: building.id },
      data: { activeVersionId: version.id },
    });
    buildingId = building.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** Answers right at the given positions and wrong everywhere else. */
  async function answers(
    token: string,
    rightAt: (position: number) => boolean,
  ) {
    const attempt = await prisma.attempt.findUniqueOrThrow({
      where: { token },
      include: {
        questions: {
          include: { question: true },
          orderBy: { position: 'asc' },
        },
      },
    });
    return {
      answers: attempt.questions.map((q) => ({
        position: q.position,
        selected: rightAt(q.position) ? q.question.correctIndices : [3],
      })),
    };
  }

  async function questionIds(token: string): Promise<number[]> {
    const attempt = await prisma.attempt.findUniqueOrThrow({
      where: { token },
      include: { questions: { orderBy: { position: 'asc' } } },
    });
    return attempt.questions.map((q) => q.questionId);
  }

  it('a second submit gets 409, also when two arrive together', async () => {
    const { attempt } = await attempts.create(guestA, buildingId);
    const body = await answers(attempt.token, () => true);

    const results = await Promise.allSettled([
      attempts.submit(guestA, attempt.token, body),
      attempts.submit(guestA, attempt.token, body),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(ConflictException);
    await expect(
      attempts.submit(guestA, attempt.token, body),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await prisma.answer.count()).toBe(6);
    expect((await attempts.get(guestA, attempt.token)).result).toMatchObject({
      percentage: 100,
      passed: true,
    });
  });

  it("another guest's attempt is not found (404) on read, submit and retake", async () => {
    const { attempt } = await attempts.create(guestA, buildingId);
    const body = await answers(attempt.token, () => true);

    await expect(attempts.get(guestB, attempt.token)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      attempts.submit(guestB, attempt.token, body),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(attempts.retake(guestB, attempt.token)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(
      (
        await prisma.attempt.findUniqueOrThrow({
          where: { token: attempt.token },
        })
      ).status,
    ).toBe('pending');
  });

  it('retakes only after a failed attempt, never repeat a right answer, and stop at maxAttempts', async () => {
    // Creating again while pending returns the same frozen quiz.
    const first = await attempts.create(guestA, buildingId);
    const again = await attempts.create(guestA, buildingId);
    expect(first.created).toBe(true);
    expect(again).toEqual({ created: false, attempt: first.attempt });
    await expect(
      attempts.retake(guestA, first.attempt.token),
    ).rejects.toBeInstanceOf(ConflictException);

    // Attempt 1: right at positions 1 and 2 only, so it fails.
    const ids1 = await questionIds(first.attempt.token);
    const failed = await attempts.submit(
      guestA,
      first.attempt.token,
      await answers(first.attempt.token, (p) => p <= 2),
    );
    expect(failed.result?.passed).toBe(false);
    await expect(attempts.create(guestA, buildingId)).rejects.toBeInstanceOf(
      ConflictException,
    );

    // Attempt 2: none of the right answers; missed questions fill half the quiz.
    const second = await attempts.retake(guestA, first.attempt.token);
    const ids2 = await questionIds(second.token);
    expect(second.attemptNumber).toBe(2);
    expect(ids2).toHaveLength(6);
    for (const mastered of ids1.slice(0, 2))
      expect(ids2).not.toContain(mastered);
    // 4 missed, capped at floor(6 / 2) = 3; the other 3 are unseen.
    expect(ids2.filter((id) => ids1.slice(2).includes(id))).toHaveLength(3);

    // Attempts 2 and 3 fail; a 4th is over the maximum of 3.
    await attempts.submit(
      guestA,
      second.token,
      await answers(second.token, () => false),
    );
    const third = await attempts.retake(guestA, second.token);
    await attempts.submit(
      guestA,
      third.token,
      await answers(third.token, () => false),
    );
    await expect(attempts.retake(guestA, third.token)).rejects.toThrow(
      'no attempts left: the maximum is 3',
    );

    // A passed attempt cannot be retaken.
    const passer = await attempts.create(guestC, buildingId);
    await attempts.submit(
      guestC,
      passer.attempt.token,
      await answers(passer.attempt.token, () => true),
    );
    await expect(attempts.retake(guestC, passer.attempt.token)).rejects.toThrow(
      'you already passed this quiz',
    );
  });
  it('front desk shows each latest attempt; most-missed counts first attempts unless retakes are included', async () => {
    const ops = new OpsService(prisma as unknown as PrismaService);
    // The same seed gives guests A and B the same 6 questions on attempt 1.
    const a1 = (await attempts.create(guestA, buildingId)).attempt;
    const b1 = (await attempts.create(guestB, buildingId)).attempt;
    await attempts.submit(
      guestA,
      a1.token,
      await answers(a1.token, (p) => p <= 2),
    );
    await attempts.submit(
      guestB,
      b1.token,
      await answers(b1.token, () => true),
    );
    const a2 = await attempts.retake(guestA, a1.token);
    await attempts.submit(
      guestA,
      a2.token,
      await answers(a2.token, () => false),
    );

    const desk = await ops.frontDesk(buildingId);
    expect(
      desk.map((row) => [row.guestRef, row.attemptNumber, row.passed]),
    ).toEqual([
      ['guest-a', 2, false],
      ['guest-b', 1, true],
    ]);
    expect(desk[0].missedCategories.length).toBeGreaterThan(0);
    expect(desk[1]).toMatchObject({ percentage: 100, missedCategories: [] });

    const firstOnly = await ops.mostMissed(buildingId, false);
    expect(firstOnly).toHaveLength(6);
    expect(firstOnly.reduce((sum, row) => sum + row.timesAnswered, 0)).toBe(12);
    expect(firstOnly.slice(0, 4).every((row) => row.missRate === 0.5)).toBe(
      true,
    );
    expect(firstOnly[0]).toMatchObject({
      timesAnswered: 2,
      timesMissed: 1,
      averageScore: 2,
      guests: 2,
      guestsWhoMissed: 1,
    });
    expect(firstOnly.slice(4).every((row) => row.timesMissed === 0)).toBe(true);

    const withRetakes = await ops.mostMissed(buildingId, true);
    expect(withRetakes.reduce((sum, row) => sum + row.timesAnswered, 0)).toBe(
      18,
    );
  });
});
