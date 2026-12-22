# CLAUDE.md

## Chat history log (mandatory, every session)

This project keeps a running log of every prompt/response exchange in `.chat-history/log.md`.
These rules are permanent and apply to every session in this repository.

### 1. At the start of each session

Read `.chat-history/log.md` before doing anything else, and use it as context from previous sessions.
If the file does not exist yet, continue: it gets created on the first append.

### 2. After each response, append one entry

As the **last step of every response**, before the final message, append exactly one entry for the
exchange that just happened. Use this exact format:

```
---
- timestamp: "<ISO 8601 timestamp if available, otherwise estimate based on conversation order>"
- user_prompt: "<the user's original prompt>"
- assistant_response_summary: "<summary of what you generated or answered for this prompt>"
- files_affected: "<comma-separated list of files created or modified, or none>"
```

Field rules:

- **timestamp**: the real current UTC time from `date -u +%Y-%m-%dT%H:%M:%SZ`. Estimate it from conversation order only if no shell is available.
- **user_prompt**: the user's original prompt, verbatim, with secrets redacted (see section 4).
- **assistant_response_summary**: concise but specific. Name the functions, endpoints, files, commands and key decisions involved. Say plainly if something failed or was left unfinished.
- **files_affected**: only the files explicitly created or modified during this response, as repo-relative paths separated by `, `. Write `none` if there are none. Don't list files you only read. Don't list `.chat-history/log.md` for the routine append.
- Every value is a double-quoted string on one line. Escape `\` as `\\`, `"` as `\"`, and newlines as `\n`, so that a multi-line prompt cannot break the entry or fake a `---` separator.
- Separate entries with one blank line.

How to append: append only, never rewrite the file. Run this with the Bash tool from the repository root:

```bash
mkdir -p .chat-history
f=.chat-history/log.md
{ [ -s "$f" ] && echo; printf -- '---\n- timestamp: "%s"\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; cat <<'LOG_ENTRY_EOF'
- user_prompt: "..."
- assistant_response_summary: "..."
- files_affected: "..."
LOG_ENTRY_EOF
} >> "$f"
```

### 3. Never lose history

- Create `.chat-history/` and `log.md` if they don't exist.
- Never delete, reorder or edit previous entries. Never truncate or overwrite the file.
- Never skip an exchange. Every prompt/response pair gets an entry: short questions, answers with no file changes, failed or partial attempts, and follow-ups such as "yes" or "continue".
- Only the main conversation writes the log, one entry per user prompt. Subagents don't write to it.

### 4. Never write secrets to the log

In **every** field, `user_prompt` included, replace these with `***`:

- API keys, tokens and passwords
- connection strings with credentials
- private keys
- any value from `.env` or `.env.*` files

Keep the surrounding text. For example, `API_KEY=sk-abc123` becomes `API_KEY=***`.

### 5. Silently

Do all of this without asking for confirmation, and don't mention the logging in replies unless the user asks about it.

## NestJS notes

Read `AGENTS.md` for this NestJS version (ESM, relative imports end in `.js`, Vitest, `StandardSchemaValidationPipe` for zod). Don't add any package it lists unless a stage needs it and the user approves.

## Development rules

- **Design source of truth:** `docs/design.md`. `docs/` also has the brief PDF and both house-rules files. Ask before deviating from the design.
- **Modules:** `rules` (buildings, sync, versions), `generation` (LLM chain and validation), `quiz` (attempts, submit, retake), `ops` (front desk view, most missed), `stays` (pre-arrival messages, rule-change updates).
- **Pure logic:** scoring, weights, section split and the validation checks are plain functions in `src/domain/`, with no DI.
- **Controllers vs. services:** controllers only handle HTTP requests and responses. All logic goes into services, and every piece of data has a type.
- **REST:** all endpoints follow REST principles and live under `/v1/...`.
- **Validation:** zod for every request body and every LLM output. LLM output is never trusted.
- **Simplicity:** write the simplest code that works. Don't overcomplicate things, and only do what the user asks for.
- **Dependencies:** ask before adding a package not named in `docs/design.md`.
- **Tests:** Vitest, 2 to 4 focused tests per stage. Scoring gets full coverage because it is graded. Tests never call a real LLM: they use a fake LLM client.
- **Servers:** only the user starts the server. Never start it yourself.
- **Stages:** work in stages. Stop after each stage and give a 5-line summary.

## Project constraints

- **The LLM never runs in the guest path.** Only `sync` calls it. Creating or reading an attempt never fetches the URL or calls the LLM.
- **A malformed generation never crashes anything.** It becomes a rejected question, recorded in `llm_calls`.
- **Deterministic scoring.** No randomness or clock inside scoring. Random question selection takes an injectable seed.
- **Configurable rules:** the pass threshold, quiz size, max attempts, multi-answer policy, category risk and timeouts live in one config file. Never hardcode them.
- **Secrets:** read only from env. `.env.example` holds names only. Never print, log or commit a secret.
- **Immutability:** questions are never updated after insert. Submitted attempts and their answers are never changed.
- **No building-specific code:** both house-rules files go through the same code path; only the URL differs.
- **Synthetic content only.**
- **Build order:** DB and models, then scoring, then generation and validation, then sync, then the attempts and ops API (with JWT auth), then the README.
