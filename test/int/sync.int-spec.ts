import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaService } from '../../src/db/prisma.service.js';
import { contentHash } from '../../src/domain/sections.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { GenerationService } from '../../src/generation/generation.service.js';
import { LlmChainService } from '../../src/generation/llm/llm-chain.service.js';
import { RulesFetcherService } from '../../src/rules/rules-fetcher.service.js';
import { SyncService } from '../../src/rules/sync.service.js';
import { StayUpdatesService } from '../../src/stays/stay-updates.service.js';
import { FakeLlmClient, type FakeStep } from '../fakes/fake-llm-client.js';
import { FakeMessageSender } from '../fakes/fake-message-sender.js';
import { validMulti, validSingle } from '../fixtures/llm-replies.js';
import { setupTestDatabase, truncateAll } from './test-db.js';

// The real SyncService against Postgres, with a fake LLM and a fake fetcher.
// The rules are the Harbor Lofts "Parking" section, so the fixture replies
// pass every check.
const harbor = readFileSync(
  join(import.meta.dirname, '../fixtures/house-rules-harbor-lofts.md'),
  'utf8',
);
const parkingOnly = harbor.slice(
  harbor.indexOf('## Parking'),
  harbor.indexOf('## Smoking and pets'),
);

class FakeFetcher extends RulesFetcherService {
  markdown = parkingOnly;

  override fetchRules(): Promise<string> {
    return Promise.resolve(this.markdown);
  }
}

const validReply: FakeStep = {
  parsed: { questions: [validSingle, validMulti] },
};

describe('SyncService (Postgres, fake LLM)', () => {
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

  function buildSync(groqSteps: FakeStep[], missingLlmVars: string[] = []) {
    const groq = new FakeLlmClient('groq', groqSteps);
    const chain = new LlmChainService(
      groq,
      new FakeLlmClient('openrouter', []),
      {
        timeoutMs: 1000,
        retryBackoffMs: 0,
      },
    );
    const generation = new GenerationService(chain, {
      maxRegenerations: 2,
      sectionConcurrency: 1,
      minQuestions: 2,
    });
    const fetcher = new FakeFetcher();
    // The test client points at the test database; PrismaService only adds Nest hooks.
    const sender = new FakeMessageSender();
    const sync = new SyncService(
      prisma as unknown as PrismaService,
      fetcher,
      generation,
      new StayUpdatesService(prisma as unknown as PrismaService, sender, 0),
      missingLlmVars,
    );
    return { sync, groq, fetcher, sender };
  }

  const createBuilding = () =>
    prisma.building.create({
      data: {
        name: 'Harbor Lofts',
        rulesUrl: 'https://example.test/harbor.md',
      },
    });

  it('10 parallel syncs of the same rules make exactly 1 generation and 1 published version', async () => {
    const building = await createBuilding();
    const { sync, groq } = buildSync(
      Array.from({ length: 10 }, () => validReply),
    );

    const results = await Promise.all(
      Array.from({ length: 10 }, () => sync.startSync(building.id)),
    );
    await sync.waitForBackground();

    const versions = await prisma.rulesetVersion.findMany();
    expect(versions).toHaveLength(1);
    expect(versions[0].status).toBe('published');
    expect(new Set(results.map((r) => r.versionId))).toEqual(
      new Set([versions[0].id]),
    );
    expect(groq.calls).toBe(1);
    const stored = await prisma.building.findUniqueOrThrow({
      where: { id: building.id },
    });
    expect(stored.activeVersionId).toBe(versions[0].id);
    expect(await prisma.versionQuestion.count()).toBe(2);
    expect(await prisma.llmCall.count()).toBe(1);

    expect(await sync.startSync(building.id)).toEqual({
      versionId: versions[0].id,
      status: 'unchanged',
    });
  });

  it('marks a failed generation with its reason and keeps the previous version active', async () => {
    const building = await createBuilding();
    const { sync, fetcher } = buildSync([
      validReply,
      { parsed: null },
      { parsed: null },
      { parsed: null },
    ]);
    const first = await sync.startSync(building.id);
    await sync.waitForBackground();

    fetcher.markdown = `${parkingOnly}- Bicycles go in the rack by the garage entrance.\n`;
    const second = await sync.startSync(building.id);
    await sync.waitForBackground();

    expect(second).toEqual({
      versionId: expect.any(Number) as number,
      status: 'generating',
    });
    expect(second.versionId).not.toBe(first.versionId);
    const failed = await prisma.rulesetVersion.findUniqueOrThrow({
      where: { id: second.versionId },
    });
    expect(failed).toMatchObject({
      status: 'failed',
      failureReason: 'only 0 valid questions, need 2',
    });
    expect(
      await prisma.llmCall.count({ where: { versionId: second.versionId } }),
    ).toBe(3);
    const stored = await prisma.building.findUniqueOrThrow({
      where: { id: building.id },
    });
    expect(stored.activeVersionId).toBe(first.versionId);
  });

  it('reactivates the published version when the rules go back to it (A -> B -> A)', async () => {
    const building = await createBuilding();
    const { sync, groq, fetcher } = buildSync([validReply, validReply]);
    const contentA = parkingOnly;
    const contentB = `${parkingOnly}- Bicycles go in the rack by the garage entrance.\n`;

    const a = await sync.startSync(building.id);
    await sync.waitForBackground();
    fetcher.markdown = contentB;
    const b = await sync.startSync(building.id);
    await sync.waitForBackground();
    expect(
      (await prisma.building.findUniqueOrThrow({ where: { id: building.id } }))
        .activeVersionId,
    ).toBe(b.versionId);

    fetcher.markdown = contentA;
    const back = await sync.startSync(building.id);

    expect(back).toEqual({ versionId: a.versionId, status: 'reactivated' });
    const stored = await prisma.building.findUniqueOrThrow({
      where: { id: building.id },
    });
    expect(stored.activeVersionId).toBe(a.versionId);
    expect(groq.calls).toBe(2);
    expect(await prisma.rulesetVersion.count()).toBe(2);
    expect(await sync.startSync(building.id)).toEqual({
      versionId: a.versionId,
      status: 'unchanged',
    });
  });

  it('updates current guests after a publish and a revert, and not after a failed sync', async () => {
    const building = await createBuilding();
    const { sync, fetcher, sender } = buildSync([
      validReply,
      validReply,
      { parsed: null },
      { parsed: null },
      { parsed: null },
    ]);
    const runSync = async (markdown: string) => {
      fetcher.markdown = markdown;
      const result = await sync.startSync(building.id);
      await sync.waitForBackground();
      return result.versionId;
    };
    const a = await runSync(parkingOnly);
    await prisma.guestStay.create({
      data: {
        reservationRef: 'R-1',
        guestRef: 'guest-1',
        buildingId: building.id,
        stayEndsOn: new Date('2099-12-31'),
        notifiedVersionId: a,
      },
    });

    const b = await runSync(`${parkingOnly}- Bicycles go in the rack.\n`);
    expect(sender.sent).toHaveLength(1);
    await runSync(`${parkingOnly}- Scooters are not allowed.\n`);
    expect(sender.sent).toHaveLength(1);
    await runSync(parkingOnly);

    const sent = await prisma.stayUpdate.findMany({ orderBy: { id: 'asc' } });
    expect(sent.map((u) => [u.fromVersionId, u.toVersionId])).toEqual([
      [a, b],
      [b, a],
    ]);
    expect(sender.sent).toHaveLength(2);
  });

  it('takes over a version stuck in generating for more than 10 minutes', async () => {
    const building = await createBuilding();
    const stuck = await prisma.rulesetVersion.create({
      data: {
        buildingId: building.id,
        contentHash: contentHash(parkingOnly),
        rawMarkdown: parkingOnly,
        sectionHashes: {},
        status: 'generating',
        claimedAt: new Date(Date.now() - 11 * 60_000),
      },
    });
    const { sync } = buildSync([validReply]);

    const result = await sync.startSync(building.id);
    await sync.waitForBackground();

    expect(result).toEqual({ versionId: stuck.id, status: 'generating' });
    const taken = await prisma.rulesetVersion.findUniqueOrThrow({
      where: { id: stuck.id },
    });
    expect(taken.status).toBe('published');
    expect(taken.claimedAt.getTime()).toBeGreaterThan(
      stuck.claimedAt.getTime(),
    );
  });

  it('refuses to start when an LLM variable is missing, and creates no version', async () => {
    const building = await createBuilding();
    const { sync } = buildSync([], ['GROQ_API_KEY']);

    await expect(sync.startSync(building.id)).rejects.toThrow(
      'sync cannot generate questions: GROQ_API_KEY not set',
    );
    expect(await prisma.rulesetVersion.count()).toBe(0);
  });
});
