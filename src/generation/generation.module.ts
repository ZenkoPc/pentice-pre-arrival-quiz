import { Module } from '@nestjs/common';
import { env } from '../config/env.js';
import { bankMinimum, quizConfig } from '../config/quiz.config.js';
import { GENERATION_LIMITS, GenerationService } from './generation.service.js';
import {
  createGroqClient,
  createOpenRouterClient,
  missingLlmVars,
} from './llm/langchain-llm-client.js';
import { CHAIN_SETTINGS, LlmChainService } from './llm/llm-chain.service.js';
import {
  MISSING_LLM_VARS,
  PRIMARY_LLM,
  SECONDARY_LLM,
} from './llm/llm-client.js';

@Module({
  providers: [
    { provide: PRIMARY_LLM, useFactory: () => createGroqClient(env) },
    { provide: SECONDARY_LLM, useFactory: () => createOpenRouterClient(env) },
    { provide: MISSING_LLM_VARS, useFactory: () => missingLlmVars(env) },
    {
      provide: CHAIN_SETTINGS,
      useValue: {
        timeoutMs: quizConfig.generation.llmTimeoutMs,
        retryBackoffMs: quizConfig.generation.retryBackoffMs,
      },
    },
    {
      provide: GENERATION_LIMITS,
      useValue: {
        maxRegenerations: quizConfig.generation.maxRegenerations,
        sectionConcurrency: quizConfig.generation.sectionConcurrency,
        minQuestions: bankMinimum(quizConfig),
      },
    },
    LlmChainService,
    GenerationService,
  ],
  exports: [GenerationService, MISSING_LLM_VARS],
})
export class GenerationModule {}
