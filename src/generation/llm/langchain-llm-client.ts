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

export function createGroqClient(env: Env): LlmClient {
  const chatModel = new ChatGroq({
    apiKey: env.GROQ_API_KEY,
    model: env.GROQ_MODEL,
    temperature: 0.2,
    maxRetries: 0,
  });
  return new LangChainLlmClient('groq', env.GROQ_MODEL, chatModel);
}

export function createOpenRouterClient(env: Env): LlmClient {
  const chatModel = new ChatOpenAI({
    apiKey: env.OPENROUTER_API_KEY,
    model: env.OPENROUTER_MODEL,
    temperature: 0.2,
    maxRetries: 0,
    configuration: { baseURL: OPENROUTER_BASE_URL },
  });
  return new LangChainLlmClient('openrouter', env.OPENROUTER_MODEL, chatModel);
}
