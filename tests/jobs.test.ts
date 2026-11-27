import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent, SQSRecord } from "aws-lambda";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { handleJob, RetryableJobError } from "../src/jobs/handle";
import { jobMessageSchema } from "../src/jobs/messages";
import { emfLine } from "../src/lambda/metrics";
import { createSqsHandler } from "../src/lambda/worker";
import type { SourceFetcher } from "../src/sources/types";
import { createTestDb } from "./helpers/db";

let client: PGlite;
let db: Db;
let reset: () => Promise<void>;

beforeAll(async () => {
    ({ client, db, reset } = await createTestDb());
});
afterAll(() => client.close());
beforeEach(() => reset());

const story = (n: number) => ({
    source: "hackernews" as const,
    externalId: String(n),
    title: `Kernel security bug ${n}`,
    url: `https://example.com/${n}`,
    author: null,
    score: n,
    publishedAt: new Date(Date.UTC(2026, 10, 27, 0, n)),
});

const okFetcher: SourceFetcher = async () => ({ items: [story(1), story(2)], skipped: 1 });
const brokenFetcher: SourceFetcher = async () => {
    throw new Error("503 from upstream");
};

describe("job messages", () => {
    it("validates the discriminated union and applies defaults", () => {
        expect(jobMessageSchema.parse({ type: "classify" })).toEqual({ type: "classify", limit: 200 });
        expect(jobMessageSchema.safeParse({ type: "ingest", source: "reddit" }).success).toBe(false);
        expect(jobMessageSchema.safeParse({ type: "deploy" }).success).toBe(false);
    });
});

describe("handleJob", () => {
    it("ingests and logs a structured summary", async () => {
        const logs: Record<string, unknown>[] = [];
        const result = await handleJob(
            { type: "ingest", source: "hackernews" },
            { db, env: {}, fetchers: { hackernews: okFetcher }, log: e => logs.push(e) }
        );
        expect(result).toMatchObject({ status: "succeeded", upserted: 2, skipped: 1 });
        expect(logs[0]).toMatchObject({ event: "ingest_run", source: "hackernews", skippedRatio: 1 / 3, skippedRatioHigh: true });
    });

    it("throws a retryable error when the source fails (so SQS retries, then DLQ)", async () => {
        await expect(
            handleJob({ type: "ingest", source: "github" }, { db, env: {}, fetchers: { github: brokenFetcher }, log: () => {} })
        ).rejects.toBeInstanceOf(RetryableJobError);
        const [run] = await db.select().from(schema.ingestRuns);
        expect(run).toMatchObject({ status: "failed" });
    });

    it("classifies pending items with the configured classifier", async () => {
        await handleJob({ type: "ingest", source: "hackernews" }, { db, env: {}, fetchers: { hackernews: okFetcher }, log: () => {} });
        const result = await handleJob({ type: "classify", limit: 10 }, { db, env: { CLASSIFIER: "heuristic" }, log: () => {} });
        expect(result).toMatchObject({ classified: 2, failed: 0 });
        const rows = await db.select().from(schema.itemClassifications);
        expect(rows.map(r => r.category)).toEqual(["security", "security"]);
    });
});

const record = (body: string, id = "m1"): SQSRecord =>
    ({ messageId: id, body, attributes: { ApproximateReceiveCount: "1" } }) as unknown as SQSRecord;
const event = (...records: SQSRecord[]): SQSEvent => ({ Records: records });

describe("SQS worker", () => {
    it("reports only failed messages (partial batch response) and emits EMF metrics", async () => {
        const lines: string[] = [];
        const handler = createSqsHandler(async () => ({
            db,
            env: {},
            fetchers: { hackernews: okFetcher, github: brokenFetcher },
            write: line => lines.push(line),
        }));

        const response = await handler(
            event(
                record(JSON.stringify({ type: "ingest", source: "hackernews" }), "ok"),
                record(JSON.stringify({ type: "ingest", source: "github" }), "upstream-down"),
                record("{not json", "garbage"),
                record(JSON.stringify({ type: "ingest", source: "myspace" }), "unknown-source")
            )
        );

        expect(response.batchItemFailures.map(f => f.itemIdentifier)).toEqual(["upstream-down", "garbage", "unknown-source"]);

        const metrics = lines.map(l => JSON.parse(l)).filter(l => l._aws);
        expect(metrics).toEqual([
            expect.objectContaining({ Source: "hackernews", Fetched: 2, Upserted: 2, Skipped: 1, Locked: 0 }),
            expect.objectContaining({ Source: "github", Failed: 1 }),
        ]);
        expect(lines.some(l => l.includes('"event":"invalid_message"'))).toBe(true);
    });

    it("is idempotent under duplicate delivery (SQS is at-least-once)", async () => {
        const handler = createSqsHandler(async () => ({ db, env: {}, fetchers: { hackernews: okFetcher }, write: () => {} }));
        const body = JSON.stringify({ type: "ingest", source: "hackernews" });
        await handler(event(record(body, "a")));
        await handler(event(record(body, "a")));
        expect(await db.select().from(schema.items)).toHaveLength(2);
    });
});

describe("emfLine", () => {
    it("follows the Embedded Metric Format", () => {
        expect(JSON.parse(emfLine({ Source: "github" }, { Fetched: 3 }, 1000))).toEqual({
            _aws: {
                Timestamp: 1000,
                CloudWatchMetrics: [{ Namespace: "TrendPulse", Dimensions: [["Source"]], Metrics: [{ Name: "Fetched", Unit: "Count" }] }],
            },
            Source: "github",
            Fetched: 3,
        });
    });
});
