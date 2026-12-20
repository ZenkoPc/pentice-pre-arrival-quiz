import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { setupTestDatabase, truncateAll } from './test-db.js';

describe('attempts (rules enforced by Postgres)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects any update to an attempt once it is submitted', async () => {
    const building = await prisma.building.create({
      data: {
        name: 'Test building',
        rulesUrl: 'https://example.test/house-rules.md',
      },
    });
    const version = await prisma.rulesetVersion.create({
      data: {
        buildingId: building.id,
        contentHash: 'hash-1',
        rawMarkdown: '## Parking\n- A spot costs $18 per night.',
        sectionHashes: {},
      },
    });
    const attempt = await prisma.attempt.create({
      data: {
        token: 'token-1',
        guestRef: 'guest-1',
        buildingId: building.id,
        versionId: version.id,
        attemptNumber: 1,
        thresholdUsed: 0.75,
        multiPolicyUsed: 'penalized',
      },
    });

    // Submitting is the one change a pending attempt allows.
    await prisma.attempt.update({
      where: { id: attempt.id },
      data: {
        status: 'submitted',
        finalScore: 2.5,
        passed: false,
        submittedAt: new Date(),
      },
    });

    // After that, not even the pass result can be rewritten.
    await expect(
      prisma.attempt.update({
        where: { id: attempt.id },
        data: { passed: true },
      }),
    ).rejects.toThrow(/submitted and cannot change/);

    const stored = await prisma.attempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
    expect(stored.passed).toBe(false);
  });
});
