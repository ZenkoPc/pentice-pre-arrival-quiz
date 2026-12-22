import { Module } from '@nestjs/common';
import { quizConfig } from '../config/quiz.config.js';
import { LogMessageSender, MessageSender } from './message-sender.js';
import { RuleUpdatesController } from './rule-updates.controller.js';
import {
  StayUpdatesService,
  UPDATE_RETRY_BACKOFF_MS,
} from './stay-updates.service.js';
import { StaysController } from './stays.controller.js';
import { StaysService } from './stays.service.js';

@Module({
  controllers: [StaysController, RuleUpdatesController],
  providers: [
    StaysService,
    StayUpdatesService,
    { provide: MessageSender, useClass: LogMessageSender },
    {
      provide: UPDATE_RETRY_BACKOFF_MS,
      useValue: quizConfig.generation.retryBackoffMs,
    },
  ],
  exports: [StayUpdatesService],
})
export class StaysModule {}
