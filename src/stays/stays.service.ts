import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { PrismaService } from '../db/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Category } from '../generated/prisma/enums.js';
import type { UpdateSection } from './stay-updates.service.js';
import { todayUtc, type CreateStayInput } from './stays.schemas.js';

export interface StayView {
  id: number;
  reservationRef: string;
  guestRef: string;
  buildingId: number;
  /** YYYY-MM-DD. */
  stayEndsOn: string;
  /** The rules version the guest was last told about. */
  notifiedVersionId: number;
  preArrivalSentAt: Date;
}

/** The rule changes of a guest's current stays at one building. */
export interface RuleUpdatesView {
  buildingId: number;
  stays: {
    reservationRef: string;
    /** YYYY-MM-DD. */
    stayEndsOn: string;
    /** Newest first. */
    updates: {
      fromVersionId: number;
      toVersionId: number;
      createdAt: Date;
      message: string;
      categories: Category[];
      sections: UpdateSection[];
    }[];
  }[];
}

/** Guests who got the pre-arrival message, one stay per reservation. */
@Injectable()
export class StaysService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records that the booking system sent the pre-arrival message, with the
   * building's active version. Sends nothing itself. FOR SHARE makes this wait
   * for a publish that is moving the active version, and makes a publish wait
   * for this: the stay either gets the new version, or is committed before the
   * publish that will update it.
   */
  async create(buildingId: number, input: CreateStayInput): Promise<StayView> {
    const stay = await this.prisma
      .$transaction(async (tx) => {
        const [building] = await tx.$queryRaw<
          { active_version_id: number | null }[]
        >`SELECT active_version_id FROM buildings WHERE id = ${buildingId} FOR SHARE`;
        if (!building) {
          throw new NotFoundException(`building ${buildingId} not found`);
        }
        if (building.active_version_id === null) {
          throw new ServiceUnavailableException(
            'this building has no published rules yet',
          );
        }
        return tx.guestStay.create({
          data: {
            reservationRef: input.reservationRef,
            guestRef: input.guestRef,
            buildingId,
            stayEndsOn: new Date(input.stayEndsOn),
            notifiedVersionId: building.active_version_id,
          },
        });
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            `reservation ${input.reservationRef} already has a stay`,
          );
        }
        throw error;
      });

    return {
      id: stay.id,
      reservationRef: stay.reservationRef,
      guestRef: stay.guestRef,
      buildingId: stay.buildingId,
      stayEndsOn: isoDate(stay.stayEndsOn),
      notifiedVersionId: stay.notifiedVersionId,
      preArrivalSentAt: stay.preArrivalSentAt,
    };
  }

  /**
   * Read-only. Every update is listed whatever its delivery status, so a guest
   * whose message failed can still see what changed.
   */
  async ruleUpdates(
    user: AuthUser,
    buildingId: number,
  ): Promise<RuleUpdatesView> {
    const stays = await this.prisma.guestStay.findMany({
      where: {
        guestRef: user.guestRef,
        buildingId,
        stayEndsOn: { gte: new Date(todayUtc()) },
      },
      orderBy: [{ stayEndsOn: 'asc' }, { id: 'asc' }],
      select: {
        reservationRef: true,
        stayEndsOn: true,
        updates: {
          orderBy: { id: 'desc' },
          select: {
            fromVersionId: true,
            toVersionId: true,
            createdAt: true,
            message: true,
            categories: true,
            sections: true,
          },
        },
      },
    });
    if (stays.length === 0) {
      throw new NotFoundException('you have no current stay at this building');
    }
    return {
      buildingId,
      stays: stays.map((stay) => ({
        reservationRef: stay.reservationRef,
        stayEndsOn: isoDate(stay.stayEndsOn),
        updates: stay.updates.map((update) => ({
          ...update,
          // Written only by StayUpdatesService, in this shape.
          sections: update.sections as unknown as UpdateSection[],
        })),
      })),
    };
  }
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
