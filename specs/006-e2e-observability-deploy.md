# Spec 006 — Playwright E2E, OpenTelemetry, production images

Status: **implemented; deploy-ready, not deployed** (27 Nov 2026). A public URL needs a hosting account; see [docs/DEPLOY.md](../docs/DEPLOY.md).

## Goals
1. Prove the user-facing flows work in a real browser, on the same build that ships.
2. See where time goes (slow upstream APIs, LLM calls, DB) in one trace per request or job.
3. Ship the web app and the jobs as reproducible, minimal, non-root container images.

## 1. End-to-end tests (Playwright)
- **Same artifact as production:** `e2e/serve.sh` builds and runs the standalone `server.js`, exactly what the Docker image runs (`next start` doesn't support `output: standalone`). The build goes to `.next-e2e` (`NEXT_DIST_DIR`), so it never corrupts a running `next dev`.
- **Isolated data:** `globalSetup` creates `trendpulse_e2e` if missing, runs the real migrations, truncates, and seeds 35 deterministic items with categories and (hashing) embeddings. Dev data is never touched.
- **Two projects:** Desktop Chrome and Pixel 7 (mobile).
- Traces are kept on failure; the HTML report is uploaded as a CI artifact.

| Test | Covers |
|---|---|
| Newest 30 → "Older →" → the remaining 5, no overlap, no further link | keyset pagination through the UI |
| Source + category filters combine; `aria-current` on the active filter | filters, URL state, a11y attributes |
| `?category=politics&limit=999` renders the default feed (200) | invalid input never 500s the page |
| No horizontal scroll | mobile layout |
| Feed → "similar" → item page: nearest item first, "% similar", page `<title>` | spec 003 UI |
| Unknown item → 404 | `notFound()` |
| API: 400s (limit, cursor, id), 404, category filter, `/api/health` 200 | API contract |

Result: **14/14 passed** (7 tests × 2 viewports).

## 2. Observability (OpenTelemetry)
- **Lean SDK:** `@opentelemetry/sdk-trace` 3.x + OTLP/HTTP exporter + AsyncLocalStorage context, instead of the full `sdk-node` bundle (gRPC, metrics, logs and auto-instrumentations aren't needed here).
- **Off by default:** without `OTEL_EXPORTER_OTLP_ENDPOINT`, no provider is registered and every span call is a no-op.
- **Web:** `src/instrumentation.ts` registers the provider. Next.js then emits its own spans: `GET /`, `render route (app) /`, `executing api route…`.
- **Jobs and MCP:** each CLI starts the provider and flushes on exit, so short-lived processes don't lose spans.

| Span | Attributes |
|---|---|
| `ingest.run` | `trendpulse.source`, run status, fetched/upserted/skipped |
| `HTTP GET <host>` (child of the run) | method, `server.address`, `url.path` (**no query string**), `http.request.resend_count`, status code; errors recorded as exceptions |
| `chat <model>` | GenAI semantic conventions: `gen_ai.system`, `gen_ai.request.model`, `gen_ai.usage.input_tokens/output_tokens`. The API key never appears in attributes (tested) |
| `classify.pending`, `embeddings.batch` | counts, classifier and model ids |
| `tools/call <tool>` | `mcp.method.name`, `gen_ai.tool.name` |

- **Local backend:** `docker compose --profile observability up -d` (Jaeger 2.23, UI :16686, OTLP :4318).
- **Verified there:**
  - Ingest traces show `HTTP GET hn.algolia.com` taking 6.2 s of a 6.3 s run, so the upstream API is the bottleneck, not our code.
  - Web traces show Next.js route and render spans from the standalone server.
- **Lambda:** not traced yet. It needs the ADOT layer or an exporter flush per invocation. EMF metrics (spec 004) cover the alerting needs meanwhile.

## 3. Production images (Docker)
- **One Dockerfile, two targets:**
  - `web` (default): the Next.js standalone server. It contains only the dependencies the app imports, so not ONNX Runtime.
  - `tools`: full dependencies plus source, for `db:migrate`, `ingest`, `classify`, `embed` and `mcp`.
- **Base image:** Debian slim, because onnxruntime-node ships glibc binaries only.
- **Security:** non-root `node` user; `.dockerignore` excludes `.env*` and `.git`.
- **Health:** `/api/health` returns 200 only when Postgres answers (503 otherwise, without leaking connection details). The image's `HEALTHCHECK` uses it.
- **Size fixes found during the work:**
  - `RUN chown -R` duplicated `node_modules` into a second 1.28 GB layer. Replaced with `COPY --chown`.
  - Removed onnxruntime's macOS and Windows binaries from the Linux image.
  - Result: tools image **3.62 GB → 1.64 GB**; web image **460 MB**.
- **Verified locally:**
  - The real embedding-model test passes *inside* the Linux tools image.
  - The web image answers `/api/health` and `/api/items` against Postgres as the `node` user.
- **CI `docker` job:** builds both images, migrates a Postgres service from the tools image, runs the web image, and asserts health, the API and the non-root user.

## Not done (needs the owner)
- A public deploy: hosting account + managed Postgres. Steps in `docs/DEPLOY.md`.
- Tracing backend in production (e.g. Grafana Cloud OTLP endpoint + headers).
