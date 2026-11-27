# How AI agents are used in this repo

This project is built with AI coding agents (Claude Code, OpenAI Codex). The rules are in [AGENTS.md](AGENTS.md). This file records what the agent did and what was verified, so reviewers can see how the code was produced.

## Workflow
1. **Spec:** write or update a spec in `specs/` with acceptance tests.
2. **Plan:** the agent reads the spec and code and proposes a plan before editing.
3. **Implement:** the agent writes code and tests together.
4. **Verify:** typecheck, tests and build must pass. External integrations are checked against the live APIs.
5. **Review:** I read every diff before committing, focusing on retries, idempotency, data validation and secrets.

## Log

### v0.1 — ingestion and feed (spec 001), 26 Nov 2026
- **Agent (Claude Code):** scaffolded the project from spec 001: schema and migration, retrying HTTP client, two source adapters, idempotent upsert, keyset pagination, ingest runner, feed page, API route, 23 tests, CI workflow (25 after the review fixes below).
- **Verified:**
  - `typecheck`, `test` (25/25 after review fixes) and `build` pass.
  - Live run against both APIs: 88 HN stories and 50 GitHub repos fetched.
  - Full pipeline on PGlite: migrate → ingest both sources → re-ingest (row count unchanged, so idempotent) → paginate.
- **Caught during the work:**
  - `typescript@latest` resolved to v7; pinned to v5 for Next.js 15 compatibility.
  - `zod@3` had a high-severity advisory; moved to Zod 4.
  - The remaining `npm audit` finding is PostCSS pinned inside Next.js (build-time only).
- **Bug found in manual verification against Docker Postgres:** `npm run ingest` / `db:migrate` didn't load `.env` (tsx doesn't read it; only Next.js does), so the README quick-start failed with "DATABASE_URL is not set". The unit tests couldn't catch it because they don't read env files. Fixed with `tsx --env-file-if-exists=.env`. This keeps CI working, since CI sets `DATABASE_URL` directly and has no `.env`. Lesson: always run the README steps on a clean shell.
- **Verified on Docker Postgres 16:** migrate → ingest both sources (87 + 50) → re-ingest (counts unchanged) → `ingest_runs` rows correct → dev server feed and GitHub filter render → API pagination with no overlap between pages → 400s for `limit=500`, a garbage cursor and an unknown source → mobile layout OK.
- **Pre-commit review fixes:**
  1. **CI would have failed on a fresh clone.** The committed `next-env.d.ts` referenced `.next/types/routes.d.ts`, which only exists after a build. Now `next-env.d.ts` is git-ignored and `typecheck` runs `next typegen` first.
  2. **Stored XSS risk:** HN story URLs are user-submitted and were rendered as `href` without a scheme check. Adapters now only emit `http(s)` URLs (GitHub: `https://github.com` only), with tests for `javascript:` and `data:` payloads.
  3. Ignored IDE folders (`.idea/`, `.vscode/`).
- **Open:** `EXPLAIN` on a small table shows a sequential scan instead of the feed index. That's expected below a few thousand rows; recheck after real data accumulates (see LEARNING.md §3).

### Ingest hardening, 27 Nov 2026
- **Agent:** added the `skipped` counter (adapters return `{ items, skipped }`), and a per-source `pg_try_advisory_xact_lock` so overlapping runs (a cron plus a manual run, or a duplicate SQS delivery) don't double-ingest. The work runs in a savepoint so a failed upsert still records a failed run.
- **Verified:** PGlite tests, plus a **two-session test on real Postgres**: one session holds the lock, the second run returns `locked`, a different source isn't blocked, and a run after release succeeds. Live ingest shows `skipped=0` for both sources.

### v0.2 — LLM classifier and evals (spec 002), 27 Nov 2026
- **Agent:** categories rubric, OpenAI classifier (strict JSON schema via `fetchJson`), keyword baseline, incremental `classify` job, metrics (P/R/F1, macro averages, confusion matrix, latency percentiles), eval CLI with a precision gate and multi-model comparison, feed category filter. 100-item golden set from live data.
- **Verified:**
  - 46 tests.
  - Heuristic eval: 86.2% macro precision.
  - The gate exits 1 at a 0.95 threshold.
  - `classify` on 181 live items, and a re-run is a no-op.
  - Category filter in the UI and API; an unknown category returns 400.
- **Not verified:** the OpenAI path against the live API (no key on this machine). The request and response handling is covered by tests with a fake `fetch`. The `eval-llm` CI job runs once an `OPENAI_API_KEY` repository secret is added.
- **Caught in review:**
  - The heuristic rules were tuned while looking at the golden set (leakage), so its 86% is optimistic. Live data shows the gap: 29% of items fall back to `other`, vs 14% in gold. Documented in `evals/README.md`, and the heuristic gate is treated as a harness regression check only.
  - Golden labels were drafted by the agent and need human review.

### v0.3 — embeddings and similar trends (spec 003), 27 Nov 2026
- **Agent:** pgvector migration (custom `CREATE EXTENSION` + table with HNSW index), local MiniLM embedder, hashing embedder for tests, incremental `embed` job, `similarItems`/`nearestItems`, `/items/:id` page and `/api/items/:id/similar`.
- **Verified:**
  - 51 tests, including the real-model semantic test and pgvector on PGlite.
  - On Docker Postgres:
    - migrations applied to the existing data
    - 181 items embedded in 1.4 s, and a re-run is a no-op
    - `EXPLAIN` shows the HNSW index scan
    - API: 404 for an unknown id, 400 for a bad id
    - item page renders
- **Found:** the small model is weak on jargon (llama.cpp example in the spec). Recorded as a known limitation with options, not hidden.
- **Supply chain:** `@electric-sql/pglite-pgvector@0.1.0` was 4 days old. Checked that it's the official package from the PGlite repo, with an exact peer dependency on `pglite@0.6.0` and no install scripts. It's a dev dependency (tests only).
- **Ops note:** running `next build` while `next dev` runs corrupts the shared `.next` folder (stale vendor chunks → 500s). Stop dev or delete `.next` first.

### v0.4 — AWS scheduling (spec 004), 27 Nov 2026
- **Agent:**
  - job messages (Zod discriminated union), `handleJob` dispatcher, SQS worker with partial batch failures and EMF metrics
  - CDK stack: EventBridge → SQS → Lambda, DLQ, alarms, SNS
  - CDK assertion tests and a bundle smoke script
- **Verified:**
  - 57 app tests, including duplicate delivery and poison messages.
  - 8 infra assertion tests; `cdk synth` passes.
  - The **bundled** worker from `cdk.out` processed a real SQS-shaped event against Docker Postgres: live HN ingest (79), EMF line, classify, malformed message rejected.
- **Not verified:** a real deploy (no AWS account on this machine). Deploy steps and cost are in the spec.
- **Design note:** embeddings stay out of Lambda (ONNX + model > 250 MB zip limit). Recorded in the spec with options.

### v0.5 — MCP server (spec 005), 27 Nov 2026
- **Agent:** FTS GIN index and `searchItems`; MCP server with three read-only tools (input and output schemas, tool errors as results, untrusted-content note); stdio entry point; smoke client; `.mcp.json`.
- **Verified:**
  - 65 tests, including MCP protocol tests with a real `Client` over an in-memory transport.
  - `npm run mcp:smoke` drove the real stdio server against live data; semantic search found a relevant item with no keyword overlap.
  - FTS query uses the GIN index.
- **Caught:** Postgres NOTICEs are printed to stdout by default in postgres-js, which would corrupt the stdio protocol. They're now silenced in the shared client.

### v1.0 — Playwright, OpenTelemetry, production images (spec 006), 27 Nov 2026
- **Agent:**
  - Playwright suite (desktop + mobile) on the standalone build with an isolated seeded DB
  - OpenTelemetry spans (ingest, HTTP, GenAI, MCP) with a lean OTel 3.x setup and the Next.js instrumentation hook
  - Jaeger compose profile, `/api/health`
  - multi-target Dockerfile; CI `e2e` and `docker` jobs; deploy guide
- **Verified:**
  - 70 unit/integration tests; **14/14 E2E**.
  - Traces from ingest, classify and the web server visible in Jaeger.
  - Both images built.
  - The real embedding model runs inside the Linux tools image.
  - The web image is healthy against Postgres and runs as a non-root user.
- **Caught during verification:**
  1. The first E2E run hung: Playwright starts `webServer` *before* `globalSetup`, so waiting on `/api/health` (which needs the not-yet-created DB) never succeeded. Readiness now uses `/`.
  2. `next start` doesn't support `output: standalone`. E2E now runs the standalone `server.js`, i.e. the production artifact.
  3. `RUN chown -R` doubled the tools image (+1.28 GB layer). Replaced with `COPY --chown`.
  4. No web spans the first time: the batch exporter flushes every 5 s, and the server was killed before that. A verification-method error, not a code bug.
- **Not done:** public deploy (needs a hosting account) and Lambda tracing. Both are documented.

### Failure drill kit, 27 Nov 2026
- **Agent:** `docs/FAILURE_DRILLS.md` (11 drills), a fake upstream with 11 failure modes (`npm run drills:upstream`), drill scenarios against a separate `trendpulse_drills` DB (`npm run drills`), endpoint overrides (`HN_API_URL`, `GITHUB_API_URL`, `OPENAI_BASE_URL`), and a shared `ensureDatabase` (also used by E2E setup).
- **Verified:** only the tooling. Every scenario script runs, and each upstream mode produces its failure through the real `ingest`/`classify` scripts. Unit and E2E tests pass.
- **Not done by the agent, on purpose:** the drills themselves. The "My notes" sections are filled in by me as I run each drill, and committed separately.
