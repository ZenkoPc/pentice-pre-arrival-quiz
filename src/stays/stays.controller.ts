import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  Post,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { Roles } from '../auth/roles.js';
import { createStaySchema, type CreateStayInput } from './stays.schemas.js';
import { StaysService, type StayView } from './stays.service.js';

@Roles('staff')
@Controller('v1/buildings/:id/stays')
export class StaysController {
  constructor(private readonly stays: StaysService) {}

  /** Sends the pre-arrival message for a reservation and records the stay. */
  @Post()
  create(
    @Param('id', ParseIntPipe) buildingId: number,
    @Body({ schema: createStaySchema, pipes: [StandardSchemaValidationPipe] })
    body: CreateStayInput,
  ): Promise<StayView> {
    return this.stays.create(buildingId, body);
  }
}
