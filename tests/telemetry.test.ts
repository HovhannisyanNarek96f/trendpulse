import type { PGlite } from "@electric-sql/pglite";
import { context, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createOpenAIClassifier } from "../src/classify/openai";
import type { Db } from "../src/db/client";
import { runIngest } from "../src/ingest/run";
import { fetchJson } from "../src/lib/http";
import { startTelemetry } from "../src/telemetry/node";
import { createTestDb } from "./helpers/db";

// Vitest isolates test files, so registering a global provider here doesn't leak into other files.
const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
trace.setGlobalTracerProvider(provider);

let pg: PGlite;
let db: Db;

beforeAll(async () => {
    ({ client: pg, db } = await createTestDb());
});
afterAll(async () => {
    await pg.close();
    await provider.shutdown();
});
beforeEach(() => exporter.reset());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("tracing", () => {
    it("records one HTTP span per fetchJson call with retries and status, without the query string", async () => {
        const responses = [json({}, 503), json({ ok: true })];
        await fetchJson("https://api.example.com/search?q=secret-user-input", {}, {
            fetchImpl: (async () => responses.shift()!) as unknown as typeof fetch,
            sleep: async () => {},
        });

        const [span] = exporter.getFinishedSpans();
        expect(span!.name).toBe("HTTP GET api.example.com");
        expect(span!.attributes).toMatchObject({
            "http.request.method": "GET",
            "server.address": "api.example.com",
            "url.path": "/search",
            "http.request.resend_count": 1,
            "http.response.status_code": 200,
        });
        expect(JSON.stringify(span!.attributes)).not.toContain("secret-user-input");
    });

    it("marks failed calls as errors with the exception recorded", async () => {
        await expect(
            fetchJson("https://api.example.com/x", {}, { fetchImpl: (async () => json({}, 404)) as unknown as typeof fetch })
        ).rejects.toThrow();
        const [span] = exporter.getFinishedSpans();
        expect(span!.status.code).toBe(SpanStatusCode.ERROR);
        expect(span!.events.map(e => e.name)).toContain("exception");
    });

    it("nests source HTTP spans under ingest.run and records run counts", async () => {
        await runIngest(
            db,
            "hackernews",
            async () => {
                await fetchJson("https://hn.example.com/api", {}, { fetchImpl: (async () => json({ hits: [] })) as unknown as typeof fetch });
                return { items: [], skipped: 2 };
            },
            { now: new Date() }
        );

        const spans = exporter.getFinishedSpans();
        const run = spans.find(s => s.name === "ingest.run")!;
        const http = spans.find(s => s.name.startsWith("HTTP GET"))!;
        expect(run.attributes).toMatchObject({ "trendpulse.source": "hackernews", "trendpulse.run.status": "succeeded", "trendpulse.run.skipped": 2 });
        expect(http.parentSpanContext?.spanId).toBe(run.spanContext().spanId);
    });

    it("follows GenAI semantic conventions for LLM calls", async () => {
        const classifier = createOpenAIClassifier({
            apiKey: "sk-test",
            model: "test-model",
            http: {
                fetchImpl: (async () =>
                    json({
                        choices: [{ message: { content: JSON.stringify({ category: "ai", confidence: 0.9 }) } }],
                        usage: { prompt_tokens: 400, completion_tokens: 9 },
                    })) as unknown as typeof fetch,
            },
        });
        await classifier.classify({ title: "Bare Metal Qwen", source: "hackernews" });

        const chat = exporter.getFinishedSpans().find(s => s.name === "chat test-model")!;
        expect(chat.attributes).toMatchObject({
            "gen_ai.operation.name": "chat",
            "gen_ai.system": "openai",
            "gen_ai.request.model": "test-model",
            "gen_ai.usage.input_tokens": 400,
            "gen_ai.usage.output_tokens": 9,
        });
        // The API key must never end up in span attributes.
        expect(JSON.stringify(exporter.getFinishedSpans().map(s => s.attributes))).not.toContain("sk-test");
    });

    it("startTelemetry is a no-op without an OTLP endpoint", async () => {
        const shutdown = startTelemetry("test", {});
        await expect(shutdown()).resolves.toBeUndefined();
    });
});
