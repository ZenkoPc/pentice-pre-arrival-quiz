import { Module } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { AttemptsController } from './attempts.controller.js';
import { AttemptsService, QUIZ_SEED } from './attempts.service.js';

@Module({
  controllers: [AttemptsController],
  providers: [
    AttemptsService,
    { provide: QUIZ_SEED, useValue: () => randomInt(2 ** 31) },
  ],
})
export class QuizModule {}
