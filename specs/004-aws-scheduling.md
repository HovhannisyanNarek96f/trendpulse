# Spec 004 — Scheduled jobs on AWS (EventBridge → SQS → Lambda, DLQ)

Status: **implemented as code; synthesized and tested, not deployed** (27 Nov 2026). Deploying needs an AWS account; see "Deploy".

## Goal
Run ingestion and classification on a schedule without a server. A broken source, or a bad message, must be retried a bounded number of times, then parked in a dead-letter queue and alarmed on. Never retried forever, never dropped silently.

## Architecture
```
EventBridge rule (hourly) ──┬─ {type:"ingest", source:"hackernews"} ─┐
                            └─ {type:"ingest", source:"github"} ─────┤
EventBridge rule (:15)    ─── {type:"classify", limit:200} ──────────┤
                                                                     ▼
                                    SQS jobs queue (visibility 540 s, TLS only)
                                          │ batchSize 1, maxConcurrency 2,
                                          │ ReportBatchItemFailures
                                          ▼
                                    Worker Lambda (Node 22, arm64, 90 s)
                                          │  secret: Secrets Manager JSON (read at cold start)
                                          ▼
                                    Postgres (any reachable instance: Neon, RDS, …)

  after 3 failed receives → DLQ (14 days) → CloudWatch alarm → SNS → email
  EMF metrics per source: Fetched / Upserted / Skipped / Locked / Failed
  → alarm when skipped / (fetched + skipped) > 20% over 3 h
```

## Requirements
1. **One message per source.** A failing source is retried and dead-lettered on its own; the other sources keep running.
2. **At-least-once safe.** SQS can deliver a message twice. Jobs are idempotent (natural-key upserts) and ingest takes a per-source advisory lock (`locked` counts as success, so it isn't retried into a collision).
3. **Bounded retries.** `maxReceiveCount = 3`, then the DLQ. Visibility timeout = 6 × the function timeout (AWS guidance), so a slow run isn't redelivered while still running.
4. **Partial batch failures.** The handler returns `batchItemFailures`, so only failed messages are retried.
5. **Poison messages.** Invalid JSON or an unknown job type is logged with a validation error and fails, so it ends up in the DLQ where someone can see it. It's never dropped.
6. **Secrets.** One Secrets Manager JSON secret (`DATABASE_URL`, optional `OPENAI_API_KEY`, `GITHUB_TOKEN`), read once per container. The function environment only contains the secret ARN (a test checks this).
7. **Observability.** Structured JSON logs, plus CloudWatch Embedded Metric Format lines (metrics without SDK calls). Alarms on a non-empty DLQ and on the skipped ratio per source.
8. **Least privilege.** The worker can read that one secret and consume that one queue; EventBridge can only send to the queue.

## What runs where
- **Lambda:** ingest and classify (HTTP + SQL, fast cold start).
- **Not Lambda (yet):** embeddings (spec 003). The ONNX runtime plus the model is ~300 MB, over the 250 MB zip limit. Options: a container-image Lambda, Fargate, or a hosted embedding API. For now `npm run embed` runs where the app runs.

## Acceptance tests
App side (`tests/jobs.test.ts`, PGlite):
- [x] Job messages validated as a discriminated union with defaults
- [x] Ingest job logs a structured summary including the skipped ratio; a failed source throws `RetryableJobError`
- [x] Classify job uses the configured classifier
- [x] SQS handler returns only failed message ids: an upstream failure, invalid JSON and an unknown source all fail
- [x] SQS handler emits EMF metrics
- [x] Duplicate delivery doesn't duplicate rows

Infra side (`infra/test/stack.test.ts`, CDK assertions):
- [x] Redrive after 3 receives, DLQ retention 14 days, visibility timeout 540 s
- [x] Node 22 arm64, batch size 1, `ReportBatchItemFailures`, max concurrency 2
- [x] No secret values in the function environment; secret read permission granted
- [x] One ingest target per source and an hourly classify target
- [x] 1 DLQ alarm + 1 skipped-ratio alarm per source, email subscription
- [x] TLS enforced on both queues
- [x] Infra source list matches the app schema

Bundle smoke test (`infra/scripts/smoke-bundle.mjs`): the bundled `index.mjs` from `cdk.out`, invoked with a real SQS-shaped event against Docker Postgres. It ingests live HN, emits EMF, runs classify and rejects the malformed message. Verified locally; not in CI because it calls a live API.

## Deploy (not done; needs your AWS account)
```bash
# 1. A reachable Postgres with pgvector (e.g. Neon free tier), migrated:
DATABASE_URL=postgres://...?sslmode=require npm run db:migrate
# 2. The app secret:
aws secretsmanager create-secret --name trendpulse/app \
  --secret-string '{"DATABASE_URL":"postgres://...?sslmode=require","OPENAI_API_KEY":"sk-..."}'
# 3. Infra:
cd infra && npm ci
npx cdk bootstrap                       # once per account/region
npx cdk deploy -c alarmEmail=you@example.com
# 4. Test the DLQ path: send a malformed message and watch it land in the DLQ after 3 receives.
```
**Cost at this volume** (~1,500 invocations/month): Lambda, SQS and EventBridge stay within the free tier. The secret is ~$0.40/month, and CloudWatch alarms ~$0.10 each (3 alarms).

## Decisions
- **SQS between the schedule and the Lambda,** instead of EventBridge invoking Lambda directly. That gives retries with backoff (visibility timeout), a DLQ, concurrency limits and a buffer if the DB is down.
- **EventBridge rules** (not EventBridge Scheduler), because fixed per-source inputs are enough here.
- **Partial batch response even with batch size 1,** so raising the batch size later is safe.
- **ESM bundle** (`format: esm` + `createRequire` banner) to match the app's `"type": "module"`. `@aws-sdk/*` is external because it's provided by the runtime.
- **No VPC.** Postgres is reached over TLS with credentials. If RDS in a private subnet is required, add the VPC config plus RDS Proxy: Lambda × direct connections is the classic way to exhaust Postgres connections.
