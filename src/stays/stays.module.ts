import { Module } from '@nestjs/common';
import { LogMessageSender, MessageSender } from './message-sender.js';
import { StaysController } from './stays.controller.js';
import { StaysService } from './stays.service.js';

@Module({
  controllers: [StaysController],
  providers: [
    StaysService,
    { provide: MessageSender, useClass: LogMessageSender },
  ],
})
export class StaysModule {}
