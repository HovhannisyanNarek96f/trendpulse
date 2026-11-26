# Agent instructions — TrendPulse

Read this before changing code. It applies to any coding agent (Codex, Claude Code, Cursor).

## Project
A Next.js 15 (App Router) + TypeScript + PostgreSQL (Drizzle ORM) app that ingests trending items from Hacker News and GitHub and shows them as a feed. Specs live in `specs/`; read the relevant spec before implementing.

## Commands
- `npm run typecheck`: must pass
- `npm test`: Vitest. DB tests use PGlite (in-process Postgres); no Docker needed
- `npm run db:generate`: after **any** change to `src/db/schema.ts`. Commit the new file in `drizzle/`
- `npm run db:migrate`: apply migrations (needs `DATABASE_URL`)
- `npm run ingest [hackernews|github]`
- `npm run build`

## Layout
- `src/db/`: schema and client (`Db` type is driver-agnostic)
- `src/lib/http.ts`: the only way to call external HTTP APIs (timeouts and retries)
- `src/sources/`: one adapter per source: build URL → fetch → Zod-validate → `NormalizedItem[]`
- `src/items/repository.ts`: all item reads and writes (upsert, keyset pagination)
- `src/ingest/run.ts`: runs one source and records `ingest_runs`
- `src/app/`: UI and API routes (thin: validate input, call the repository)

## Rules
1. **Spec first.** For a new feature, add or extend a spec in `specs/` with acceptance tests before writing code. If requirements change, update the spec in the same PR.
2. **Tests with every change.** New behaviour needs a test. Bug fixes start with a failing test.
3. **No new external HTTP calls** outside `fetchJson`. Validate every external payload with Zod.
4. **Writes must be idempotent.** Use the natural key and `ON CONFLICT`.
5. **No OFFSET pagination.** Use the keyset cursor helpers.
6. **Secrets:** never print, log or commit `.env` values. Use `.env.example` for new variables. Don't paste real tokens into prompts.
7. **Don't touch** `drizzle/` SQL files by hand, `package-lock.json` except via npm, or CI secrets.
8. Commit messages follow Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
9. Before finishing: typecheck, test and build must all pass. Report anything you couldn't verify.
