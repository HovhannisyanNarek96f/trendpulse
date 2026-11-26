# Learning notes — understand every line before you talk about it

An AI agent (Claude Code) wrote the first draft of this code and of spec 001. My job is to review it, verify it and own it. Before an interview, you must be able to explain each part without notes. Work through these in order (~4–6 hours). After each section, close the file and explain it out loud.

## 1. Idempotent upsert — `src/items/repository.ts`
- Read the SQL the upsert produces: `INSERT … ON CONFLICT (source, external_id) DO UPDATE SET title = excluded.title …`.
- **`excluded`** is the row you *tried* to insert. Why do we update `last_seen_at` but not `first_seen_at`?
- **Why de-duplicate inside the batch?** Postgres raises *"ON CONFLICT DO UPDATE command cannot affect row a second time"* if one statement touches the same key twice. Try it: remove the `Map` de-dupe and run `npm test`.
- **Why chunks of 500?** Postgres has a limit of 65,535 bind parameters per statement (7 columns × 500 = 3,500).
- *Interview link:* the same idea as your ET n8n template (upsert by `path`) and the Mongo upserts in the TikTok pipeline.

## 2. Keyset pagination — `listItems`
- `WHERE (published_at, id) < ($cursorTime, $cursorId) ORDER BY published_at DESC, id DESC LIMIT n+1`
- **Row-value comparison** compares the tuple left to right, so `id` breaks ties on equal timestamps. The test "breaks ties on identical timestamps" proves it.
- **Why `limit + 1`?** To know whether a next page exists without a COUNT query.
- **OFFSET vs keyset:** OFFSET 10,000 reads and throws away 10,000 rows, and new inserts shift pages (duplicates or gaps). Keyset is an index seek.
- *Interview link:* your Julia classifier review fixed a pagination bug with `path > last_path`, which is keyset pagination.

## 3. Indexes and EXPLAIN
- Run in `psql` (`docker compose exec postgres psql -U postgres trendpulse`):
  ```sql
  EXPLAIN ANALYZE SELECT * FROM items ORDER BY published_at DESC, id DESC LIMIT 31;
  ```
- With ~140 rows you'll see **Seq Scan + Sort**. The planner is right: reading 2 pages of a tiny table beats an index lookup. Insert 50k fake rows, run `ANALYZE items;`, and run it again. Now you should see **Index Scan using items_published_at_id_idx**.
- Learn: B-tree index order (`DESC`), why the index column order must match the `ORDER BY`, and what `ANALYZE` does (planner statistics).
- *Resource:* use-the-index-luke.com, chapters "Sorting and Grouping" and "Partial Results".

## 4. Retries done right — `src/lib/http.ts`
- **Which statuses retry and why:** 408/425/429/5xx are transient; 400/401/403/404/422 are our bug or a permanent condition, so retrying wastes quota.
- **Exponential backoff + jitter:** without jitter, many clients retry at the same moment (thundering herd). "Equal jitter" = half fixed delay + half random.
- **`Retry-After`:** the server tells you when to come back. Respect it, but cap it so one bad header can't stall the job.
- **AbortController timeout:** `fetch` has no default timeout; a hung connection would block forever.
- *Interview link:* the same rules you shipped in the ET ButterCMS retry helper (only network/5xx/429, honour Retry-After).

## 5. Validation at the boundary — `src/sources/*.ts`
- Envelope (`hits`, `items`) validated strictly: if it's wrong, the API changed, so fail the run.
- Each record validated with `safeParse`: skip bad records, keep good ones.
- Why `NormalizedItem`? Adding a source means writing only an adapter; storage and UI don't change.

## 6. Testing strategy — `tests/`
- **Fakes, not mocks of internals:** `fetchJson` takes `fetchImpl`, `sleep` and `random` as parameters, so tests are deterministic and instant (no real waiting).
- **PGlite:** real Postgres in WASM. The tests run the real migrations, so they catch real SQL errors (`ON CONFLICT`, row-value comparisons) that an in-memory fake wouldn't.
- **CI:** applies the migrations to a real Postgres 16 service, and fails if `schema.ts` changed without a migration (drift check).

## 7. Next.js App Router
- `page.tsx` is a **Server Component**: it queries the database directly on the server; no API round-trip, no DB code shipped to the browser.
- `searchParams` is a Promise in Next 15, so `await` it.
- `dynamic = "force-dynamic"`: render per request (the data changes). Next step: `revalidate = 300` (ISR), since data changes only when ingestion runs. Know the trade-off.

## Practice questions
1. What happens if ingestion runs twice at the same time? (Both upserts succeed; last write wins per row; `ingest_runs` shows two rows. How would you prevent overlap? An advisory lock: `pg_try_advisory_lock`.)
2. How would you move ingestion to AWS? (EventBridge schedule → SQS message per source → Lambda consumer → DLQ after 3 receives. The consumer is already idempotent, which matters because SQS is at-least-once.)
3. A source starts returning 30% malformed records. How would you notice? (Add a `skipped` count to `ingest_runs` and alert on its ratio. A good first PR for you to write yourself.)
