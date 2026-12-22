# Design

How the pre-arrival quiz moves data from a building's house rules to the front desk, what it stores, and what can never change once a guest has seen it. Setup and decisions are in the [README](README.md).

## Data flow

```mermaid
flowchart LR
  rules[House rules Markdown<br/>at the building's URL] -->|sync, staff| bank[(Question bank<br/>one per rules version)]
  bank -->|create attempt, guest| attempt[(Attempt<br/>frozen quiz)]
  attempt -->|submit, guest| answers[(Answers and score)]
  answers --> reports[Front desk view<br/>Most-missed report]
  bank -->|a new version is active| updates[(Rule-change updates<br/>one per guest told)]
```

1. **Sync** (staff, `POST /v1/buildings/:id/sync`). The only path that calls an LLM; guest requests never do.
   - Fetch the rules with a timeout, refusing private and reserved addresses and bodies over 256 KB. On failure, use the last stored copy.
   - Hash the Markdown (sha256). Same hash as the active version: 200 "unchanged". Same hash as an older published version: it becomes active again, 200 "reactivated".
   - Claim the version in one statement: `INSERT ... ON CONFLICT (building_id, content_hash) DO UPDATE ... WHERE status = 'failed' OR (status = 'generating' AND claimed_at < now() - 10 minutes)`. Only the caller that gets a row back generates; everyone else gets the existing version's id and status. Answer 202.
   - In the background, outside any transaction or lock: split the Markdown on `##` headings, make one LLM call per section (Groq with a timeout, one retry on a timeout, 429 or 5xx, then OpenRouter), and validate every question (schema, quote verbatim in its section, numbers, prices and times of the correct options present in the quote). A section whose reply yields no valid question is regenerated up to 2 times; a section lost to an outage (both providers failing) is not.
   - With at least `quizSize × maxAttempts` valid questions (18), one transaction saves the questions, links them to the version, saves every LLM try in `llm_calls`, and publishes: `buildings.active_version_id` moves only if this version was claimed after the active one, so a slow older run never wins. Otherwise the version is marked `failed` with its reason, and the previous version stays active.
2. **Bank.** The questions linked to the building's active version through `version_questions`.
3. **Attempt** (guest, `POST /v1/attempts`). A seeded random pick of `quizSize` (6) questions from the active bank, with at least 1 multi-answer question when the bank has one, ordered by category risk, lowest first, so the riskiest weigh most. The order, the weights `1.1^(i−1)`, the pass threshold and the scoring policy are frozen in one transaction, with an unguessable token.
4. **Submit** (guest, `POST /v1/attempts/:token/submission`). Validates the selections, scores them with the attempt's frozen weights, threshold and policy, and stores the score and one answer row per question, once.
5. **Reports** (staff). `GET /v1/front-desk/attempts` shows each guest's latest attempt with score, pass result and missed categories. `GET /v1/ops/most-missed` ranks questions by miss rate (score below 4), on first attempts unless `includeRetakes=true`.
6. **Rule-change updates** (no LLM). The booking system sends the pre-arrival message; `POST /v1/buildings/:id/stays` (staff) records it as a stay, with the version active at that moment. When a sync makes another version active, by publishing it or by going back to an older one, one background job (`StayUpdatesService.notifyStays`) tells the guests it affects. A failed sync starts no job.
   - **Who:** every stay at the building that has not ended (`stay_ends_on`, in UTC) and whose `notified_version_id` is not the version active when the job runs. Comparing with what each guest was last told, not with the previous version, covers several changes in a row and A → B → A.
   - **What counts:** a section added, removed or edited (its hash changed) whose risk is at least `notifications.minRisk` (3). A section's risk is the highest `categoryRisk` among its questions' categories in the two versions. A section with no questions in either, for example one lost to an outage, has unknown risk and counts: when in doubt, notify. If nothing counts, nothing is sent and `notified_version_id` stays, so the next change is still measured from what the guest knows.
   - **Once per change:** an update is the guest's move from the version they know to the active one. One transaction moves `notified_version_id` with a compare-and-set and inserts the update as `pending`. That compare-and-set is the only guard against duplicates: a rerun or a parallel job finds the guest already moved. There is no unique key on the version, because rules can come back to one (A → B → A → B) and each return is news. The transaction reads the building `FOR SHARE`, so a publish waits for it and the next job sees where the guest stands; recording a stay does the same.
   - **Delivery:** after the commit, each update is sent with its row locked, then marked `sent`, or `failed` with its `failure_reason`. Failed is final. An update left `pending` by a crash is sent by the building's next job. A crash after the send and before the mark repeats that message, with the same `idempotencyKey` so a provider can drop it. The sender is a stub that logs the message.
   - **Reading it:** `GET /v1/rule-updates?buildingId=` (guest) returns the changed sections, before and after, for the guest's current stays, whatever the delivery status.

## Data model

| Table | Holds | Key rules |
|---|---|---|
| `buildings` | name, `rules_url`, `active_version_id` | the active pointer moves only by compare-and-set on `claimed_at` |
| `ruleset_versions` | one per `(building_id, content_hash)`: the raw Markdown, section hashes, status (`generating`, `published`, `failed`), `claimed_at`, `published_at`, `failure_reason` | unique `(building_id, content_hash)`, which the claim relies on |
| `questions` | category, text, 4 options, correct indices, `is_multi`, source quote, section key and hash, origin version | never updated or deleted |
| `version_questions` | which questions belong to which version | composite primary key |
| `attempts` | token, `guest_ref` (the JWT `sub`), building, version, attempt number, frozen threshold and policy, status (`pending`, `submitted`), final score, passed | unique `(guest_ref, building_id, attempt_number)`, so two parallel retakes cannot both succeed |
| `attempt_questions` | per attempt: position, question, frozen weight | never updated or deleted |
| `answers` | per attempt and question: the selected options and the score | never updated or deleted |
| `llm_calls` | every LLM try: version, section, provider, model, try number, latency, tokens, accepted count, rejected questions with reasons, error (Groq organization id redacted), fallback used | append-only by design |
| `guest_stays` | one per pre-arrival message: `reservation_ref`, `guest_ref`, building, `stay_ends_on`, `notified_version_id` (the version in the last message the guest got) | unique `reservation_ref`, so a returning guest gets a new stay; `notified_version_id` moves only by compare-and-set |
| `stay_updates` | one per change told to a guest: from and to version, categories, the changed sections before and after, message, status (`pending`, `sent`, `failed`), `sent_at`, `failure_reason` | `sent_at` set exactly when sent, `failure_reason` exactly when failed (CHECKs) |

## What an attempt is

One guest's one try at one building's quiz: an `attempts` row, its 6 `attempt_questions`, and after submit, 6 `answers`. It points at the rules version it was built from and keeps it even when the building later publishes a new version. A retake is a new attempt with the next attempt number; earlier attempts stay for history and stats, and the front desk shows the latest. Guests reach only their own attempts: every lookup is scoped by the token's `sub`, so anyone else's attempt is a 404.

## What is immutable, and where it is enforced

Postgres enforces it, so no code path, including a bug or a manual query through the app's connection, can change a frozen row. The rules are in `prisma/migrations/20261220195320_db_rules/migration.sql`.

| What | Frozen when | Enforced by |
|---|---|---|
| Questions: text, options, correct indices, quote | inserted | trigger `questions_immutable` (function `reject_change`) rejects every UPDATE and DELETE |
| The quiz: order, questions, weights | the attempt is created | trigger `attempt_questions_immutable` (`reject_change`) |
| The attempt's token, guest, building, version, attempt number, threshold, policy | the attempt is created | trigger `attempts_guard` (function `guard_attempt_change`): while pending, only the submit fields may change |
| The score and pass result | submitted | `attempts_guard` rejects any change once the status is `submitted` |
| The answers | submitted | trigger `answers_immutable` (`reject_change`) |
| Shapes and ranges | always | CHECK constraints: exactly 4 options, 1-3 correct indices within 0-3, `is_multi` matching the count, threshold in (0, 1], scores within 0-4, positive weights |

In the app, a second submit is refused by a conditional update (`pending` to `submitted`): of two parallel submits, the second waits for the first, finds the status changed and gets 409. A rules change creates a new version with new questions, and a config change applies only to new attempts; neither touches an existing attempt.

`stay_updates` is deliberately not append-only and has no such trigger: its status changes after the insert, from `pending` to `sent` or `failed`. The code never changes its other columns, but Postgres does not enforce that.

## What happens on a reload

`GET /v1/attempts/:token` reads the frozen `attempt_questions`, so the guest gets the same questions, options and order every time, without the answer key or the quote, and without a fetch or an LLM call. `POST /v1/attempts` while the attempt is pending returns that same attempt with 200 instead of creating another. Answers selected before submit live only on the client; server-side drafts are not built. After submit, the same GET also returns the result: the final score, percentage, pass result and per-question scores, still without the key.
