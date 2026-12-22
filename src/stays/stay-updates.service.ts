import { Inject, Injectable, Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { quizConfig } from '../config/quiz.config.js';
import { PrismaService } from '../db/prisma.service.js';
import {
  changesAffectingStay,
  diffSections,
  updateMessage,
  type SectionChange,
} from '../domain/rules-diff.js';
import { splitSections, type Section } from '../domain/sections.js';
import type { Category } from '../generated/prisma/enums.js';
import { MessageSender } from './message-sender.js';
import { todayUtc } from './stays.schemas.js';

/** One changed section, as frozen in stay_updates.sections. */
export type UpdateSection = {
  key: string;
  heading: string;
  change: SectionChange;
  categories: Category[];
  /** Null when the section has no questions: risk unknown. */
  risk: number | null;
  /** The section's text; null when it did not exist in that version. */
  before: string | null;
  after: string | null;
};

interface VersionRules {
  sections: Map<string, Section>;
  hashes: Record<string, string>;
  categories: Record<string, Category[]>;
}

/** Wait before the one rerun of a job that failed, in ms. */
export const UPDATE_RETRY_BACKOFF_MS = Symbol('UPDATE_RETRY_BACKOFF_MS');

/**
 * Tells guests about rule changes that affect their stay. One job per publish.
 * An update is a guest's move from the version they know to the active one, and
 * recordUpdate makes each move once, so rerunning the job is always safe.
 */
@Injectable()
export class StayUpdatesService {
  private readonly logger = new Logger(StayUpdatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: MessageSender,
    @Inject(UPDATE_RETRY_BACKOFF_MS) private readonly retryBackoffMs: number,
  ) {}

  /**
   * The job. Never rejects: a failure reruns it once after a wait, and what is
   * still missing then is picked up by the building's next job.
   */
  async notifyStays(buildingId: number): Promise<void> {
    try {
      await this.run(buildingId);
    } catch (error) {
      this.logger.warn(
        `updates for building ${buildingId} failed, retrying: ${reasonOf(error)}`,
      );
      await sleep(this.retryBackoffMs);
      await this.run(buildingId).catch((retryError: unknown) => {
        this.logger.error(
          `updates for building ${buildingId} failed: ${reasonOf(retryError)}`,
        );
      });
    }
  }

  private async run(buildingId: number): Promise<void> {
    // First what an earlier job recorded but did not send, e.g. after a crash.
    await this.sendPending(buildingId);
    await this.recordUpdates(buildingId);
    await this.sendPending(buildingId);
  }

  /**
   * Records a pending update for every guest whose rules changed. Compares the
   * version active now, not the one that started the job, so a late job never
   * announces a version that was already replaced.
   */
  private async recordUpdates(buildingId: number): Promise<void> {
    const building = await this.prisma.building.findUniqueOrThrow({
      where: { id: buildingId },
      select: { name: true, activeVersionId: true },
    });
    const toVersionId = building.activeVersionId;
    if (toVersionId === null) return;

    const stays = await this.prisma.guestStay.findMany({
      where: {
        buildingId,
        stayEndsOn: { gte: new Date(todayUtc()) },
        notifiedVersionId: { not: toVersionId },
      },
      select: { id: true, notifiedVersionId: true },
      orderBy: { id: 'asc' },
    });
    if (stays.length === 0) return;

    const after = await this.loadRules(toVersionId);
    // One diff per version the guests know, not one per guest.
    for (const fromVersionId of new Set(
      stays.map((s) => s.notifiedVersionId),
    )) {
      const sections = changedSections(
        await this.loadRules(fromVersionId),
        after,
      );
      // Nothing that matters changed: the guest keeps the version they know.
      if (sections.length === 0) continue;
      const update = {
        fromVersionId,
        toVersionId,
        sections,
        categories: [...new Set(sections.flatMap((s) => s.categories))],
        message: updateMessage(building.name, sections),
      };
      for (const stay of stays) {
        if (stay.notifiedVersionId === fromVersionId) {
          await this.recordUpdate(buildingId, stay.id, update);
        }
      }
    }
  }

  /**
   * One short transaction per stay. The compare-and-set on notified_version_id
   * is the only guard against duplicates: a rerun or a parallel job finds the
   * guest already moved. There is no unique key on the version, because rules
   * can come back to one (A -> B -> A -> B) and each return is news. FOR SHARE holds back a publish until the
   * update is committed, so the job of that publish sees this guest's new
   * version. If the active version already moved on, that job handles the guest.
   */
  private async recordUpdate(
    buildingId: number,
    stayId: number,
    update: {
      fromVersionId: number;
      toVersionId: number;
      sections: UpdateSection[];
      categories: Category[];
      message: string;
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [building] = await tx.$queryRaw<
        { active_version_id: number | null }[]
      >`SELECT active_version_id FROM buildings WHERE id = ${buildingId} FOR SHARE`;
      if (building?.active_version_id !== update.toVersionId) return;
      const moved = await tx.guestStay.updateMany({
        where: { id: stayId, notifiedVersionId: update.fromVersionId },
        data: { notifiedVersionId: update.toVersionId },
      });
      // Already moved, by a parallel job.
      if (moved.count === 0) return;
      await tx.stayUpdate.create({ data: { stayId, ...update } });
    });
  }

  private async sendPending(buildingId: number): Promise<void> {
    const pending = await this.prisma.stayUpdate.findMany({
      where: {
        status: 'pending',
        stay: { buildingId, stayEndsOn: { gte: new Date(todayUtc()) } },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of pending) await this.sendUpdate(id);
  }

  /**
   * Sends one update and marks it sent or failed; failed is final. The row stays
   * locked while it is sent, and a parallel job skips it, so two jobs never send
   * the same update. A crash before the commit leaves it pending.
   */
  private async sendUpdate(updateId: number): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<{ id: number }[]>`
          SELECT id FROM stay_updates
          WHERE id = ${updateId} AND status = 'pending'
          FOR UPDATE SKIP LOCKED`;
        if (locked.length === 0) return;
        const { message, stay } = await tx.stayUpdate.findUniqueOrThrow({
          where: { id: updateId },
          select: {
            message: true,
            stay: { select: { guestRef: true, reservationRef: true } },
          },
        });
        const failure = await this.sender
          .send({
            idempotencyKey: `stay-update-${updateId}`,
            ...stay,
            text: message,
          })
          .then(
            () => null,
            (error: unknown) => reasonOf(error),
          );
        await tx.stayUpdate.update({
          where: { id: updateId },
          data:
            failure === null
              ? { status: 'sent', sentAt: new Date() }
              : { status: 'failed', failureReason: failure },
        });
        if (failure !== null) {
          this.logger.error(`stay update ${updateId} failed: ${failure}`);
        }
      },
      { timeout: 30_000 },
    );
  }

  private async loadRules(versionId: number): Promise<VersionRules> {
    const { rawMarkdown, questions } =
      await this.prisma.rulesetVersion.findUniqueOrThrow({
        where: { id: versionId },
        select: {
          rawMarkdown: true,
          questions: {
            select: {
              question: { select: { sectionKey: true, category: true } },
            },
          },
        },
      });
    const sections = splitSections(rawMarkdown);
    const categories = new Map<string, Category[]>();
    for (const { question } of questions) {
      const known = categories.get(question.sectionKey) ?? [];
      categories.set(question.sectionKey, [...known, question.category]);
    }
    return {
      sections: new Map(sections.map((s) => [s.key, s])),
      hashes: Object.fromEntries(sections.map((s) => [s.key, s.hash])),
      categories: Object.fromEntries(categories),
    };
  }
}

/** The changed sections that affect a stay, with their text before and after. */
function changedSections(
  before: VersionRules,
  after: VersionRules,
): UpdateSection[] {
  return changesAffectingStay(
    diffSections(before.hashes, after.hashes),
    { before: before.categories, after: after.categories },
    quizConfig.categoryRisk,
    quizConfig.notifications.minRisk,
  ).map((section) => {
    const old = before.sections.get(section.key);
    const current = after.sections.get(section.key);
    return {
      ...section,
      heading: (current ?? old)?.heading ?? section.key,
      before: old?.body ?? null,
      after: current?.body ?? null,
    };
  });
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
