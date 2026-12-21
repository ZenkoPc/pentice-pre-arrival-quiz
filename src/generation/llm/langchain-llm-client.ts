import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AIMessage } from '@langchain/core/messages';
import { ChatGroq } from '@langchain/groq';
import { ChatOpenAI } from '@langchain/openai';
import type { Env } from '../../config/env.js';
import { generationResponseSchema } from '../../domain/question-schema.js';
import type { LlmClient, LlmPrompt, LlmReply, Provider } from './llm-client.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** An LlmClient backed by any LangChain chat model, with structured output. */
export class LangChainLlmClient implements LlmClient {
  private readonly structured;

  constructor(
    readonly provider: Provider,
    readonly model: string,
    chatModel: BaseChatModel,
  ) {
    this.structured = chatModel.withStructuredOutput(generationResponseSchema, {
      includeRaw: true,
      name: 'quiz_questions',
    });
  }

  async generate(prompt: LlmPrompt, signal: AbortSignal): Promise<LlmReply> {
    const { raw, parsed } = await this.structured.invoke(
      [
        ['system', prompt.system],
        ['human', prompt.user],
      ],
      { signal },
    );
    const usage = (raw as AIMessage).usage_metadata;
    return {
      parsed,
      inputTokens: usage?.input_tokens ?? null,
      outputTokens: usage?.output_tokens ?? null,
    };
  }
}

// maxRetries: 0 on both. LangChain retries up to 6 times by default, which
// would hide tries from llm_calls; our chain is the only retry.

const LLM_VARS = [
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
] as const;

/** The LLM variables that are not set; sync refuses to start while any is. */
export function missingLlmVars(env: Env): string[] {
  return LLM_VARS.filter((name) => !env[name]);
}

export function createGroqClient(env: Env): LlmClient {
  const { GROQ_API_KEY: apiKey, GROQ_MODEL: model } = env;
  if (!apiKey || !model)
    return new UnconfiguredLlmClient('groq', 'GROQ_API_KEY or GROQ_MODEL');
  const chatModel = new ChatGroq({
    apiKey,
    model,
    temperature: 0.2,
    maxRetries: 0,
  });
  return new LangChainLlmClient('groq', model, chatModel);
}

export function createOpenRouterClient(env: Env): LlmClient {
  const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
  if (!apiKey || !model) {
    return new UnconfiguredLlmClient(
      'openrouter',
      'OPENROUTER_API_KEY or OPENROUTER_MODEL',
    );
  }
  const chatModel = new ChatOpenAI({
    apiKey,
    model,
    temperature: 0.2,
    maxRetries: 0,
    configuration: { baseURL: OPENROUTER_BASE_URL },
  });
  return new LangChainLlmClient('openrouter', model, chatModel);
}

/** Stands in when a provider's variables are missing, so the app still boots. */
class UnconfiguredLlmClient implements LlmClient {
  readonly model = 'unconfigured';

  constructor(
    readonly provider: Provider,
    private readonly missing: string,
  ) {}

  generate(): Promise<LlmReply> {
    return Promise.reject(new Error(`${this.missing} is not set`));
  }
}
