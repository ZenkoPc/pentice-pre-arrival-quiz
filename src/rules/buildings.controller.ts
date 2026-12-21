import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Res,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/roles.js';
import {
  createBuildingSchema,
  updateBuildingSchema,
  type CreateBuildingInput,
  type UpdateBuildingInput,
} from './buildings.schemas.js';
import { BuildingsService, type BuildingView } from './buildings.service.js';
import { SyncService, type SyncResult } from './sync.service.js';

@Roles('staff')
@Controller('v1/buildings')
export class BuildingsController {
  constructor(
    private readonly buildings: BuildingsService,
    private readonly sync: SyncService,
  ) {}

  @Post()
  create(
    @Body({
      schema: createBuildingSchema,
      pipes: [StandardSchemaValidationPipe],
    })
    body: CreateBuildingInput,
  ): Promise<BuildingView> {
    return this.buildings.create(body);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number): Promise<BuildingView> {
    return this.buildings.get(id);
  }

  /** Changes the rules URL only; the next sync reads the new URL. */
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body({
      schema: updateBuildingSchema,
      pipes: [StandardSchemaValidationPipe],
    })
    body: UpdateBuildingInput,
  ): Promise<BuildingView> {
    return this.buildings.update(id, body);
  }

  /** 202 while a version generates in the background; 200 when nothing needs generating. */
  @Post(':id/sync')
  async startSync(
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SyncResult> {
    const result = await this.sync.startSync(id);
    const generating =
      result.status !== 'unchanged' && result.status !== 'reactivated';
    res.status(generating ? HttpStatus.ACCEPTED : HttpStatus.OK);
    return result;
  }
}
