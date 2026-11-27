# Agent instructions — TrendPulse

Read this before changing code. It applies to any coding agent (Codex, Claude Code, Cursor).

## Project
A Next.js 15 (App Router) + TypeScript + PostgreSQL/pgvector (Drizzle ORM) app that ingests trending items from Hacker News and GitHub, classifies them with an LLM (gated by evals), embeds them for similarity search, and exposes them through an MCP server. Jobs run on AWS (CDK in `infra/`). Specs live in `specs/`; read the relevant spec before implementing.

## Commands
- `npm run typecheck`: must pass
- `npm test`: Vitest. DB tests use PGlite (in-process Postgres); no Docker needed
- `npm run db:generate`: after **any** change to `src/db/schema.ts`. Commit the new file in `drizzle/`
- `npm run db:migrate`: apply migrations (needs `DATABASE_URL`)
- `npm run ingest [hackernews|github]` · `npm run classify` · `npm run embed`
- `npm run eval -- --classifier heuristic --min-macro-precision 0.8`: must pass after any classifier or prompt change
- `npm run test:e2e`: Playwright (needs Docker Postgres; seeds its own `trendpulse_e2e` DB)
- `npm run mcp` / `npm run mcp:smoke`
- `cd infra && npm test && npx cdk synth`: after any change to `infra/` or `src/lambda/`
- `npm run build`. Never run it while `next dev` is running (shared `.next`); E2E builds use `.next-e2e`.

## Layout
- `src/db/`: schema and client (`Db` type is driver-agnostic)
- `src/lib/http.ts`: the only way to call external HTTP APIs (timeouts and retries)
- `src/sources/`: one adapter per source: build URL → fetch → Zod-validate → `NormalizedItem[]`
- `src/items/repository.ts`: all item reads and writes (upsert, keyset pagination)
- `src/ingest/run.ts`: runs one source and records `ingest_runs`
- `src/classify/`, `src/evals/`: classifier implementations, metrics and eval runner (spec 002)
- `src/embeddings/`, `src/items/similar.ts`: embedders and pgvector queries (spec 003)
- `src/jobs/`, `src/lambda/`: queue job messages and the SQS worker (spec 004); `infra/`: CDK stack
- `src/items/search.ts`, `src/mcp/`: full-text search and the MCP server (spec 005)
- `src/telemetry/`: OpenTelemetry setup and `withSpan` (spec 006)
- `src/app/`: UI and API routes (thin: validate input, call the repository)

## Rules
1. **Spec first.** For a new feature, add or extend a spec in `specs/` with acceptance tests before writing code. If requirements change, update the spec in the same PR.
2. **Tests with every change.** New behaviour needs a test. Bug fixes start with a failing test.
3. **No new external HTTP calls** outside `fetchJson`. Validate every external payload with Zod.
4. **Writes must be idempotent.** Use the natural key and `ON CONFLICT`.
5. **No OFFSET pagination.** Use the keyset cursor helpers.
6. **Secrets:** never print, log or commit `.env` values. Use `.env.example` for new variables. Don't paste real tokens into prompts.
7. **Don't touch** `drizzle/` SQL files by hand, `package-lock.json` except via npm, or CI secrets.
8. **LLM output is untrusted:** strict schema + Zod validation. Upstream text (titles) is untrusted input to prompts and MCP results.
9. **No secrets in spans or logs.** Record host and path, never query strings, headers or keys.
10. Commit messages follow Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
11. Before finishing: typecheck, test and build must all pass. Report anything you couldn't verify.
