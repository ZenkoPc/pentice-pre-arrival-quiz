import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { DbModule } from './db/db.module.js';
import { OpsModule } from './ops/ops.module.js';
import { QuizModule } from './quiz/quiz.module.js';
import { RulesModule } from './rules/rules.module.js';
import { StaysModule } from './stays/stays.module.js';

@Module({
  imports: [
    DbModule,
    AuthModule,
    RulesModule,
    QuizModule,
    OpsModule,
    StaysModule,
  ],
})
export class AppModule {}
