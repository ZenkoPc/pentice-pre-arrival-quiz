import { Module } from '@nestjs/common';
import { RulesFetcherService } from './rules-fetcher.service.js';

@Module({
  providers: [RulesFetcherService],
  exports: [RulesFetcherService],
})
export class RulesModule {}
