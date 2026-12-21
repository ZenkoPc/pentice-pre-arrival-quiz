import { Injectable, NotFoundException } from '@nestjs/common';
import type { VersionStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../db/prisma.service.js';
import type {
  CreateBuildingInput,
  UpdateBuildingInput,
} from './buildings.schemas.js';

export interface BuildingView {
  id: number;
  name: string;
  rulesUrl: string;
  createdAt: Date;
  /** The version guests get quizzes from; null until the first publish. */
  activeVersion: {
    id: number;
    contentHash: string;
    publishedAt: Date | null;
    questionCount: number;
  } | null;
  /** The most recently claimed version, whatever its status. */
  latestVersion: {
    id: number;
    status: VersionStatus;
    failureReason: string | null;
    claimedAt: Date;
    publishedAt: Date | null;
  } | null;
}

@Injectable()
export class BuildingsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateBuildingInput): Promise<BuildingView> {
    const building = await this.prisma.building.create({ data: input });
    return this.get(building.id);
  }

  /** Updates the rules URL. Does not start a sync. */
  async update(id: number, input: UpdateBuildingInput): Promise<BuildingView> {
    const { count } = await this.prisma.building.updateMany({
      where: { id },
      data: { rulesUrl: input.rulesUrl },
    });
    if (count === 0) throw new NotFoundException(`building ${id} not found`);
    return this.get(id);
  }

  async get(id: number): Promise<BuildingView> {
    const building = await this.prisma.building.findUnique({
      where: { id },
      include: {
        activeVersion: {
          select: {
            id: true,
            contentHash: true,
            publishedAt: true,
            _count: { select: { questions: true } },
          },
        },
        versions: {
          orderBy: { claimedAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            failureReason: true,
            claimedAt: true,
            publishedAt: true,
          },
        },
      },
    });
    if (!building) throw new NotFoundException(`building ${id} not found`);

    const active = building.activeVersion;
    return {
      id: building.id,
      name: building.name,
      rulesUrl: building.rulesUrl,
      createdAt: building.createdAt,
      activeVersion: active && {
        id: active.id,
        contentHash: active.contentHash,
        publishedAt: active.publishedAt,
        questionCount: active._count.questions,
      },
      latestVersion: building.versions[0] ?? null,
    };
  }
}
