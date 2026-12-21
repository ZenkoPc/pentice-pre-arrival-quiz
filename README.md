# Pentice pre-arrival quiz

<!-- Keep exactly these five headings, in this order. -->

## HOW TO RUN

TODO

## ASSUMPTIONS

- **Guest accounts:** every guest already has a Pentice account, so each quiz attempt belongs to a known guest, not an anonymous visitor.
- **Auth:** the API is protected by simple auth. Every request carries a signed JWT, which the server verifies with Passport's JWT strategy (`@nestjs/passport`, `@nestjs/jwt`). Issuing tokens (sign-in) belongs to the account system and is out of scope here.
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
