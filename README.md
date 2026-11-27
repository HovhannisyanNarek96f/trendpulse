# TrendPulse

[![CI](https://github.com/HovhannisyanNarek96f/trendpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/HovhannisyanNarek96f/trendpulse/actions/workflows/ci.yml)

Collects fast-rising items from **Hacker News** and **GitHub** into **PostgreSQL**, classifies them with an **LLM gated by evals**, embeds them in **pgvector** for "similar trends", and exposes everything to AI assistants through an **MCP server**. Scheduled on **AWS (EventBridge → SQS → Lambda, DLQ)**, traced with **OpenTelemetry**, tested end to end with **Playwright**.

Built spec-first with AI coding agents; every change is reviewed and verified. See [AI_WORKFLOW.md](AI_WORKFLOW.md).

**Stack:** Next.js 15 (App Router) · TypeScript · PostgreSQL 16 + pgvector · Drizzle ORM · Zod · OpenAI structured outputs · Transformers.js (local embeddings) · MCP SDK · AWS CDK (Lambda, SQS, EventBridge, CloudWatch) · OpenTelemetry · Vitest · PGlite · Playwright · Docker · GitHub Actions

## Architecture

```
 EventBridge (hourly) ─▶ SQS jobs queue ─▶ worker Lambda ──────────────┐     (spec 004)
                              └─ 3 failures ─▶ DLQ ─▶ alarm ─▶ email   │
 or locally: npm run ingest / classify / embed                         │
                                                                       ▼
 sources/ (HN, GitHub) ─▶ fetchJson (timeout · retries · jitter) ─▶ Zod per record
          ─▶ runIngest (advisory lock, savepoint) ─▶ upsert ON CONFLICT ─▶ items
                                                   └▶ ingest_runs (fetched/upserted/skipped)
 classify/ (OpenAI strict JSON schema | keyword baseline) ─▶ item_classifications  (spec 002)
 embeddings/ (all-MiniLM-L6-v2, local ONNX) ─▶ item_embeddings  vector(384) + HNSW (spec 003)

 PostgreSQL ◀── Next.js: feed (keyset pagination, source/category filters), /items/:id similar trends,
            │            /api/items, /api/items/:id/similar, /api/health
            └── MCP server (stdio): search_trends (FTS | semantic), get_trend, similar_trends  (spec 005)

 OpenTelemetry spans: ingest.run → HTTP GET <host>; chat <model> (gen_ai.*); tools/call <tool>  (spec 006)
```

## Run locally

```bash
nvm use                       # Node 22
npm install
cp .env.example .env
docker compose up -d          # Postgres 16 + pgvector
npm run db:migrate
npm run ingest                # fetch HN + GitHub
npm run classify              # OpenAI if OPENAI_API_KEY is set, keyword baseline otherwise
npm run embed                 # local model, downloaded once (~23 MB)
npm run dev                   # http://localhost:3000
```

Other commands:
- `npm run mcp`: MCP server over stdio. Claude Code picks it up from `.mcp.json`. `npm run mcp:smoke` drives it end to end.
- `npm run eval -- --classifier heuristic --min-macro-precision 0.8`: classifier eval gate ([evals/](evals/README.md)).
- `npm run drills -- setup` + `npm run drills:upstream`: failure drills (outages, schema changes, misbehaving LLM, lock contention, missing indexes) in [docs/FAILURE_DRILLS.md](docs/FAILURE_DRILLS.md).
- `docker compose --profile observability up -d`, then set `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`: traces in Jaeger at http://localhost:16686.

API: `GET /api/items?source=github&category=ai&limit=20&cursor=<nextCursor>` · `GET /api/items/:id/similar` · `GET /api/health`

## Quality gates (CI)
| Job | What it proves |
|---|---|
| `check` | typecheck · migrations on real Postgres 16 + pgvector · **72 unit/integration tests** (PGlite and real Postgres, incl. a two-session advisory-lock test and the real embedding model) · classifier eval gate · schema/migration drift · build |
| `e2e` | Playwright on a production build, desktop + mobile, seeded into its own database |
| `infra` | CDK stack type-checks, passes assertion tests, synthesizes |
| `docker` | both images build; migrations run from the tools image; the web image passes its health check against Postgres |
| `eval-llm` | LLM classifier ≥ 80% macro precision on the golden set (runs when the `OPENAI_API_KEY` secret is set) |

## Design decisions
| Decision | Why |
|---|---|
| Natural-key upsert `(source, external_id)` | Re-running ingestion is always safe; required because SQS is at-least-once |
| Per-source advisory lock in the ingest transaction | Overlapping runs of the same source can't double-ingest; released automatically on commit or crash |
| Keyset pagination, not OFFSET | Stable when new rows arrive; cost doesn't grow with page depth |
| Per-record Zod validation + `skipped` counter | A malformed record is skipped, not fatal; a rising skipped ratio raises an alarm |
| Retry only transient failures | 408/425/429/5xx and network errors; other 4xx fail fast |
| LLM with a strict JSON schema + Zod + evals | The model can only answer with a known category; quality is measured, and CI fails when it drops |
| Local embedding model behind an `Embedder` interface | No API cost, runs in CI; a hosted model is a one-file change |
| HNSW + "fetch vector, then ORDER BY distance to a constant" | The query shape the ANN index can serve |
| SQS between the schedule and Lambda | Retries, DLQ, concurrency limits, buffering when the DB is down |
| Secrets read from Secrets Manager at cold start | Only the ARN is in the Lambda environment (tested) |
| MCP tools read-only, errors as results, untrusted-content note | Safe for AI clients; HN titles can contain prompt injections |
| Manual OpenTelemetry spans with GenAI conventions | No-op when tracing is off; model and tokens visible per LLM call |

## Roadmap
- [x] **001** Ingestion + feed (PostgreSQL, retries, keyset pagination, CI)
- [x] **002** LLM classifier with structured outputs + 100-item eval set gating CI on precision
- [x] **003** Embeddings in pgvector + "similar trends"
- [x] **004** Scheduling on AWS: SQS queue + Lambda consumer + DLQ (CDK). Synthesized and tested; **not deployed**
- [x] **005** MCP server: `search_trends`, `get_trend`, `similar_trends`
- [x] **006** Playwright E2E, OpenTelemetry, production Docker images. **Deploy-ready; no public URL yet** ([docs/DEPLOY.md](docs/DEPLOY.md))
- [ ] Human review of the golden-set labels; LLM eval numbers once an API key is configured
- [ ] Similarity eval set before switching embedding models (spec 003, "Results")
- [ ] Remote MCP over Streamable HTTP with auth

## Known issues
- `npm audit` reports PostCSS pinned **inside Next.js 15** (build-time only, processes this repo's own CSS) and an old esbuild inside `drizzle-kit` (dev-only). Both will be resolved by upstream updates.
- The keyword baseline's eval score is optimistic: its rules were written while looking at the golden set ([evals/README.md](evals/README.md)).

## License

[MIT](LICENSE)
