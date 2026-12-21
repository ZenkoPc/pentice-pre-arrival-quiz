import {
  Controller,
  Get,
  Query,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { Roles } from '../auth/roles.js';
import {
  frontDeskQuerySchema,
  mostMissedQuerySchema,
  type FrontDeskQuery,
  type MostMissedQuery,
} from './ops.schemas.js';
import {
  OpsService,
  type FrontDeskRow,
  type MostMissedRow,
} from './ops.service.js';

const validate = [StandardSchemaValidationPipe];

@Roles('staff')
@Controller('v1')
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  @Get('front-desk/attempts')
  frontDesk(
    @Query({ schema: frontDeskQuerySchema, pipes: validate })
    query: FrontDeskQuery,
  ): Promise<FrontDeskRow[]> {
    return this.ops.frontDesk(query.buildingId);
  }

  @Get('ops/most-missed')
  mostMissed(
    @Query({ schema: mostMissedQuerySchema, pipes: validate })
    query: MostMissedQuery,
  ): Promise<MostMissedRow[]> {
    return this.ops.mostMissed(query.buildingId, query.includeRetakes);
  }
}
