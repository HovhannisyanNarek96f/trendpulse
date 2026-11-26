# Spec 001 — Ingestion pipeline and feed (v0.1)

Status: **implemented** (26 Nov 2026)

## Goal
Collect fast-rising items from public sources into PostgreSQL on a schedule, and show them as a paginated feed. This is the base the LLM classifier (spec 002) and similarity search (spec 003) build on.

## Scope (v0.1)
- Sources: Hacker News (Algolia API, stories with at least 50 points in the last 48h) and GitHub (repos created in the last 7 days, most stars first).
- Storage: PostgreSQL, schema managed by Drizzle migrations.
- Ingestion is a CLI job (`npm run ingest [source…]`). Scheduling comes in spec 004 (SQS + Lambda).
- Feed page `/` and JSON API `GET /api/items`.

**Out of scope:** auth, LLM classification, embeddings, scheduling, deployment.

## Requirements
1. **Idempotent writes.** Re-running ingestion never creates duplicates. Natural key: `(source, external_id)`. A re-seen item updates `title, url, author, score, last_seen_at` and keeps `first_seen_at`.
2. **Resilient fetching.**
   - Per-attempt timeout of 10s.
   - Up to 3 retries on network errors, timeouts, 408/425/429/5xx, with exponential backoff and jitter.
   - Honour `Retry-After`, capped at 10s.
   - Never retry other 4xx.
3. **Validate upstream data.** Validate each record with Zod. A malformed record is skipped; a malformed envelope fails the run.
4. **Isolation between sources.** One failing source doesn't stop the others. The process exits non-zero if any source failed.
5. **Observability.** Every run writes an `ingest_runs` row: source, status, start and finish time, fetched, upserted, error.
6. **Feed.** Newest first by `(published_at DESC, id DESC)`, optional `source` filter, `limit` 1–100 (default 30).
7. **Pagination.** Keyset (cursor), not OFFSET. The cursor is opaque (base64url JSON) and validated. An invalid cursor returns 400 from the API.
8. **Indexes:** unique `(source, external_id)`; `(published_at DESC, id DESC)`; `(source, published_at DESC)`.

## Acceptance tests (all in `tests/`)
- [x] Re-ingesting the same items updates rows, with no duplicates (`db.test.ts`)
- [x] Duplicate items inside one batch don't fail the upsert
- [x] Same external id on different sources gives two rows
- [x] Paging through 25 items in pages of 10 returns every item once, in order
- [x] Ties on `published_at` are broken by `id`
- [x] A failed source records a `failed` run and doesn't throw
- [x] Retry: 503 retried with backoff; 429 honours Retry-After (capped); 422 not retried; network errors exhaust the budget; a hanging request times out (`http.test.ts`)
- [x] Adapters skip malformed records, map HN stories without a URL to the discussion, never emit non-http(s) URLs (stored-XSS guard), and build the correct time-window queries (`sources.test.ts`)
- [x] CI: migrations apply on real Postgres 16, and schema/migration drift fails the build

## Decisions
- **Postgres in tests via PGlite** (WASM Postgres): real SQL semantics (`ON CONFLICT`, row-value comparison) with no Docker in local dev. CI also applies the migrations to a real Postgres 16 service.
- **Sequential sources:** only two small sources, and it keeps upstream rate limits predictable. Revisit when spec 004 moves to a queue.
- **GitHub "trending":** there's no official trending API, so it's approximated with the search API (created in the last 7 days, sorted by stars).
