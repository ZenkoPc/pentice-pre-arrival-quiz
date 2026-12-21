# Pentice pre-arrival quiz

<!-- Keep exactly these five headings, in this order. -->

## HOW TO RUN

TODO

## ASSUMPTIONS

- **Guest accounts:** every guest already has a Pentice account, so each quiz attempt belongs to a known guest, not an anonymous visitor.
- **Auth:** the API is protected by simple auth. Every request carries a signed JWT, which the server verifies with Passport's JWT strategy (`@nestjs/passport`, `@nestjs/jwt`). Issuing tokens (sign-in) belongs to the account system and is out of scope here.
- **Accepted risk, `npm audit` on Prisma:** `prisma@7.10.1` reports 3 high findings (`prisma`, `@prisma/config`, `effect`), one advisory, [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw): a ReDoS in `effect`'s `Schema.TemplateLiteral`. `@prisma/config` pins `effect@3.20.0`, and the only fix npm offers is downgrading to `prisma@6.12.0`, which drops the Prisma 7 driver-adapter setup this app uses. The vulnerable code runs only inside the Prisma CLI (`generate`, `migrate`) while it parses our own `prisma.config.ts`, never on request data, so the HTTP API cannot reach it. Revisit when Prisma ships a release with a patched `effect`.

## NOT BUILT

- **Wrong options are not verified as false.** The checks prove that the correct options are backed by a quote from the rules, but nothing proves the wrong ones are actually wrong. That is the job of an LLM judge that answers each question blind and rejects it when its answer differs from the key; it is not built.

## AI LOG

TODO

## TIME SPENT

TODO
