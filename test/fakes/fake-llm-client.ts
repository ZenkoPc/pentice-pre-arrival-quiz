import type {
  LlmClient,
  LlmPrompt,
  LlmReply,
  Provider,
} from '../../src/generation/llm/llm-client.js';

/** What the fake does on one call: answer, throw, or hang until the timeout. */
export type FakeStep = { parsed: unknown } | { error: Error } | 'hang';

/** A scripted LlmClient: each call takes the next step. Tests never call a real model. */
export class FakeLlmClient implements LlmClient {
  calls = 0;

  constructor(
    readonly provider: Provider,
    private readonly steps: FakeStep[],
    readonly model = `fake-${provider}`,
  ) {}

  generate(_prompt: LlmPrompt, signal: AbortSignal): Promise<LlmReply> {
    this.calls++;
    const step = this.steps.shift();
    if (step === undefined) {
      return Promise.reject(
        new Error(`${this.provider} fake has no step left`),
      );
    }
    if (step === 'hang') {
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason as Error));
      });
    }
    if ('error' in step) return Promise.reject(step.error);
    return Promise.resolve({
      parsed: step.parsed,
      inputTokens: 100,
      outputTokens: 50,
    });
  }
}

/** An error shaped like the providers' HTTP errors, which carry `status`. */
export function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status} from fake provider`), {
    status,
  });
}
