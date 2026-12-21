import { Inject, Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { redactProviderIds } from '../../domain/redact.js';
import {
  PRIMARY_LLM,
  SECONDARY_LLM,
  type LlmClient,
  type LlmPrompt,
  type Provider,
} from './llm-client.js';

export interface ChainSettings {
  timeoutMs: number;
  retryBackoffMs: number;
}

export const CHAIN_SETTINGS = Symbol('CHAIN_SETTINGS');

/** One call to one provider, as llm_calls records it. */
export interface LlmTry {
  provider: Provider;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Why the call failed; null when the provider answered. */
  error: string | null;
  fallbackUsed: boolean;
}

export type ChainResult =
  | { ok: true; parsed: unknown; tries: LlmTry[] }
  | { ok: false; tries: LlmTry[] };

type CallOutcome =
  { ok: true; parsed: unknown } | { ok: false; error: unknown };

/**
 * Primary with a timeout; one retry after a short wait, only on a timeout, 429
 * or 5xx; then the secondary once. Every call is recorded. Never throws: when
 * both providers fail, the result says so. Bad output is not retried here;
 * that is the caller's decision.
 */
@Injectable()
export class LlmChainService {
  constructor(
    @Inject(PRIMARY_LLM) private readonly primary: LlmClient,
    @Inject(SECONDARY_LLM) private readonly secondary: LlmClient,
    @Inject(CHAIN_SETTINGS) private readonly settings: ChainSettings,
  ) {}

  async run(prompt: LlmPrompt): Promise<ChainResult> {
    const tries: LlmTry[] = [];

    let outcome = await this.call(this.primary, prompt, false, tries);
    if (!outcome.ok && isTransient(outcome.error)) {
      await sleep(this.settings.retryBackoffMs);
      outcome = await this.call(this.primary, prompt, false, tries);
    }
    if (!outcome.ok) {
      outcome = await this.call(this.secondary, prompt, true, tries);
    }
    return outcome.ok
      ? { ok: true, parsed: outcome.parsed, tries }
      : { ok: false, tries };
  }

  private async call(
    client: LlmClient,
    prompt: LlmPrompt,
    fallbackUsed: boolean,
    tries: LlmTry[],
  ): Promise<CallOutcome> {
    const started = performance.now();
    const record = {
      provider: client.provider,
      model: client.model,
      fallbackUsed,
    };
    try {
      const reply = await client.generate(
        prompt,
        AbortSignal.timeout(this.settings.timeoutMs),
      );
      tries.push({
        ...record,
        latencyMs: Math.round(performance.now() - started),
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
        error: null,
      });
      return { ok: true, parsed: reply.parsed };
    } catch (error) {
      tries.push({
        ...record,
        latencyMs: Math.round(performance.now() - started),
        inputTokens: null,
        outputTokens: null,
        error: describeError(error),
      });
      return { ok: false, error };
    }
  }
}

/** A timeout, a 429 or a 5xx: worth one more try on the same provider. */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  const status = statusOf(error);
  return status !== null && (status === 429 || status >= 500);
}

function statusOf(error: Error): number | null {
  const status: unknown = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function describeError(error: unknown): string {
  if (!(error instanceof Error))
    return redactProviderIds(String(error)).slice(0, 300);
  const status = statusOf(error);
  const prefix =
    status === null ? error.name : `${error.name} (HTTP ${status})`;
  return redactProviderIds(`${prefix}: ${error.message}`).slice(0, 300);
}
