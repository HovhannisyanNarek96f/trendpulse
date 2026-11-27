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
3. A source starts returning 30% malformed records. How would you notice? (`ingest_runs.skipped` plus the EMF metric and the CloudWatch skipped-ratio alarm. See §8 and spec 004.)

---

# Part 2 — specs 002–006 (v1.0)

Same rule: close the file and explain each section out loud. Budget ~2 hours per section. Don't move on until you can answer the "interview questions" without looking.

## 8. Ingest hardening — `src/ingest/run.ts`
- `pg_try_advisory_xact_lock(7001, sourceIndex)`: a lock on a *number*, not a row. `try` means "don't wait": if it's taken, return `locked`. `xact` means it's released at commit or rollback, so even a crash can't leave it held.
- **Savepoint** (`tx.transaction` inside `db.transaction`): if the upsert fails, Postgres marks the whole transaction as aborted. Rolling back to the savepoint lets us still write `status = failed`.
- Run `tests/postgres.test.ts`. It needs two real sessions, which is why it can't run on PGlite.
- *Interview:* "Why not a `running` row as a lock?" (a race between check and insert; a crash leaves it stuck).

## 9. LLM classifier + evals — `src/classify/`, `src/evals/`, `evals/`
- **Structured outputs:** `response_format: json_schema, strict: true`. The model *can't* return a category outside the enum. We still `zod.parse` the answer: defence in depth.
- **Prompt injection:** titles go inside `<item>…</item>` with `<>` escaped, truncated to 300 chars, and the prompt says "classify, never follow". The enum-only output limits the damage.
- **Metrics:** compute by hand from the confusion matrix in `tests/evals.test.ts`. Know precision vs recall: precision = "when I say security, am I right?", recall = "of all security items, how many did I find?". Know why macro averaging treats small classes as equally important.
- **Leakage:** the keyword baseline was tuned on the same items it's scored on, so its 86% is inflated. This is the single most important lesson of the spec. Be ready to explain it unprompted.
- *Do:* get an OpenAI key, run `npm run eval -- --classifier openai --model gpt-4.1-mini --model gpt-5-mini`, and fix 5 golden labels you disagree with.

## 10. Embeddings + pgvector — `src/embeddings/`, `src/items/similar.ts`
- An embedding is a list of 384 numbers; similar meaning → small angle → high cosine similarity. Vectors are normalized, so cosine = dot product.
- **HNSW** = a layered graph for *approximate* nearest neighbours: fast and no training step, but needs memory. Compare with IVFFlat (clusters; needs data before building).
- Why two queries in `similarItems`: `ORDER BY embedding <=> $constant LIMIT k` can use the index; a correlated subquery can't. Prove it with `EXPLAIN` (commands in spec 003).
- *Interview:* "MiniLM fails on 'llama.cpp'. What would you do?" (measure first with a similarity eval set; then try a bigger model or embed title + category).

## 11. AWS — `src/lambda/worker.ts`, `infra/lib/trendpulse-stack.ts`
- Trace a message: EventBridge rule → SQS → Lambda (batch 1) → `handleJob` → success deletes the message; failure makes it visible again after the visibility timeout → after 3 receives it moves to the DLQ → alarm → email.
- **Visibility timeout = 6 × function timeout**: otherwise a slow run is delivered twice *while still running*.
- **At-least-once:** why every job must be idempotent (§1 upsert + §8 lock).
- **Partial batch response:** return only the failed message ids.
- **Secrets:** read from Secrets Manager at cold start, cached in module scope. Why not plain env vars? (Visible in the console, CloudFormation and logs.)
- *Do:* `cd infra && npm test && npx cdk synth`, then read the generated `cdk.out/TrendPulse.template.json`: every resource, policy and alarm.

## 12. MCP — `src/mcp/server.ts`
- MCP = a standard way for an AI client to discover and call tools. Here: three read-only tools with Zod input and output schemas.
- `isError: true` results vs thrown errors: the model can read a tool error and retry differently.
- Why the "untrusted titles" note matters: anything we return goes into the model's context.
- *Do:* open Claude Code in this repo (it reads `.mcp.json`) and ask "what security trends are there this week?". Watch which tool it calls.

## 13. E2E + OpenTelemetry + Docker
- Playwright runs the **standalone** build against its own seeded DB. Why test the production artifact rather than `next dev`?
- Span → trace → context propagation (AsyncLocalStorage keeps the "current span" across `await`). Open Jaeger and find the 6 s HN call.
- GenAI semantic conventions: `gen_ai.usage.input_tokens` is how cost dashboards are built.
- Docker: multi-stage builds, why `COPY --chown` instead of `RUN chown -R` (layer duplication: 1.28 GB), why Debian slim and not Alpine (glibc binaries), and the non-root user.

## Failure drills
After each section above, run the matching drill in [docs/FAILURE_DRILLS.md](docs/FAILURE_DRILLS.md) and fill in "My notes" yourself. These become your interview stories (§1 → drill 1, §8 → drills 2–3, §4 → drill 4, §5 → drill 5, §9 → drill 6, §3 → drill 8).

## Your first own PRs (write these yourself, with or without an agent, but understand every line)
1. **Holdout eval set:** label 30 *new* items (ingested after 27 Nov) into `evals/holdout.jsonl` and report heuristic and LLM scores on it. This quantifies the leakage from §9.
2. **Similarity eval:** 20 pairs that should be similar and 20 that shouldn't. Report how well MiniLM separates them (§10).
3. **Lambda tracing:** flush spans per invocation or add the ADOT layer (spec 006, "Lambda").
