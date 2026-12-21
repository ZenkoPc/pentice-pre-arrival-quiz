import { Injectable } from '@nestjs/common';
import { quizConfig } from '../config/quiz.config.js';

export class RulesFetchError extends Error {
  override name = 'RulesFetchError';
}

/** Downloads a building's house rules from its configured URL. */
@Injectable()
export class RulesFetcherService {
  /** The Markdown at `url`; throws RulesFetchError on a timeout, a non-2xx or an empty body. */
  async fetchRules(url: string): Promise<string> {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(quizConfig.generation.fetchTimeoutMs),
      });
      if (!response.ok) {
        throw new RulesFetchError(`${url} answered HTTP ${response.status}`);
      }
      const markdown = await response.text();
      if (markdown.trim() === '') {
        throw new RulesFetchError(`${url} returned an empty body`);
      }
      return markdown;
    } catch (error) {
      if (error instanceof RulesFetchError) throw error;
      const reason =
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error);
      throw new RulesFetchError(`could not fetch ${url}: ${reason}`);
    }
  }
}
