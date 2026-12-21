// The one seam between our code and an LLM provider. Tests use a fake client,
// so they need no key and never call a real model.

export type Provider = 'groq' | 'openrouter';

export interface LlmPrompt {
  system: string;
  user: string;
}

export interface LlmReply {
  /** The structured output, or null when it was not parseable. Untrusted either way. */
  parsed: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface LlmClient {
  readonly provider: Provider;
  readonly model: string;
  /** Must reject when `signal` aborts; that is how the chain enforces its timeout. */
  generate(prompt: LlmPrompt, signal: AbortSignal): Promise<LlmReply>;
}

export const PRIMARY_LLM = Symbol('PRIMARY_LLM');
export const SECONDARY_LLM = Symbol('SECONDARY_LLM');
/** The LLM env variables that are not set (an empty list when sync can run). */
export const MISSING_LLM_VARS = Symbol('MISSING_LLM_VARS');
