import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { MessageSender } from './message-sender.js';
import type { CreateStayInput } from './stays.schemas.js';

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

/** Guests who got the pre-arrival message, one stay per reservation. */
@Injectable()
export class StaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: MessageSender,
  ) {}

  /**
   * Records a stay with the building's active version, then sends the
   * pre-arrival message. FOR SHARE makes this wait for a publish that is moving
   * the active version, and makes a publish wait for this: the stay either gets
   * the new version, or is committed before the publish that will update it.
   */
  async create(buildingId: number, input: CreateStayInput): Promise<StayView> {
    const { stay, buildingName } = await this.prisma
      .$transaction(async (tx) => {
        const [building] = await tx.$queryRaw<
          { name: string; active_version_id: number | null }[]
        >`SELECT name, active_version_id FROM buildings WHERE id = ${buildingId} FOR SHARE`;
        if (!building) {
          throw new NotFoundException(`building ${buildingId} not found`);
        }
        if (building.active_version_id === null) {
          throw new ServiceUnavailableException(
            'this building has no published rules yet',
          );
        }
        const created = await tx.guestStay.create({
          data: {
            reservationRef: input.reservationRef,
            guestRef: input.guestRef,
            buildingId,
            stayEndsOn: new Date(input.stayEndsOn),
            notifiedVersionId: building.active_version_id,
          },
        });
        return { stay: created, buildingName: building.name };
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

    await this.sender.send({
      guestRef: stay.guestRef,
      reservationRef: stay.reservationRef,
      text: `Your stay at ${buildingName} is coming up. Please take the short house-rules quiz before you arrive.`,
    });
    return {
      id: stay.id,
      reservationRef: stay.reservationRef,
      guestRef: stay.guestRef,
      buildingId: stay.buildingId,
      stayEndsOn: stay.stayEndsOn.toISOString().slice(0, 10),
      notifiedVersionId: stay.notifiedVersionId,
      preArrivalSentAt: stay.preArrivalSentAt,
    };
  }
}
