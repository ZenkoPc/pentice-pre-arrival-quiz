import 'reflect-metadata';
import { env } from '../config/env.js';
import { bankMinimum, quizConfig } from '../config/quiz.config.js';
import {
  GenerationService,
  type BankResult,
} from '../generation/generation.service.js';
import {
  createGroqClient,
  createOpenRouterClient,
  missingLlmVars,
} from '../generation/llm/langchain-llm-client.js';
import { LlmChainService } from '../generation/llm/llm-chain.service.js';
import { RulesFetcherService } from '../rules/rules-fetcher.service.js';

// Generates a question bank from each URL with the real providers and prints
// the result. Nothing is saved and no server starts. Keys come from env and
// are never printed.
// Usage: npm run dry-run -- <rules URL> [<rules URL> ...]

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error('Usage: npm run dry-run -- <rules URL> [<rules URL> ...]');
  process.exit(1);
}
const missing = missingLlmVars(env);
if (missing.length > 0) {
  console.error(`The dry run needs ${missing.join(', ')}.`);
  process.exit(1);
}

const settings = quizConfig.generation;
const chain = new LlmChainService(
  createGroqClient(env),
  createOpenRouterClient(env),
  {
    timeoutMs: settings.llmTimeoutMs,
    retryBackoffMs: settings.retryBackoffMs,
  },
);
const generation = new GenerationService(chain, {
  maxRegenerations: settings.maxRegenerations,
  sectionConcurrency: settings.sectionConcurrency,
  minQuestions: bankMinimum(quizConfig),
});
const fetcher = new RulesFetcherService();

for (const url of urls) {
  console.log(`\n=== ${url}`);
  const started = Date.now();
  const markdown = await fetcher.fetchRules(url);
  const bank = await generation.generateBank(markdown);
  printBank(bank, Date.now() - started);
}

function printBank(bank: BankResult, elapsedMs: number): void {
  for (const section of bank.sections) {
    const calls = bank.llmCalls.filter(
      (call) => call.sectionKey === section.key,
    );
    const tries = calls
      .map((call) => {
        const result = call.error === null ? 'ok' : call.error.split(':')[0];
        return `${call.provider}${call.fallbackUsed ? '(fallback)' : ''} ${call.latencyMs}ms ${result}`;
      })
      .join(' | ');
    const outage = section.outage ? '  OUTAGE' : '';
    console.log(
      `- ${section.key}: ${section.accepted} accepted, ${section.rejected.length} rejected${outage}  [${tries}]`,
    );
    for (const rejection of section.rejected) {
      console.log(
        `    rejected: ${rejection.reason}${rejection.text ? `  <- "${rejection.text}"` : ''}`,
      );
    }
    for (const call of calls.filter((c) => c.error !== null)) {
      console.log(`    try ${call.tryNumber} error: ${call.error}`);
    }
  }

  const multi = bank.questions.filter((q) => q.isMulti).length;
  const rejected = bank.sections.reduce((sum, s) => sum + s.rejected.length, 0);
  const fallbacks = bank.llmCalls.filter((c) => c.fallbackUsed).length;
  const failedCalls = bank.llmCalls.filter((c) => c.error !== null).length;
  const tokensIn = bank.llmCalls.reduce(
    (sum, c) => sum + (c.inputTokens ?? 0),
    0,
  );
  const tokensOut = bank.llmCalls.reduce(
    (sum, c) => sum + (c.outputTokens ?? 0),
    0,
  );
  console.log(
    `Bank: ${bank.questions.length} accepted (${multi} multi-answer), ${rejected} rejected, ` +
      `${bank.llmCalls.length} LLM calls (${failedCalls} failed, ${fallbacks} fallback), ` +
      `tokens ${tokensIn} in / ${tokensOut} out, ${(elapsedMs / 1000).toFixed(1)}s`,
  );
  console.log(
    bank.ok
      ? `Would publish: ${bank.questions.length} >= bank minimum ${bankMinimum(quizConfig)} (quiz size x max attempts)`
      : `Would fail: ${bank.failureReason}`,
  );
}
