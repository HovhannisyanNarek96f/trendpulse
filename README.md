# TrendPulse

[![CI](https://github.com/HovhannisyanNarek96f/trendpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/HovhannisyanNarek96f/trendpulse/actions/workflows/ci.yml)

Collects fast-rising items from **Hacker News** and **GitHub** into **PostgreSQL** and shows them as a paginated feed. Built spec-first with AI coding agents; see [AI_WORKFLOW.md](AI_WORKFLOW.md).

**Stack:** Next.js 15 (App Router) · TypeScript · PostgreSQL 16 · Drizzle ORM · Zod · Vitest · PGlite · GitHub Actions

## Architecture

```
            npm run ingest  (CLI job; scheduled via SQS + Lambda in spec 004)
                  │
   ┌──────────────┴──────────────┐
   ▼                             ▼
sources/hackernews.ts     sources/github.ts        build URL → fetchJson → Zod validate → NormalizedItem[]
   │   (lib/http.ts: timeout · retries · backoff + jitter · Retry-After)
   └──────────────┬──────────────┘
                  ▼
        ingest/run.ts  ──────────▶  ingest_runs  (status, counts, error per run)
                  │
                  ▼
   items/repository.ts  upsertItems: INSERT … ON CONFLICT (source, external_id) DO UPDATE
                  │
                  ▼
             PostgreSQL  items  [unique(source, external_id), (published_at DESC, id DESC)]
                  ▲
                  │  listItems: keyset pagination (published_at, id) < cursor
   ┌──────────────┴──────────────┐
app/page.tsx (feed)        app/api/items/route.ts (JSON)
```

## Run locally

```bash
nvm use                       # Node 22
npm install
cp .env.example .env
docker compose up -d          # Postgres 16
npm run db:migrate
npm run ingest                # or: npm run ingest -- github
npm run dev                   # http://localhost:3000
```

API: `GET /api/items?source=github&limit=20&cursor=<nextCursor>`

## Quality gates
- `npm run typecheck`
- `npm test`: 25 tests. HTTP retry behaviour, source adapters on fixtures, and DB behaviour (idempotent upsert, keyset pagination, run logging) on **PGlite**, which is real Postgres in WASM, so no Docker is needed.
- CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)): typecheck → tests → migrations against a real Postgres 16 service → schema/migration drift check → build.

## Design decisions
| Decision | Why |
|---|---|
| Natural-key upsert `(source, external_id)` | Re-running ingestion is always safe (idempotent) |
| Keyset pagination, not OFFSET | Stable when new rows arrive; cost doesn't grow with page depth |
| Per-record Zod validation | One malformed upstream record is skipped; it doesn't fail the run |
| Retry only transient failures | 408/425/429/5xx and network errors; other 4xx mean a bug, so fail fast |
| `ingest_runs` table | Every run is auditable: what ran, counts, why it failed |
| Driver-agnostic `Db` type | postgres-js in production, PGlite in tests, same code |

## Roadmap
- [x] **001** Ingestion + feed (PostgreSQL, retries, keyset pagination, CI)
- [ ] **002** LLM classifier with structured outputs + 100-item eval set gating CI on precision
- [ ] **003** Embeddings in pgvector + "similar trends"
- [ ] **004** Scheduling on AWS: SQS queue per source + Lambda consumers + DLQ (CDK)
- [ ] **005** MCP server: `search_trends`, `get_trend`, `similar_trends`
- [ ] **006** Playwright E2E, observability (OpenTelemetry), deploy

## Known issues
- `npm audit` reports PostCSS 8.4.31 **pinned inside Next.js 15**. It's used at build time to process this repo's own CSS only. It will be resolved by a Next.js update.

## License

[MIT](LICENSE)
