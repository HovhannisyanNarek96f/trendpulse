# Deploying TrendPulse

Status: **deploy-ready, not deployed.** Everything below is built and checked in CI (Docker images, health check, AWS stack synth). A public deployment needs a hosting account, which the repo owner has to create.

## What runs where
| Piece | Artifact | Suggested host |
|---|---|---|
| Web app (feed, item pages, JSON API) | `docker build .` → `web` image (Next.js standalone, non-root, `HEALTHCHECK` on `/api/health`) | Any container host: Fly.io, Render, Railway, AWS App Runner / ECS |
| Database | Postgres 16 + pgvector | Neon or Supabase (both include pgvector), or RDS |
| Scheduled jobs (ingest, classify) | `infra/` CDK stack (spec 004) | AWS Lambda + SQS + EventBridge |
| Embeddings job | `docker build --target tools .` → `npm run embed` | A cron container (e.g. a Fly/Render cron job), or GitHub Actions on a schedule |
| MCP server | `npm run mcp` (stdio) | Runs locally next to the AI client |

## Steps
1. **Database.** Create a Postgres with pgvector, then migrate with the tools image:
   ```bash
   docker build -t trendpulse-tools --target tools .
   docker run --rm -e DATABASE_URL='postgres://…?sslmode=require' trendpulse-tools npm run db:migrate
   ```
2. **Web.**
   ```bash
   docker build -t trendpulse-web .
   docker run -p 3000:3000 -e DATABASE_URL='postgres://…' trendpulse-web
   curl localhost:3000/api/health   # {"status":"ok","db":"ok",...}
   ```
   Push the image to the host's registry, or point the host at this repo's Dockerfile.
3. **Jobs.** Follow [specs/004-aws-scheduling.md](../specs/004-aws-scheduling.md#deploy-not-done-needs-your-aws-account) (`cdk deploy`), or run the tools image on a schedule:
   ```bash
   docker run --rm -e DATABASE_URL=… trendpulse-tools npm run ingest
   docker run --rm -e DATABASE_URL=… -e OPENAI_API_KEY=… trendpulse-tools npm run classify
   docker run --rm -e DATABASE_URL=… trendpulse-tools npm run embed
   ```
4. **Tracing (optional).** Set `OTEL_EXPORTER_OTLP_ENDPOINT` (and `OTEL_EXPORTER_OTLP_HEADERS` for auth) to any OTLP/HTTP backend: Grafana Cloud, Honeycomb, Jaeger.

## Production checklist
- [ ] `DATABASE_URL` uses TLS (`sslmode=require`) and a role with only the privileges it needs. The web app and MCP server can use a **read-only** role; jobs need write access.
- [ ] Secrets come from the platform's secret store, never baked into images (`.dockerignore` excludes `.env`).
- [ ] Health check wired to `/api/health` (200 only when Postgres answers).
- [ ] Alarm email confirmed (SNS sends a confirmation link).
- [ ] `OPENAI_API_KEY` repository secret added, so the LLM eval gate runs in CI.
