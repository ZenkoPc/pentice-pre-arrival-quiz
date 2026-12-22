import type { PrismaService } from '../../src/db/prisma.service.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { Category } from '../../src/generated/prisma/enums.js';
import { StayUpdatesService } from '../../src/stays/stay-updates.service.js';
import { StaysService } from '../../src/stays/stays.service.js';
import { FakeMessageSender } from '../fakes/fake-message-sender.js';
import { setupTestDatabase, truncateAll } from './test-db.js';

// The real job against Postgres, called directly, with versions seeded by hand
// (no sync, no LLM) and a fake sender.
const rules = (parking: string, pool = 'Open until 8:00 PM.') =>
  `# House rules\n\n## Parking\n\n${parking}\n\n## Pool\n\n${pool}\n`;
const PARKING_A = 'A spot costs $18 per night.';
const PARKING_B = 'A spot costs $25 per night.';

describe('StayUpdatesService (Postgres, fake sender)', () => {
  let prisma: PrismaClient;
  let sender: FakeMessageSender;
  let updates: StayUpdatesService;
  let buildingId: number;
  let versionA: number;
  let versionB: number;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    sender = new FakeMessageSender();
    updates = new StayUpdatesService(
      prisma as unknown as PrismaService,
      sender,
      0,
    );
    const building = await prisma.building.create({
      data: { name: 'Harbor Lofts', rulesUrl: 'https://example.test/rules.md' },
    });
    buildingId = building.id;
    versionA = await version('a', rules(PARKING_A));
    versionB = await version('b', rules(PARKING_B));
    await activate(versionA);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** A published version with one parking (risk 3) and one amenities (risk 1) question. */
  async function version(hash: string, rawMarkdown: string): Promise<number> {
    const { id } = await prisma.rulesetVersion.create({
      data: {
        buildingId,
        contentHash: hash,
        rawMarkdown,
        sectionHashes: {},
        status: 'published',
        publishedAt: new Date(),
      },
    });
    const bank: [string, Category][] = [
      ['parking', 'parking'],
      ['pool', 'amenities'],
    ];
    const questions = await prisma.question.createManyAndReturn({
      data: bank.map(([sectionKey, category]) => ({
        originVersionId: id,
        sectionKey,
        sectionHash: hash,
        category,
        text: `Synthetic question about ${sectionKey}?`,
        options: ['A', 'B', 'C', 'D'],
        correctIndices: [0],
        isMulti: false,
        sourceQuote: 'Synthetic quote for the test bank.',
      })),
      select: { id: true },
    });
    await prisma.versionQuestion.createMany({
      data: questions.map((q) => ({ versionId: id, questionId: q.id })),
    });
    return id;
  }

  const activate = (versionId: number) =>
    prisma.building.update({
      where: { id: buildingId },
      data: { activeVersionId: versionId },
    });

  const stay = (
    reservationRef: string,
    notifiedVersionId = versionA,
    stayEndsOn = '2099-12-31',
  ) =>
    prisma.guestStay.create({
      data: {
        reservationRef,
        guestRef: `guest-${reservationRef}`,
        buildingId,
        stayEndsOn: new Date(stayEndsOn),
        notifiedVersionId,
      },
    });

  const notifiedVersion = async (id: number) =>
    (await prisma.guestStay.findUniqueOrThrow({ where: { id } }))
      .notifiedVersionId;

  it('updates a current guest, with the changed high-risk section before and after', async () => {
    const guest = await stay('R-1');
    await activate(versionB);

    await updates.notifyStays(buildingId);

    const [update] = await prisma.stayUpdate.findMany();
    expect(update).toMatchObject({
      stayId: guest.id,
      fromVersionId: versionA,
      toVersionId: versionB,
      categories: ['parking'],
      status: 'sent',
      failureReason: null,
      sections: [
        {
          key: 'parking',
          heading: 'Parking',
          change: 'edited',
          categories: ['parking'],
          risk: 3,
          before: PARKING_A,
          after: PARKING_B,
        },
      ],
    });
    expect(update.sentAt).toBeInstanceOf(Date);
    expect(sender.sent).toEqual([
      {
        idempotencyKey: `stay-update-${update.id}`,
        guestRef: 'guest-R-1',
        reservationRef: 'R-1',
        text: update.message,
      },
    ]);
    expect(update.message).toContain('parking');
    expect(await notifiedVersion(guest.id)).toBe(versionB);
  });

  it('shows a guest the updates of all their current stays, and nobody else', async () => {
    const guest = { guestRef: 'guest-a', role: 'guest' as const };
    const own = { guestRef: guest.guestRef };
    for (const [ref, endsOn] of [
      ['R-1', '2099-01-01'],
      ['R-2', '2099-02-01'],
      ['R-past', '2020-01-01'],
    ]) {
      const { id } = await stay(ref, versionA, endsOn);
      await prisma.guestStay.update({ where: { id }, data: own });
    }
    await stay('R-other');
    // The second update fails to send: the guest still sees what changed.
    await activate(versionB);
    await updates.notifyStays(buildingId);
    sender.failWith = 'number not reachable';
    await activate(versionA);
    await updates.notifyStays(buildingId);

    const stays = new StaysService(prisma as unknown as PrismaService);
    const view = await stays.ruleUpdates(guest, buildingId);

    expect(view.stays.map((s) => [s.reservationRef, s.stayEndsOn])).toEqual([
      ['R-1', '2099-01-01'],
      ['R-2', '2099-02-01'],
    ]);
    for (const { updates: list } of view.stays) {
      expect(list.map((u) => u.toVersionId)).toEqual([versionA, versionB]);
      expect(list[1].sections).toMatchObject([
        { heading: 'Parking', before: PARKING_A, after: PARKING_B },
      ]);
    }
    await expect(
      stays.ruleUpdates({ guestRef: 'stranger', role: 'guest' }, buildingId),
    ).rejects.toThrow('you have no current stay at this building');
  });

  it('excludes a guest whose stay has ended', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    await stay('R-ended', versionA, yesterday.slice(0, 10));
    await stay('R-today', versionA, new Date().toISOString().slice(0, 10));
    await activate(versionB);

    await updates.notifyStays(buildingId);

    expect(sender.sent.map((m) => m.reservationRef)).toEqual(['R-today']);
  });

  it('excludes a guest already notified about this version', async () => {
    await stay('R-1', versionB);
    await activate(versionB);

    await updates.notifyStays(buildingId);

    expect(sender.tries).toBe(0);
    expect(await prisma.stayUpdate.count()).toBe(0);
  });

  it('sends nothing for a low-risk change, and still measures the next one from what the guest knows', async () => {
    const guest = await stay('R-1');
    const poolOnly = await version('c', rules(PARKING_A, 'Closed on Mondays.'));
    await activate(poolOnly);

    await updates.notifyStays(buildingId);
    expect(sender.tries).toBe(0);
    expect(await notifiedVersion(guest.id)).toBe(versionA);

    await activate(versionB);
    await updates.notifyStays(buildingId);
    expect(await prisma.stayUpdate.findMany()).toMatchObject([
      { fromVersionId: versionA, toVersionId: versionB },
    ]);
  });

  it('A -> B -> A tells the guest about both changes', async () => {
    const guest = await stay('R-1');
    await activate(versionB);
    await updates.notifyStays(buildingId);
    await activate(versionA);
    await updates.notifyStays(buildingId);

    const sent = await prisma.stayUpdate.findMany({ orderBy: { id: 'asc' } });
    expect(sent).toMatchObject([
      { toVersionId: versionB, sections: [{ after: PARKING_B }] },
      {
        toVersionId: versionA,
        sections: [{ before: PARKING_B, after: PARKING_A }],
      },
    ]);
    expect(sender.sent).toHaveLength(2);
    expect(await notifiedVersion(guest.id)).toBe(versionA);
  });

  it('A -> B -> A -> B tells the guest about all three changes', async () => {
    const guest = await stay('R-1');
    for (const next of [versionB, versionA, versionB]) {
      await activate(next);
      await updates.notifyStays(buildingId);
    }

    const sent = await prisma.stayUpdate.findMany({ orderBy: { id: 'asc' } });
    expect(sent.map((u) => [u.fromVersionId, u.toVersionId])).toEqual([
      [versionA, versionB],
      [versionB, versionA],
      [versionA, versionB],
    ]);
    expect(sender.sent).toHaveLength(3);
    expect(await notifiedVersion(guest.id)).toBe(versionB);
  });

  it('a fast A -> B -> A, reverted before the job of B runs, sends nothing', async () => {
    const guest = await stay('R-1');
    await activate(versionB);
    await activate(versionA);

    // The job of B, then the job of the revert.
    await updates.notifyStays(buildingId);
    await updates.notifyStays(buildingId);

    expect(sender.tries).toBe(0);
    expect(await prisma.stayUpdate.count()).toBe(0);
    expect(await notifiedVersion(guest.id)).toBe(versionA);
  });

  it('includes a guest messaged while the new version was generating', async () => {
    await prisma.rulesetVersion.update({
      where: { id: versionB },
      data: { status: 'generating', publishedAt: null },
    });
    const stays = new StaysService(prisma as unknown as PrismaService);
    const created = await stays.create(buildingId, {
      reservationRef: 'R-1',
      guestRef: 'guest-1',
      stayEndsOn: '2099-12-31',
    });
    expect(created.notifiedVersionId).toBe(versionA);
    await prisma.rulesetVersion.update({
      where: { id: versionB },
      data: { status: 'published', publishedAt: new Date() },
    });
    await activate(versionB);

    await updates.notifyStays(buildingId);

    expect(sender.sent.map((m) => m.reservationRef)).toEqual(['R-1']);
  });

  // No unique key on stay_updates: only the compare-and-set prevents duplicates.
  it('gives one update per guest when the job runs twice, also in parallel', async () => {
    const guests = [];
    for (let i = 0; i < 5; i++) guests.push(await stay(`R-${i}`));
    await activate(versionB);
    const other = new StayUpdatesService(
      prisma as unknown as PrismaService,
      sender,
      0,
    );

    await Promise.all([
      updates.notifyStays(buildingId),
      other.notifyStays(buildingId),
    ]);
    await updates.notifyStays(buildingId);

    expect(sender.sent.map((m) => m.reservationRef).sort()).toEqual(
      guests.map((g) => g.reservationRef),
    );
    expect(await prisma.stayUpdate.count({ where: { status: 'sent' } })).toBe(
      5,
    );
  });

  it('marks a rejected send failed with its reason, and never retries it', async () => {
    const guest = await stay('R-1');
    await activate(versionB);
    sender.failWith = 'number not reachable';

    await updates.notifyStays(buildingId);
    sender.failWith = null;
    await updates.notifyStays(buildingId);

    expect(sender.tries).toBe(1);
    expect(await prisma.stayUpdate.findMany()).toMatchObject([
      {
        stayId: guest.id,
        status: 'failed',
        failureReason: 'number not reachable',
        sentAt: null,
      },
    ]);
  });

  it('sends an update that a crashed job recorded but never sent', async () => {
    // What a crash after the commit leaves: the version moved, still pending.
    const guest = await stay('R-1', versionB);
    await activate(versionB);
    await prisma.stayUpdate.create({
      data: {
        stayId: guest.id,
        fromVersionId: versionA,
        toVersionId: versionB,
        categories: ['parking'],
        sections: [],
        message: 'Left over from a crash',
      },
    });

    await updates.notifyStays(buildingId);

    expect(sender.sent.map((m) => m.text)).toEqual(['Left over from a crash']);
    expect(await prisma.stayUpdate.findMany()).toMatchObject([
      { status: 'sent' },
    ]);
  });
});
