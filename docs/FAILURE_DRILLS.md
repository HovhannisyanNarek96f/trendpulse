# Failure drills

Break the system on purpose, watch what happens, restore it, and write down what you learned. This is a *game day*: the stories you get from it are true, because you ran them.

**Rules**
1. Run drills against the **drills database** (`trendpulse_drills`), never your dev data. `npm run drills -- setup` creates, migrates and empties it.
2. Code-breaking drills happen on a throwaway branch (`git switch -c drill/01`). Restore with `git restore .` and `git switch main`. **Never commit a deliberately broken change to `main`.**
3. Fill in **"My notes"** yourself, right after the drill, in your own words. Include what surprised you; that's the part interviewers remember.
4. Commit your notes when you've actually done the drill, e.g. `docs(drills): run drill 4 (retry storm)`.

## Toolkit
| Tool | Command |
|---|---|
| Drills DB (create/migrate/empty) | `npm run drills -- setup`, then `export DATABASE_URL=postgres://postgres:postgres@localhost:5432/trendpulse_drills` |
| Fake upstream (HN, GitHub, OpenAI) | `npm run drills:upstream` (port 4010). Switch mode: `curl -X POST localhost:4010/__mode/<mode>`; list modes: `curl localhost:4010/__mode` |
| Point the app at it | `export HN_API_URL=http://localhost:4010/hn GITHUB_API_URL=http://localhost:4010/github OPENAI_BASE_URL=http://localhost:4010/v1` |
| Scenarios | `npm run drills -- duplicate-batch \| failing-upsert \| concurrent-ingest \| seed-bulk 50000` |
| Traces | `docker compose --profile observability up -d` + `export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` → http://localhost:16686 |
| psql | `docker compose exec postgres psql -U postgres trendpulse_drills` |

Use 3 terminals: fake upstream, commands, psql.

---

## Drill 1 — Duplicate keys in one upsert
**Hypothesis:** if one batch contains the same `(source, external_id)` twice, the upsert … *(write your guess first)*

1. Run `npm run drills -- duplicate-batch` as-is and note the result.
2. **Break:** in `src/items/repository.ts`, make `upsertItems` use `rows` instead of the de-duplicated `unique` array.
3. Run it again. Then `npm test` and see which test catches it.
4. **Restore.**

**Answer for yourself:** What exact Postgres error appears, and why does Postgres refuse? Which copy of the duplicate "wins" with the de-duplication, and is that the right one? Could this happen with real HN data?

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story (situation → action → result):

---

## Drill 2 — The upsert fails inside the run's transaction
1. Run `npm run drills -- failing-upsert` as-is. Look at the returned status, the `ingest_runs` row and the item counts.
2. **Break:** in `src/ingest/run.ts`, replace the inner `tx.transaction(async savepoint => …)` with plain code that uses `tx` directly.
3. Run it again and compare.
4. **Restore.**

**Answer for yourself:** What does "current transaction is aborted" mean? Why can't we write `status = failed` without a savepoint? Was the good row (story 2) written in either version, and should it be?

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story:

---

## Drill 3 — Two runs of the same source at once
1. `npm run drills -- concurrent-ingest`. Note which run wins and how fast the loser returns.
2. **Break:** in `runIngest`, force the lock to always "succeed" (skip the `pg_try_advisory_xact_lock` check).
3. Run it again. Check `ingest_runs` and think about what would happen with a non-idempotent write (e.g. sending a notification per new item).
4. While run A sleeps, look at the lock live in psql: `select locktype, classid, objid, granted from pg_locks where locktype = 'advisory';`
5. **Restore.**

**Answer for yourself:** Why `try` (not waiting) and `xact` (not session)? What happens to the lock if the process is killed mid-run? In production, what causes two runs at once? (Hint: spec 004, at-least-once delivery.)

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story:

---

## Drill 4 — Upstream outage and retry storm
Start the fake upstream, point the app at it (toolkit above), turn tracing on.

1. Mode `flaky`, then `npm run ingest`. Count the attempts in the upstream log; check the run time.
2. Mode `429`, then run again. Does the client wait for `Retry-After: 2`?
3. Mode `503`, then run again. How many attempts before giving up? Exit code (`echo $?`)?
4. Mode `404`, then run again. How many attempts this time, and why?
5. Mode `slow`, then run again. What stops the hung request?
6. Open Jaeger, find each run, and look at `http.request.resend_count` and the error events.

**Answer for yourself:** Why retry 503 but not 404? What would happen to the upstream if 1,000 clients retried at the same moment without jitter? Where is the per-attempt timeout set, and what if there were none?

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story:

---

## Drill 5 — The upstream API changes its shape
1. Mode `schema-change`, then `npm run ingest`. Look at the `skipped` column in `ingest_runs` and the console warning.
2. Mode `envelope-change`, then run again. Compare: why is one a warning and the other a failed run?
3. Read the `error` text stored in `ingest_runs` for the failed run. **Would an on-call person understand it at 3 a.m.?** If not, improve it (hint: `z.prettifyError`), with a test. This is a real fix you can make yourself.

**Answer for yourself:** Which alarm in the AWS stack would fire for each case, and after how long? Why validate per record *and* per envelope?

**My notes:**
- Date:
- What I saw:
- What I changed (if anything):
- Interview story:

---

## Drill 6 — The LLM misbehaves
Ingest some items into the drills DB first (mode `ok`), then:

1. Mode `llm-bad-category`: `CLASSIFIER=openai OPENAI_API_KEY=fake npm run classify`. Check `item_classifications`.
2. Modes `llm-refusal` and `llm-not-json`: run again.
3. Mode `ok`: run again. Are the previously failed items picked up?
4. Bonus: ingest an item whose title is a prompt injection and read `buildUserMessage` in `src/classify/openai.ts`. What exactly stops it?

**Answer for yourself:** Why validate with Zod if the API already enforces a strict JSON schema? Why does one bad answer not stop the batch? Why is the classify job safe to just re-run?

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story:

---

## Drill 7 — The database goes away
1. `npm run dev`, open the feed, and `curl localhost:3000/api/health`.
2. `docker compose stop postgres`. Reload the feed, `curl` health again, and `npm run ingest`.
3. `docker compose start postgres`. Does the app recover **without a restart**?
4. Bonus with Docker: run the web image (docs/DEPLOY.md) and watch `docker inspect -f '{{.State.Health.Status}}'` change.

**Answer for yourself:** What should a load balancer do with a 503 from `/api/health`? Why does the health response not include the error message? What would happen in Lambda (spec 004) during the outage, and where would the messages end up?

**My notes:**
- Date:
- What I saw:
- What surprised me:
- Interview story:

---

## Drill 8 — Indexes with real numbers
1. `npm run drills -- setup`, then `npm run drills -- seed-bulk 50000`.
2. In psql:
   ```sql
   EXPLAIN ANALYZE SELECT * FROM items ORDER BY published_at DESC, id DESC LIMIT 31;
   EXPLAIN ANALYZE SELECT * FROM items WHERE to_tsvector('english', title) @@ websearch_to_tsquery('english', 'postgres indexes') LIMIT 10;
   ```
3. **Break:** `DROP INDEX items_published_at_id_idx; DROP INDEX items_title_fts_idx;` and run both again. Write down both timings.
4. Try `OFFSET 40000` vs a keyset `WHERE (published_at, id) < (…)` query and compare.
5. **Restore:** `npm run drills -- setup` won't recreate dropped indexes. Drop the database instead (`docker compose exec postgres dropdb -U postgres trendpulse_drills`), then `setup` again.

**Answer for yourself:** At what row count did the planner start using the index? What does `ANALYZE` change? Why must the FTS query use exactly the same expression as the index?

**My notes:**
- Date:
- Timings (with index / without):
- What surprised me:
- Interview story:

---

## AWS drills (after `cdk deploy`, see spec 004)

### Drill 9 — Poison message → DLQ → redrive
```bash
QUEUE_URL=$(aws cloudformation describe-stacks --stack-name TrendPulse --query "Stacks[0].Outputs[?OutputKey=='JobsQueueUrl'].OutputValue" --output text)
aws sqs send-message --queue-url "$QUEUE_URL" --message-body '{"type":"ingest","source":"myspace"}'
```
Watch the worker logs (`invalid_message`, `receiveCount` 1→3), the DLQ count, and the alarm email. Then redrive from the SQS console ("Start DLQ redrive") and see it fail again. Why is that the correct outcome here?

### Drill 10 — Visibility timeout shorter than the job
On a branch: set the queue `visibilityTimeout` to 10 s and add a 20 s sleep in the ingest job, then deploy. Send one ingest message. Count how many times it runs, and what the advisory lock does about it. Restore and redeploy.

### Drill 11 — Broken secret
Change `DATABASE_URL` in the `trendpulse/app` secret to a wrong password. Force a cold start (update an env var or redeploy), send a message, and find the error in CloudWatch Logs Insights. Restore the secret. Why does a warm container keep working until it's recycled?

**My notes (9–11):**
- Date:
- What I saw:
- Cost of the experiment:
- Interview story:
