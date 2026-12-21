import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DbModule } from './db/db.module.js';
import { GenerationModule } from './generation/generation.module.js';
import { RulesModule } from './rules/rules.module.js';

@Module({
  imports: [DbModule, RulesModule, GenerationModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
