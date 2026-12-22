import { Module } from '@nestjs/common';
import { GenerationModule } from '../generation/generation.module.js';
import { StaysModule } from '../stays/stays.module.js';
import { BuildingsController } from './buildings.controller.js';
import { BuildingsService } from './buildings.service.js';
import { RulesFetcherService } from './rules-fetcher.service.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [GenerationModule, StaysModule],
  controllers: [BuildingsController],
  providers: [RulesFetcherService, BuildingsService, SyncService],
  exports: [RulesFetcherService],
})
export class RulesModule {}
