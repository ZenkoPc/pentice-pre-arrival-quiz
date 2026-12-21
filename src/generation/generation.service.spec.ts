import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FakeLlmClient,
  httpError,
  type FakeStep,
} from '../../test/fakes/fake-llm-client.js';
import {
  missingQuote,
  quoteNotInSection,
  threeOptions,
  validMulti,
  validSingle,
  wrongNumber,
} from '../../test/fixtures/llm-replies.js';
import { GenerationService } from './generation.service.js';
import { LlmChainService } from './llm/llm-chain.service.js';

// The real chain and service, with fake providers. The Markdown is the
// Harbor Lofts "Parking" section, taken from the fixture as is.
const harbor = readFileSync(
  join(import.meta.dirname, '../../test/fixtures/house-rules-harbor-lofts.md'),
  'utf8',
);
const parkingOnly = harbor.slice(
  harbor.indexOf('## Parking'),
  harbor.indexOf('## Smoking and pets'),
);

function setup(
  groqSteps: FakeStep[],
  openRouterSteps: FakeStep[] = [],
  minQuestions = 1,
) {
  const groq = new FakeLlmClient('groq', groqSteps);
  const openRouter = new FakeLlmClient('openrouter', openRouterSteps);
  const chain = new LlmChainService(groq, openRouter, {
    timeoutMs: 20,
    retryBackoffMs: 0,
  });
  const service = new GenerationService(chain, {
    maxRegenerations: 2,
    sectionConcurrency: 2,
    minQuestions,
  });
  return { service, groq, openRouter };
}

const reply = (...questions: unknown[]): FakeStep => ({
  parsed: { questions },
});

describe('GenerationService with a fake LLM', () => {
  it('rejects invalid JSON and regenerates the section twice, then gives up without crashing', async () => {
    // With includeRaw, LangChain hands back parsed: null when the JSON does not parse.
    const { service, groq, openRouter } = setup([
      { parsed: null },
      { parsed: null },
      { parsed: null },
    ]);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions).toEqual([]);
    expect(groq.calls).toBe(3);
    expect(openRouter.calls).toBe(0);
    expect(bank.llmCalls.map((call) => call.tryNumber)).toEqual([1, 2, 3]);
    expect(bank.llmCalls[0].rejected).toEqual([
      { reason: 'reply is not valid JSON in the expected shape', text: null },
    ]);
    expect(bank.sections[0]).toMatchObject({
      key: 'parking',
      accepted: 0,
      outage: false,
    });
  });

  it('rejects a question with 3 options and keeps the valid one from the same reply', async () => {
    const { service, groq } = setup([reply(threeOptions, validMulti)]);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions.map((q) => q.text)).toEqual([validMulti.text]);
    expect(bank.sections[0].rejected).toEqual([
      { reason: 'options: needs exactly 4 options', text: threeOptions.text },
    ]);
    expect(bank.llmCalls[0]).toMatchObject({ acceptedCount: 1 });
    expect(groq.calls).toBe(1);
  });

  it('rejects a source_quote that is not in the section', async () => {
    const { service } = setup([reply(quoteNotInSection, validMulti)]);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions).toHaveLength(1);
    expect(bank.sections[0].rejected).toEqual([
      {
        reason: 'source_quote is not in the section',
        text: quoteNotInSection.text,
      },
    ]);
  });

  it('rejects a question with no source_quote', async () => {
    const { service } = setup([reply(missingQuote, validMulti)]);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions).toHaveLength(1);
    expect(bank.sections[0].rejected).toEqual([
      {
        reason: expect.stringMatching(/^source_quote: /) as string,
        text: missingQuote.text,
      },
    ]);
  });

  it('rejects a correct answer whose number is not in the rules ($20 where they say $18)', async () => {
    const { service } = setup([reply(wrongNumber, validMulti)]);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions).toHaveLength(1);
    expect(bank.sections[0].rejected).toEqual([
      { reason: 'key data not in source_quote: $20', text: wrongNumber.text },
    ]);
  });

  it('retries a Groq timeout once, then falls back to OpenRouter and keeps its questions', async () => {
    const { service, groq, openRouter } = setup(
      ['hang', 'hang'],
      [reply(validSingle, validMulti)],
    );

    const bank = await service.generateBank(parkingOnly);

    expect(groq.calls).toBe(2);
    expect(openRouter.calls).toBe(1);
    expect(bank.llmCalls).toMatchObject([
      {
        provider: 'groq',
        tryNumber: 1,
        error: expect.stringMatching(/^TimeoutError/) as string,
        fallbackUsed: false,
      },
      {
        provider: 'groq',
        tryNumber: 2,
        error: expect.stringMatching(/^TimeoutError/) as string,
        fallbackUsed: false,
      },
      {
        provider: 'openrouter',
        tryNumber: 3,
        error: null,
        fallbackUsed: true,
        acceptedCount: 2,
      },
    ]);
    expect(bank.questions[0]).toMatchObject({
      sectionKey: 'parking',
      category: 'parking',
      correctIndices: [0],
      isMulti: false,
      sourceQuote: validSingle.source_quote,
    });
  });

  it('records an outage when both providers fail, and does not regenerate it', async () => {
    const { service, groq, openRouter } = setup(
      [{ error: httpError(500) }, { error: httpError(503) }],
      [{ error: httpError(502) }],
    );

    const bank = await service.generateBank(parkingOnly);

    expect(groq.calls).toBe(2);
    expect(openRouter.calls).toBe(1);
    expect(bank.llmCalls.map((call) => call.error)).toEqual([
      'Error (HTTP 500): HTTP 500 from fake provider',
      'Error (HTTP 503): HTTP 503 from fake provider',
      'Error (HTTP 502): HTTP 502 from fake provider',
    ]);
    expect(bank.sections[0]).toMatchObject({ accepted: 0, outage: true });
    expect(bank.ok).toBe(false);
  });

  it('fails the bank when fewer valid questions than the quiz size survive', async () => {
    const { service } = setup([reply(validSingle, validMulti)], [], 6);

    const bank = await service.generateBank(parkingOnly);

    expect(bank.questions).toHaveLength(2);
    expect(bank.ok).toBe(false);
    expect(bank.failureReason).toBe('only 2 valid questions, need 6');
  });
});
