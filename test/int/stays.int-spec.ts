import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PrismaService } from '../../src/db/prisma.service.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  MessageSender,
  type GuestMessage,
} from '../../src/stays/message-sender.js';
import { StaysService } from '../../src/stays/stays.service.js';
import { setupTestDatabase, truncateAll } from './test-db.js';

class FakeSender extends MessageSender {
  sent: GuestMessage[] = [];

  send(message: GuestMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

describe('StaysService (Postgres)', () => {
  let prisma: PrismaClient;
  let sender: FakeSender;
  let stays: StaysService;
  let buildingId: number;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    sender = new FakeSender();
    stays = new StaysService(prisma as unknown as PrismaService, sender);
    const building = await prisma.building.create({
      data: { name: 'Harbor Lofts', rulesUrl: 'https://example.test/rules.md' },
    });
    buildingId = building.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function publishedVersion(hash: string): Promise<number> {
    const version = await prisma.rulesetVersion.create({
      data: {
        buildingId,
        contentHash: hash,
        rawMarkdown: '# House rules',
        sectionHashes: {},
        status: 'published',
        publishedAt: new Date(),
      },
    });
    return version.id;
  }

  const input = (reservationRef: string) => ({
    reservationRef,
    guestRef: 'guest-a',
    stayEndsOn: '2099-12-31',
  });

  it('records a stay on the active version and messages the guest once per reservation', async () => {
    await expect(stays.create(999, input('R-1'))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(stays.create(buildingId, input('R-1'))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    const versionA = await publishedVersion('a');
    await prisma.building.update({
      where: { id: buildingId },
      data: { activeVersionId: versionA },
    });

    const stay = await stays.create(buildingId, input('R-1'));
    expect(stay).toMatchObject({
      reservationRef: 'R-1',
      guestRef: 'guest-a',
      stayEndsOn: '2099-12-31',
      notifiedVersionId: versionA,
    });
    await expect(stays.create(buildingId, input('R-1'))).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(sender.sent.map((m) => m.reservationRef)).toEqual(['R-1']);

    // A returning guest: same guest and building, new reservation.
    await stays.create(buildingId, input('R-2'));
    expect(await prisma.guestStay.count()).toBe(2);
  });

  it('waits for a publish in progress and records the version it activates', async () => {
    const versionA = await publishedVersion('a');
    const versionB = await publishedVersion('b');
    await prisma.building.update({
      where: { id: buildingId },
      data: { activeVersionId: versionA },
    });

    let settled = false;
    const pending = await prisma.$transaction(async (tx) => {
      await tx.building.update({
        where: { id: buildingId },
        data: { activeVersionId: versionB },
      });
      const creating = stays.create(buildingId, input('R-1')).finally(() => {
        settled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      // Wrapped, so returning it does not await it inside the transaction.
      return { creating };
    });

    expect((await pending.creating).notifiedVersionId).toBe(versionB);
  });
});
