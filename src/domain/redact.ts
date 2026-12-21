// Provider error messages can name the account behind the key: Groq's 429
// text includes the organization id. It is not a secret, but it identifies the
// account, so it is removed before an error is stored in llm_calls or printed.

const GROQ_ORGANIZATION_ID = /\borg_[A-Za-z0-9]+/g;

/** The message with provider account ids replaced by `org_[redacted]`. */
export function redactProviderIds(message: string): string {
  return message.replace(GROQ_ORGANIZATION_ID, 'org_[redacted]');
}
