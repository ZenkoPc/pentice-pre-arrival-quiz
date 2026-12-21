import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Res,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  createBuildingSchema,
  type CreateBuildingInput,
} from './buildings.schemas.js';
import { BuildingsService, type BuildingView } from './buildings.service.js';
import { SyncService, type SyncResult } from './sync.service.js';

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

  /** 202 while a version generates in the background; 200 when the rules are unchanged. */
  @Post(':id/sync')
  async startSync(
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SyncResult> {
    const result = await this.sync.startSync(id);
    res.status(
      result.status === 'unchanged' ? HttpStatus.OK : HttpStatus.ACCEPTED,
    );
    return result;
  }
}
