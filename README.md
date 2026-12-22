# Pentice pre-arrival quiz

<!-- Keep exactly these five headings, in this order. -->

A NestJS API that turns each building's house rules into a validated question bank with an LLM, quizzes guests before arrival, scores them deterministically and shows the front desk and ops what guests miss. The data flow, data model and immutability rules are in [DESIGN.md](DESIGN.md).

## HOW TO RUN

Requires Node 22 and Docker.

1. Copy `.env.example` to `.env` and fill it in:
   - `POSTGRES_PASSWORD` and `DATABASE_URL` (the format is in the file).
   - `GROQ_API_KEY` and `OPENROUTER_API_KEY`: only sync needs them; the app boots without them.
   - `JWT_SECRET`: at least 32 characters. Generate one with `openssl rand -base64 48`, or without OpenSSL: `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"`.
2. `docker compose up -d` starts Postgres 17 on port 5433.
3. `npm install` (it also generates the Prisma client), then `npm run db:migrate`.
4. `npm run start:dev`.
5. Mint demo tokens with `npm run token:dev -- staff` and `npm run token:dev -- guest guest-123`, and put them in `.env` as `DEV_STAFF_TOKEN` and `DEV_GUEST_TOKEN`.
6. Walk the flow in `api.http` with the VS Code REST Client, which reads those two tokens from `.env`: register a building, sync, create an attempt, submit, retake, front desk, most-missed, then record a stay, change the rules and read the update.

Tests: `npm test` (unit; `npm run test:cov` enforces 100% coverage on scoring), `npm run test:int` and `npm run test:e2e` (both need the Postgres from step 2). `npm run dry-run -- <rules URL> [<rules URL> ...]` generates a bank with the real LLMs and saves nothing.

## ASSUMPTIONS

**Decisions**

- **Unsupported question:** discarded and logged with its reason when it fails the schema, its quote is not verbatim in its rules section, or its correct answer uses a number, price or time missing from that quote; an empty section is regenerated, a bank below the minimum is not published (the previous version stays active), and a guest never sees an unvalidated question. A semantic LLM judge is NOT BUILT.
- **Passed:** a weighted score of at least 75% (configurable, frozen on the attempt); it does not gate check-in. The front desk sees, per guest, the latest attempt's score, pass result and missed categories ("71%, not passed, missed: parking, noise") and sends a targeted reminder before arrival.
- **Retake:** only after a failed attempt, up to 3 attempts (configurable); a retake is a new attempt, earlier ones are kept for history and stats, and the front desk sees the latest. It never repeats a question the guest got right: questions they missed fill at most half of it (3 of 6), then unseen ones, then any remaining missed ones. The cap exists because a guest who missed all 6 would otherwise get the same 6 reordered and, with per-question scores shown, could pass by elimination; the answer key stays hidden after submit, so a repeated question tests understanding, not memory. A version publishes only with at least `quizSize × maxAttempts` valid questions (18 by default), so every retake has enough; if a config change still leaves too few, the retake answers 409 with the reason.
- **Immutable once answered:** the questions, options, correct answers, order, weights, threshold and scoring policy are frozen on the attempt when it is created, and the answers and score when it is submitted; a rules or config change creates new versions and never touches an existing attempt, and Postgres triggers enforce it.
- **Most-missed list:** ranked by miss rate on first attempts; the front desk adds the top missed topics to upcoming guests' pre-arrival messages, and ops rewrites any rule most guests miss, since a rule everyone misreads is unclear, then syncs the new version.
- **Rule-change updates:** when a new version becomes active, a guest who already got the pre-arrival message and whose stay has not ended gets an update only if a rule that affects their stay changed: a section added, removed or edited since the version they were last told about, with category risk 3, money or the stay at stake (`notifications.minRisk`). A changed section whose risk is unknown, because it has no questions, counts too. The update is a fixed text naming the changed categories, with no LLM, and `GET /v1/rule-updates` shows each section before and after. It does not touch attempts or retakes.
- **Scoring:** single answer 4 or 0. Multi-answer uses `penalized` by default, `4 × max(0, right − wrong) / correct`, instead of the brief's literal `4 × right / correct`, because under the literal rule selecting all 4 options scores full marks; `proportional` is one config switch away, both are tested, and each attempt freezes the policy it was scored with. Weights are geometric, `1.1^(i−1)` by position, and the final score is `Σ(w·s) / Σw`.

**Production-grade vs PoC:** production-grade are Postgres with migrations, DB-enforced immutability, the concurrency-safe sync (one claim statement, compare-and-set publish), SSRF protection on the rules fetch and fail-closed auth; PoC are the free-tier models, whose fallback hits the same rate limits, background jobs in the API process, a message sender that only logs, HS256 demo tokens, config in code and no UI.

- **Guest accounts:** every guest already has a Pentice account, so each quiz attempt belongs to a known guest, not an anonymous visitor.
- **Auth:** every request carries a signed JWT (`Authorization: Bearer`), verified with Passport's JWT strategy. The claims are `sub`, the guest's account id, which becomes `guest_ref` and is never read from a request body; `role`, `guest` or `staff`; and `exp`, which is required. Guests only see and change their own attempts; anyone else's is a 404. Staff use buildings, sync, the front desk view and the most-missed report. A route that declares no role is denied. In this PoC the tokens are HS256 with a shared `JWT_SECRET`, and `npm run token:dev` mints demo tokens. In production the account system issues RS256 tokens and the API verifies them against its JWKS, with public keys only and no shared secret. Sign-in is out of scope.
- **Buildings:** In this PoC staff register buildings here; in production they come from Pentice's property system, which calls PATCH and sync when the rules change.
- **Pre-arrival message:** it is sent outside this service, by the booking system (the front desk today, Guesty in production). `POST /v1/buildings/:id/stays` only records that it was sent: for which reservation, guest and stay end date, and with which rules version. Rule-change updates are sent from here, by a stub that logs them instead of sending an SMS. A stay ends after its `stayEndsOn` date, in UTC.
- **A failed sync, as built:** the version is marked `failed` with its reason, visible in `GET /v1/buildings/:id` (`latestVersion.status` and `failureReason`); `llm_calls` has every try (provider, model, latency, tokens, error, fallback, accepted and rejected questions); the previous version stays active, so guests keep getting quizzes.
- **Accepted risk, `npm audit` on Prisma:** `prisma@7.10.1` reports 3 high findings (`prisma`, `@prisma/config`, `effect`), one advisory, [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw): a ReDoS in `effect`'s `Schema.TemplateLiteral`. `@prisma/config` pins `effect@3.20.0`, and the only fix npm offers is downgrading to `prisma@6.12.0`, which drops the Prisma 7 driver-adapter setup this app uses. The vulnerable code runs only inside the Prisma CLI (`generate`, `migrate`) while it parses our own `prisma.config.ts`, never on request data, so the HTTP API cannot reach it. Revisit when Prisma ships a release with a patched `effect`.

## NOT BUILT

What comes next, most valuable first, and why:

1. **An LLM judge.** The checks are not semantic: they prove that the quote is in the rules and that the numbers, prices and times of the correct options appear in it, not that an option means what the rules say. A correct option "quiet hours start at 8:00 AM" passes because 8:00 AM is in the quote, and nothing proves the wrong options are actually wrong. A second model that answers each question blind, with a rejection when its answer differs from the key, catches both.
2. **Retry sections lost to an outage.** In the real run, Emergencies was lost (Groq 429 twice, then OpenRouter 429) and the version still published with 22 questions, so that section stays empty until the rules change. A lost section also makes any rule change in it count as unknown risk, so guests get an update even for a low-risk edit. The lost sections should be recorded on the version and retried later, with their questions linked into the same version. The retry should honour the provider's "try again in N s" instead of a fixed wait: when the real run of change 1 lost a section, Groq had asked for 14 to 18 seconds and the retry waited 10.
3. **Sync-failure alerts.** Today a failure is only visible through `GET /v1/buildings/:id` and `llm_calls`; nobody is told. An outbox row written in the same transaction that marks the version failed, then a queue consumer that sends the alert, with retry and backoff.
4. **A job queue.** Generation runs in the background of the API process that received the sync. The claim already keeps it to one generation per content across instances, and a restart is recovered by the 10-minute takeover; a queue would move the work off the API servers and retry it.
5. **Automatic retry of failed updates.** A rule-change update whose send fails is marked `failed` with its `failure_reason` and is final, like a failed sync; an update left pending by a crash is sent by the building's next job. Retrying with backoff belongs in the job queue above.
6. **An LLM materiality filter.** Any edit to a high-risk section triggers an update, even a fixed typo, because the comparison is by hash. An LLM could drop edits that do not change the rule's meaning, erring on the side of notifying.
7. **A cron poller.** A rules change is noticed only when someone calls sync. A poller that calls sync for every building is cheap, because sync answers 200 "unchanged" when the hash matches.
8. **A provisional version that reuses unchanged sections.** Every sync regenerates every section, although the section hashes are already stored. Reusing the questions of unchanged sections would cut LLM calls and keep question ids, and their stats, across versions.
9. **A repair re-prompt.** A rejected question is discarded. Sending its validation errors back to the model once would recover some of them cheaply.
10. **Langfuse tracing.** `llm_calls` is minimal observability; traces of prompts and outputs would make prompt changes measurable.
11. **More generation strategies.** Generation works one rules section at a time; assembly already uses category risk and the guest's past mistakes. Generation could also target the topics most guests miss.
12. **Server-side answer drafts.** A reload returns the same frozen quiz, but answers selected before submit live only on the client.
13. **Config in the database with an admin view.** The threshold, quiz size, max attempts, policy and category risk live in `src/config/quiz.config.ts`, so a change needs a deploy. Attempts already freeze what they used, so a live change would be safe.
14. **A staff view of updates.** Nice to have: each stay's updates with their status and `failure_reason`, which today are only in the `stay_updates` table and the server log.
15. **A UI.** The API, `api.http` and the two reports cover the flow; the guest quiz page and the staff views are the remaining product surface.

## AI LOG

**What the AI did.** Two Claude Code sessions, both running Claude Opus 5.5:

- **The builder**, in VS Code in this repo, wrote the code, tests, migrations and docs in stages, from the brief, the author's design notes and a plan the author reviewed before each stage. Every exchange with it is logged, append-only, in `.chat-history/log.md`, and each stage is a commit.
- **The reviewer**, a separate session outside this repo, was the author's design partner and reviewer. It discussed the design with the author the evening before the build, prepared the scaffold, `CLAUDE.md`, `docker-compose.yml` and the README headings, published the two rules files as a Gist, and reviewed each stage's plan and diff.

The author approved every plan and stage, set the time boxes, passed on or turned down the reviewer's findings, and ran the real server.

**Tools and models.** Claude Code's shell, file and search tools, with the Prisma CLI, docker compose, npm, Vitest, oxlint and Prettier. Context7 (MCP) to check current library docs before use (Vitest coverage options, LangChain structured output and retries), plus reading the installed sources where docs were thin (LangChain's `includeRaw` parse fallback, Nest's `StandardSchemaValidationPipe`, error wrapping in the provider SDKs). At runtime the app uses Groq `openai/gpt-oss-120b`, with OpenRouter `z-ai/glm-5.3:free` as the fallback, for generation only.

**The author's own calls.**

- **Production questions during the design:** what if the URL or its content changes, what if 10 guests ask for a quiz at once, and what if 10 sync events arrive at once. They led to a question bank per rules version that guests never wait on, the single claim statement and the compare-and-set publish.
- **Postgres from the start** instead of SQLite, which would only have been a PoC.
- **Auth scoped to verifying JWTs** from an account system that already exists, with no users table.
- **A PATCH for the rules URL,** so a URL change can be demonstrated, not only a content change.
- **The way of working:** every stage planned, reviewed and committed on its own, with a time box; `.env` never read by any AI; the full flow run on the real server before calling it done.

**Corrections, and who found each.**

1. **An applied migration was edited.** To fix a trigger error code (SQLSTATE 23001 surfaced as "Foreign key constraint violated" through the Prisma adapter), the builder edited a migration that had already been applied and patched the dev database by hand. It disclosed this in its own log, and the reviewer flagged it. The author ruled that an applied migration is never edited and fixes go forward in a new migration, and had the database reset so the migrations replay cleanly.
2. **The "select all 4" claim.** Found by the reviewer. The builder's scoring plan said selecting all 4 options scores 0 under `penalized`; that holds only on a 2-correct question, and with 3 correct it scores 8/3. Both cases are tested.
3. **The blocking sync.** Found by the reviewer after the dry run measured 1-2 minutes per building on the free tier. The design draft ran the whole sync inside the request; the author required a 202 with the version id and generation in the background.
4. **The lease.** Found by the reviewer once sync moved to the background, since a restart would then leave a version in `generating` forever. The design had listed it as not built; the author required it in the claim statement itself: `ON CONFLICT ... DO UPDATE ... WHERE status = 'failed' OR (status = 'generating' AND claimed_at < now() - 10 minutes)`.
5. **The A → B → A bug.** Found by the reviewer in the Stage 4 diff. Rules reverting to an older published version answered 202 "published" while B stayed active. The fix bumps that version's `claimed_at` and moves the active pointer with the same compare-and-set, with an integration test that fails without it.
6. **"Emits an event" is not claimed.** The author wanted the README to say what a failed sync means, and the reviewer argued against claiming an event that is not built. The docs describe only what is built: a failed sync leaves a failed version with its reason and every try in `llm_calls`; alerts are planned in NOT BUILT.
7. **The retake cap.** Found by the reviewer in the data of the author's real run. The first retake rule put missed questions first, so a guest who missed all 6 got the same 6 reordered and, with per-question scores shown, could pass by elimination. The author approved capping missed questions at half the quiz, then unseen ones, then the remaining missed. Earlier, also on the reviewer's advice, the author turned down the builder's proposal to top up a short retake with questions already answered right, and set the bank minimum to `quizSize × maxAttempts` instead.
8. **The reviewer was wrong once.** After reading an unfinished version of the SSRF fix, it said the fix was still open to DNS rebinding. After reading the final code it withdrew the call: the check runs in the socket's own DNS lookup, so the address checked is the address connected to.

**Smaller corrections,** mostly suggested by the reviewer and sent by the author:

- smoking moved to high risk (rule: money or the stay is at stake);
- sections dropped to one at a time when the dry run hit many 429s, and the builder also raised the retry wait to 10 seconds, since Groq asked to wait 2-12 s;
- `exp` became a required claim;
- HOW TO RUN gained the Node version;
- `api.http` reads its tokens from `.env`.

**Automated security reviews.** The security-guidance plugin for Claude Code reviewed each commit. It found a ReDoS in the section-heading regex (fixed with a linear pattern; the old one took 239 ms on one crafted line and grew quadratically), SSRF in the rules fetch (fixed: private and reserved addresses refused inside the socket's DNS lookup, IP literals checked, at most 3 redirects, each re-checked) and an unbounded fetch body (fixed: a 256 KB cap, by Content-Length and while streaming). It also flagged the building routes as unauthenticated before Stage 5; the author scheduled that for Stage 5, and they are now staff-only.

**Found by running it.** The first real dry run hit Groq's free-tier limit of 8,000 tokens a minute and showed the model writing non-breaking hyphens ("Wi‑Fi"), which failed the quote check until normalization covered them; a unit test caught a blocklist rule that would have refused every IPv4 address. In the author's real-server test of change 1, a week that changed only the gym hours still sent an update, naming Amenities: 429s (Groq twice, then OpenRouter) had lost that section in both versions, so its risk was unknown and the "when in doubt, notify" rule applied, as designed. The logic stayed; the cause is item 2 in NOT BUILT.

**Change 1, updates when the rules change.** The author decided that a change matters by a deterministic risk filter (an LLM filter is in NOT BUILT), that every messaged guest whose stay has not ended is compared with the version they were last told about, that the update only informs, through a guest endpoint, and that the compare-and-set on that version is the only guard against duplicates, instead of the builder's proposal to add `claimed_at` to a unique key. The reviewer found that a crash between saving and sending would lose an update, which led to the delivery status; that a returning guest needs a new stay, so stays are keyed by `reservation_ref`; and that this service should record the pre-arrival message, not send it. The builder found that `waitForBackground` missed jobs started by other jobs, and, with a throwaway probe, that A → B → A → B never announced the second B. The builder switched to Claude Opus 5.6 after the first two commits of this branch; everything before that was Claude Opus 5.5.

## TIME SPENT

About **4 h 50 min of build**, plus about **2 h of design and setup**. The times come from `.chat-history/log.md`, the commits and the two sessions' timestamps, in COT (UTC-5). A 3-hour break mid-afternoon is not counted.

| Block | When | Time |
|---|---|---|
| Reading the brief, design discussion | Sat Dec 19, evening | ~1 h 30 min |
| Setup: Gist, model choice, repo, `CLAUDE.md`, docker compose | Sun Dec 20, 13:20-13:54 | ~35 min |
| Stage 1, data model, plus installing packages and planning the stages | 13:54-15:16 | ~1 h 20 min |
| Stages 2-5 (scoring, generation and validation, sync, attempts, auth and ops) and the fixes from each review | 18:14-20:42 | ~2 h 30 min |
| Running the full flow on the real server, verification | 20:42-21:10 | ~30 min |
| Docs and the retake cap | 21:10-21:40 | ~30 min |

That is about 50 minutes over the ~4 h guide for the build. Most of it went into reviews and verification, which found real bugs: the A → B → A reactivation, the sync that blocked the request, and the retake that repeated the same quiz. None of it went into the nice-to-haves.
