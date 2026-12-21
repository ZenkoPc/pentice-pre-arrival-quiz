import { describe, expect, it } from 'vitest';
import { redactProviderIds } from './redact.js';

describe('redactProviderIds', () => {
  it('removes the Groq organization id from a 429 message and keeps the rest', () => {
    const message =
      'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01abc23XYZ` service tier `on_demand`';

    expect(redactProviderIds(message)).toBe(
      'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_[redacted]` service tier `on_demand`',
    );
  });
});
