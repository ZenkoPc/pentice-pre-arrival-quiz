import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { quizConfig } from '../config/quiz.config.js';
import { isPrivateAddress } from '../domain/address-guard.js';

const MAX_REDIRECTS = 3;

export class RulesFetchError extends Error {
  override name = 'RulesFetchError';
}

type Fetched = { redirect: string } | { body: string };

/**
 * Downloads a building's house rules from its configured URL, refusing any
 * private or reserved address (SSRF) and any body over maxRulesBytes.
 * Redirects are followed by hand, at most 3, and every hop goes through the
 * same checks.
 */
@Injectable()
export class RulesFetcherService {
  /** The Markdown at `url`; throws RulesFetchError on a timeout, a non-2xx, a blocked address or an empty body. */
  async fetchRules(url: string): Promise<string> {
    const signal = AbortSignal.timeout(quizConfig.generation.fetchTimeoutMs);
    try {
      let target = new URL(url);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const fetched = await get(
          target,
          signal,
          quizConfig.generation.maxRulesBytes,
        );
        if ('redirect' in fetched) {
          target = new URL(fetched.redirect, target);
          continue;
        }
        if (fetched.body.trim() === '') {
          throw new RulesFetchError(`${url} returned an empty body`);
        }
        return fetched.body;
      }
      throw new RulesFetchError(
        `${url} redirected more than ${MAX_REDIRECTS} times`,
      );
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

/**
 * dns.lookup that refuses private and reserved addresses. It is the socket's
 * own lookup, so the address checked is the address connected to: no DNS
 * rebinding between the check and the connection.
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    const first = addresses[0];
    if (!first || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(
        new RulesFetchError(
          `${hostname} resolves to a private or reserved address`,
        ),
        '',
      );
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

function get(
  url: URL,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Fetched> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(
      new RulesFetchError(`${url.href} is not an http or https URL`),
    );
  }
  // An IP literal never goes through lookup, so it is checked here.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 && isPrivateAddress(host)) {
    return Promise.reject(
      new RulesFetchError(`${url.host} is a private or reserved address`),
    );
  }

  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(url, { lookup: publicOnlyLookup, signal }, (res) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.resume();
        resolve({ redirect: location });
        return;
      }
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new RulesFetchError(`${url.href} answered HTTP ${status}`));
        return;
      }
      const tooLarge = () =>
        new RulesFetchError(`${url.href} is larger than ${maxBytes} bytes`);
      if (Number(res.headers['content-length']) > maxBytes) {
        res.resume();
        reject(tooLarge());
        return;
      }
      // Counted while streaming too: Content-Length can be missing or wrong.
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy();
          reject(tooLarge());
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () =>
        resolve({ body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}
