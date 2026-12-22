import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { quizConfig } from '../config/quiz.config.js';
import { PrismaService } from '../db/prisma.service.js';
import { redactProviderIds } from '../domain/redact.js';
import { contentHash, splitSections } from '../domain/sections.js';
import type { VersionStatus } from '../generated/prisma/enums.js';
import {
  GenerationService,
  type BankResult,
  type LlmCallRecord,
} from '../generation/generation.service.js';
import { MISSING_LLM_VARS } from '../generation/llm/llm-client.js';
import { StayUpdatesService } from '../stays/stay-updates.service.js';
import { RulesFetcherService } from './rules-fetcher.service.js';

export interface SyncResult {
  versionId: number;
  /**
   * `unchanged`: the rules match the active version. `reactivated`: they match
   * an older published version, which is active again. Nothing is generated
   * in either case.
   */
  status: VersionStatus | 'unchanged' | 'reactivated';
}

/** This run's ownership of a version: valid while claimed_at is unchanged. */
interface Claim {
  id: number;
  claimedAt: Date;
}

/**
 * Turns a building's current rules into a published version. The request
 * claims the version and returns; generation runs in the background, outside
 * any transaction or lock, and saving plus publishing happen in one
 * transaction guarded by the claim. Guest traffic never reaches this.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private readonly background = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetcher: RulesFetcherService,
    private readonly generation: GenerationService,
    private readonly stayUpdates: StayUpdatesService,
    @Inject(MISSING_LLM_VARS) private readonly missingLlmVars: string[],
  ) {}

  async startSync(buildingId: number): Promise<SyncResult> {
    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
      include: { activeVersion: { select: { id: true, contentHash: true } } },
    });
    if (!building)
      throw new NotFoundException(`building ${buildingId} not found`);

    const markdown = await this.fetchOrLastStored(
      building.id,
      building.rulesUrl,
    );
    const hash = contentHash(markdown);
    if (building.activeVersion?.contentHash === hash) {
      return { versionId: building.activeVersion.id, status: 'unchanged' };
    }

    if (this.missingLlmVars.length > 0) {
      throw new ServiceUnavailableException(
        `sync cannot generate questions: ${this.missingLlmVars.join(', ')} not set`,
      );
    }

    const claim = await this.claim(building.id, hash, markdown);
    if (!claim) {
      // Another sync owns this content (generating), or it was published
      // before and is no longer active: the rules went back to it (A -> B -> A).
      const existing = await this.prisma.rulesetVersion.findUniqueOrThrow({
        where: {
          buildingId_contentHash: {
            buildingId: building.id,
            contentHash: hash,
          },
        },
        select: { id: true, status: true },
      });
      if (
        existing.status === 'published' &&
        (await this.reactivate(building.id, existing.id))
      ) {
        this.track(this.stayUpdates.notifyStays(building.id));
        return { versionId: existing.id, status: 'reactivated' };
      }
      return { versionId: existing.id, status: existing.status };
    }

    this.track(this.generate(building.id, claim, markdown));
    return { versionId: claim.id, status: 'generating' };
  }

  /**
   * Makes a published version active again: its claimed_at moves to now(), so
   * the same compare-and-set as publish lets it replace the active version, and
   * a generation claimed earlier can no longer win over it.
   */
  private async reactivate(
    buildingId: number,
    versionId: number,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ claimed_at: Date }[]>`
        UPDATE ruleset_versions SET claimed_at = date_trunc('milliseconds', now())
        WHERE id = ${versionId} AND status = 'published'
        RETURNING claimed_at`;
      const row = rows[0];
      if (!row) return false;
      const moved = await tx.$executeRaw`
        UPDATE buildings SET active_version_id = ${versionId}
        WHERE id = ${buildingId}
          AND (active_version_id IS NULL
               OR (SELECT claimed_at FROM ruleset_versions WHERE id = buildings.active_version_id)
                  < ${row.claimed_at})`;
      return moved > 0;
    });
  }

  /** Resolves when every background job this instance started has finished. */
  async waitForBackground(): Promise<void> {
    // A generation starts the updates job, so wait again for what was added.
    while (this.background.size > 0) await Promise.all(this.background);
  }

  private async fetchOrLastStored(
    buildingId: number,
    url: string,
  ): Promise<string> {
    try {
      return await this.fetcher.fetchRules(url);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const last = await this.prisma.rulesetVersion.findFirst({
        where: { buildingId },
        orderBy: { claimedAt: 'desc' },
        select: { rawMarkdown: true },
      });
      if (!last) {
        throw new BadGatewayException(
          `${reason}, and there is no stored copy to fall back to`,
        );
      }
      this.logger.warn(`${reason}; using the last stored copy`);
      return last.rawMarkdown;
    }
  }

  /**
   * One statement decides who generates: a new row, or a failed one, or one
   * stuck in `generating` past the stale limit. Anything else returns no row.
   * claimed_at is cut to milliseconds so the Date read back compares equal.
   */
  private async claim(
    buildingId: number,
    hash: string,
    markdown: string,
  ): Promise<Claim | null> {
    const sectionHashes = JSON.stringify(
      Object.fromEntries(splitSections(markdown).map((s) => [s.key, s.hash])),
    );
    const staleMinutes = quizConfig.generation.staleClaimMinutes;
    const rows = await this.prisma.$queryRaw<
      { id: number; claimed_at: Date }[]
    >`
      INSERT INTO ruleset_versions
        (building_id, content_hash, raw_markdown, section_hashes, status, claimed_at)
      VALUES
        (${buildingId}, ${hash}, ${markdown}, ${sectionHashes}::jsonb, 'generating',
         date_trunc('milliseconds', now()))
      ON CONFLICT (building_id, content_hash) DO UPDATE
        SET status = 'generating',
            claimed_at = date_trunc('milliseconds', now()),
            failure_reason = NULL
        WHERE ruleset_versions.status = 'failed'
           OR (ruleset_versions.status = 'generating'
               AND ruleset_versions.claimed_at < now() - make_interval(mins => ${staleMinutes}::int))
      RETURNING id, claimed_at`;
    const row = rows[0];
    return row ? { id: row.id, claimedAt: row.claimed_at } : null;
  }

  /** The background part. Never rejects: any failure ends as a failed version. */
  private async generate(
    buildingId: number,
    claim: Claim,
    markdown: string,
  ): Promise<void> {
    let calls: LlmCallRecord[] = [];
    try {
      const bank = await this.generation.generateBank(markdown);
      calls = bank.llmCalls;
      if (bank.ok) await this.publish(buildingId, claim, bank);
      else
        await this.fail(
          claim,
          bank.failureReason ?? 'generation failed',
          calls,
        );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`sync of version ${claim.id} failed: ${reason}`);
      await this.fail(claim, reason, calls).catch((failError: unknown) => {
        this.logger.error(
          `could not mark version ${claim.id} failed: ${String(failError)}`,
        );
      });
    }
  }

  /**
   * One transaction: confirm the claim is still ours, save the questions, their
   * links and the LLM calls, then move the active pointer only if this version
   * was claimed after the active one, so a slow older run never wins.
   */
  private async publish(
    buildingId: number,
    claim: Claim,
    bank: BankResult,
  ): Promise<void> {
    const activated = await this.prisma.$transaction(
      async (tx) => {
        const owned = await tx.rulesetVersion.updateMany({
          where: {
            id: claim.id,
            status: 'generating',
            claimedAt: claim.claimedAt,
          },
          data: { status: 'published', publishedAt: new Date() },
        });
        if (owned.count === 0) {
          throw new Error(
            `version ${claim.id} was claimed again by another sync`,
          );
        }
        const questions = await tx.question.createManyAndReturn({
          data: bank.questions.map((q) => ({
            ...q,
            originVersionId: claim.id,
          })),
          select: { id: true },
        });
        await tx.versionQuestion.createMany({
          data: questions.map((q) => ({
            versionId: claim.id,
            questionId: q.id,
          })),
        });
        await tx.llmCall.createMany({
          data: llmCallRows(claim.id, bank.llmCalls),
        });
        return tx.$executeRaw`
          UPDATE buildings SET active_version_id = ${claim.id}
          WHERE id = ${buildingId}
            AND (active_version_id IS NULL
                 OR (SELECT claimed_at FROM ruleset_versions WHERE id = buildings.active_version_id)
                    < ${claim.claimedAt})`;
      },
      { timeout: 30_000 },
    );
    if (activated === 0) {
      this.logger.log(
        `version ${claim.id} published, but a newer version is already active`,
      );
      return;
    }
    this.track(this.stayUpdates.notifyStays(buildingId));
  }

  /** Marks the version failed (if the claim is still ours); the active version stays. */
  private async fail(
    claim: Claim,
    reason: string,
    calls: LlmCallRecord[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const owned = await tx.rulesetVersion.updateMany({
        where: {
          id: claim.id,
          status: 'generating',
          claimedAt: claim.claimedAt,
        },
        data: { status: 'failed', failureReason: reason },
      });
      if (owned.count > 0 && calls.length > 0) {
        await tx.llmCall.createMany({ data: llmCallRows(claim.id, calls) });
      }
    });
  }

  private track(job: Promise<void>): void {
    this.background.add(job);
    void job.finally(() => this.background.delete(job));
  }
}

function llmCallRows(versionId: number, calls: LlmCallRecord[]) {
  return calls.map((call) => ({
    versionId,
    sectionKey: call.sectionKey,
    provider: call.provider,
    model: call.model,
    tryNumber: call.tryNumber,
    latencyMs: call.latencyMs,
    inputTokens: call.inputTokens,
    outputTokens: call.outputTokens,
    acceptedCount: call.acceptedCount,
    rejected: call.rejected.map((r) => ({ reason: r.reason, text: r.text })),
    error: call.error === null ? null : redactProviderIds(call.error),
    fallbackUsed: call.fallbackUsed,
  }));
}
