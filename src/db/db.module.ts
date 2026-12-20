import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

// Global, so feature modules (rules, generation, quiz, ops) can inject PrismaService directly.
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class DbModule {}
