# Pentice pre-arrival quiz

<!-- Keep exactly these five headings, in this order. -->

## HOW TO RUN

1. Copy `.env.example` to `.env` and fill it in:
   - `POSTGRES_PASSWORD` and `DATABASE_URL` (the format is in the file).
   - `GROQ_API_KEY` and `OPENROUTER_API_KEY`: only sync needs them; the app boots without them.
   - `JWT_SECRET`: at least 32 characters. Generate one with `openssl rand -base64 48`, or without OpenSSL: `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"`.
2. `docker compose up -d` starts Postgres 17 on port 5433.
3. `npm install` (it also generates the Prisma client), then `npm run db:migrate`.
4. `npm run start:dev`.
5. Mint demo tokens: `npm run token:dev -- staff` and `npm run token:dev -- guest guest-123`.
6. Walk the flow in `api.http` (VS Code REST Client or JetBrains HTTP client): register a building, sync, create an attempt, submit, retake, front desk, most-missed.

Tests: `npm test` (unit; `npm run test:cov` enforces 100% coverage on scoring), `npm run test:int` and `npm run test:e2e` (both need the Postgres from step 2). `npm run dry-run -- <rules URL> [<rules URL> ...]` generates a bank with the real LLMs and saves nothing.

## ASSUMPTIONS

- **Guest accounts:** every guest already has a Pentice account, so each quiz attempt belongs to a known guest, not an anonymous visitor.
- **Auth:** every request carries a signed JWT (`Authorization: Bearer`), verified with Passport's JWT strategy. The claims are `sub`, the guest's account id, which becomes `guest_ref` and is never read from a request body, and `role`, `guest` or `staff`. Guests only see and change their own attempts; anyone else's is a 404. Staff use buildings, sync, the front desk view and the most-missed report. A route that declares no role is denied. In this PoC the tokens are HS256 with a shared `JWT_SECRET`, and `npm run token:dev` mints demo tokens. In production the account system issues RS256 tokens and the API verifies them against its JWKS, with public keys only and no shared secret. Sign-in is out of scope.
- **Retakes:** allowed only after a failed attempt, up to 3 attempts. A retake never repeats a question the guest already scored 4 on: it takes the questions they missed first, then unseen ones, and the answer key stays hidden after submit, so a repeated question tests understanding rather than memory. To always have enough, a version publishes only with at least `quizSize × maxAttempts` valid questions (18 by default). If a config change still leaves too few, the retake answers 409 with the reason.
- **Buildings:** In this PoC staff register buildings here; in production they come from Pentice's property system, which calls PATCH and sync when the rules change.
- **A failed sync, as built:** the version is marked `failed` with its reason, visible in `GET /v1/buildings/:id` (`latestVersion.status` and `failureReason`); `llm_calls` has every try (provider, model, latency, tokens, error, fallback, accepted and rejected questions); the previous version stays active, so guests keep getting quizzes.
- **Accepted risk, `npm audit` on Prisma:** `prisma@7.10.1` reports 3 high findings (`prisma`, `@prisma/config`, `effect`), one advisory, [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw): a ReDoS in `effect`'s `Schema.TemplateLiteral`. `@prisma/config` pins `effect@3.20.0`, and the only fix npm offers is downgrading to `prisma@6.12.0`, which drops the Prisma 7 driver-adapter setup this app uses. The vulnerable code runs only inside the Prisma CLI (`generate`, `migrate`) while it parses our own `prisma.config.ts`, never on request data, so the HTTP API cannot reach it. Revisit when Prisma ships a release with a patched `effect`.

## NOT BUILT

- **Wrong options are not verified as false, and the checks are not semantic.** The checks prove that the quote is in the rules and that the numbers, prices and times of the correct options appear in it, not that an option means what the rules say. For example, a correct option "quiet hours start at 8:00 AM" passes because 8:00 AM is in the quote, and nothing proves the wrong options are actually wrong. That is the job of an LLM judge that answers each question blind and rejects it when its answer differs from the key; it is not built.
- **Next step, notify ops when a sync fails:** write an outbox row in the same transaction that marks the version failed, then a queue consumer sends the alert, with retry and backoff. Today a failure is only visible through `GET /v1/buildings/:id` and `llm_calls`.
- **Next step, a cron poller:** call sync for every building on a schedule to detect content changes. Sync already answers 200 "unchanged" when the hash matches, so polling is cheap.
- **Next step, a job queue for multiple instances:** today generation runs in the background of the API process that received the sync. The claim already keeps it to one generation per content across instances, and a restart is recovered by the 10-minute takeover; a queue would move the work off the API servers and retry it.

## AI LOG

TODO

## TIME SPENT

TODO
